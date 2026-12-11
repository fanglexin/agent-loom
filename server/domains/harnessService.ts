import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  CorrectionInboxItem,
  DagNodeConfig,
  DagWorkflow,
  HardGateViolation,
  HarnessErrorStat,
  VerificationCommandResult,
  VerificationConfig,
  VerificationRoundResult,
  WorkflowRunRecord,
} from '../../shared/types.js';
import { spawnManagedProcess } from '../engines/processRunner.js';
import type { IGuildRepository } from '../storage/repository.js';
import { enqueueCorrection, scanRepoWithHardGates } from './learningService.js';

export const DEFAULT_MAX_AUTO_FIX_ROUNDS = 3;
export const DEFAULT_COMMAND_TIMEOUT_SEC = 120;

const TRANSIENT_NOISE_PATTERNS: RegExp[] = [
  /\bETIMEDOUT\b/i,
  /\bECONNRESET\b/i,
  /\bECONNREFUSED\b/i,
  /\bENOTFOUND\b/i,
  /\bEADDRINUSE\b/i,
  /\bEPIPE\b/i,
  /\b429\b.*(?:too many requests|rate limit)/i,
  /rate.?limit(?:ed|ing)?/i,
  /socket hang up/i,
  /network\s+timeout/i,
  /EBUSY.*resource busy or locked/i,
];

export function normalizeVerificationConfig(raw?: Partial<VerificationConfig> | null): VerificationConfig | undefined {
  if (!raw || raw.enabled === false) return undefined;
  const commands = Array.isArray(raw.commands)
    ? raw.commands.map((c) => String(c || '').trim()).filter(Boolean)
    : [];
  const runHardGates = Boolean(raw.runHardGates);
  if (commands.length === 0 && !runHardGates) return undefined;
  const maxAutoFixRounds = Math.max(
    0,
    Math.min(10, Number.isFinite(Number(raw.maxAutoFixRounds)) ? Number(raw.maxAutoFixRounds) : DEFAULT_MAX_AUTO_FIX_ROUNDS),
  );
  const commandTimeoutSec = Math.max(
    10,
    Math.min(900, Number.isFinite(Number(raw.commandTimeoutSec)) ? Number(raw.commandTimeoutSec) : DEFAULT_COMMAND_TIMEOUT_SEC),
  );
  return {
    enabled: true,
    commands,
    runHardGates,
    maxAutoFixRounds,
    commandTimeoutSec,
  };
}

/**
 * Resolves effective verification config by precedence:
 * node.verification > runRecord.verification > workflow.verification > projectVerificationProfile(workingDir)
 */
export function resolveEffectiveVerification(
  repo: IGuildRepository,
  runRecord: WorkflowRunRecord,
  workflow: DagWorkflow,
  node: DagNodeConfig,
  workingDir?: string,
): VerificationConfig | undefined {
  if (node.verification) {
    return normalizeVerificationConfig(node.verification);
  }
  if (runRecord.verification) {
    return normalizeVerificationConfig(runRecord.verification);
  }
  if (workflow.verification) {
    return normalizeVerificationConfig(workflow.verification);
  }
  const repoDir = (workingDir || runRecord.targetRepo || '').trim();
  if (repoDir) {
    const profile = repo.getProjectVerificationProfile(repoDir);
    if (profile?.verification) {
      return normalizeVerificationConfig(profile.verification);
    }
  }
  return undefined;
}

function tailText(text: string, maxChars = 2400): string {
  const cleaned = (text || '').trim();
  if (cleaned.length <= maxChars) return cleaned;
  return `...(truncated)\n${cleaned.slice(-maxChars)}`;
}

export async function runVerificationCommand(
  command: string,
  cwd: string,
  timeoutSec: number = DEFAULT_COMMAND_TIMEOUT_SEC,
  signal?: AbortSignal,
): Promise<VerificationCommandResult> {
  const res = await spawnManagedProcess(command, [], {
    cwd: cwd && fs.existsSync(cwd) ? cwd : process.cwd(),
    timeoutMs: timeoutSec * 1000,
    signal,
    shell: true,
  });

  return {
    command,
    exitCode: res.exitCode,
    durationMs: res.durationMs,
    stdoutTail: tailText(res.stdout, 1800),
    stderrTail: tailText(res.stderr, 1800),
    passed: !res.aborted && !res.timedOut && res.exitCode === 0,
  };
}

export async function executeVerificationRound(
  repo: IGuildRepository,
  config: VerificationConfig,
  cwd: string,
  round: number,
  signal?: AbortSignal,
): Promise<VerificationRoundResult> {
  const commandResults: VerificationCommandResult[] = [];
  const timeoutSec = config.commandTimeoutSec || DEFAULT_COMMAND_TIMEOUT_SEC;

  for (const cmd of config.commands) {
    if (signal?.aborted) break;
    const cmdRes = await runVerificationCommand(cmd, cwd, timeoutSec, signal);
    commandResults.push(cmdRes);
    // Stop early on first failing command so auto-fix focuses on the root blocker
    if (!cmdRes.passed) break;
  }

  let hardGateViolations: HardGateViolation[] = [];
  if (config.runHardGates && !signal?.aborted && cwd && fs.existsSync(cwd)) {
    const scan = scanRepoWithHardGates(repo, cwd);
    hardGateViolations = scan.violations;
  }

  const allCommandsPassed = commandResults.every((c) => c.passed) && commandResults.length === config.commands.length;
  const hasBlockingGate = hardGateViolations.some((v) => v.severity === 'blocking');
  const passed = !signal?.aborted && allCommandsPassed && !hasBlockingGate;

  const failedCmd = commandResults.find((c) => !c.passed);
  const summary = passed
    ? `全部 ${commandResults.length} 条验收命令通过${config.runHardGates ? `（硬门禁违规 ${hardGateViolations.length}）` : ''}`
    : failedCmd
      ? `命令失败：${failedCmd.command} (exit=${failedCmd.exitCode})`
      : `硬门禁阻断：${hardGateViolations.filter((v) => v.severity === 'blocking').length} 项违规`;

  return {
    round,
    passed,
    commands: commandResults,
    hardGateViolations,
    summary,
    at: new Date().toISOString(),
  };
}

export function buildAutoFixDirective(result: VerificationRoundResult, maxRounds: number): string {
  const lines: string[] = [
    `【自动验收未通过 — 自动修复第 ${result.round}/${maxRounds} 轮】`,
    '你的上一轮改动未通过确定性验收，请直接定位根因并修复，然后重新确认：',
  ];

  for (const cmd of result.commands) {
    if (cmd.passed) continue;
    lines.push(`\n### 失败命令：\`${cmd.command}\`（exit=${cmd.exitCode}，耗时 ${cmd.durationMs}ms）`);
    const errBody = cmd.stderrTail || cmd.stdoutTail || '(无错误输出)';
    lines.push('```', errBody.slice(-2200), '```');
  }

  const blockingGates = result.hardGateViolations.filter((v) => v.severity === 'blocking');
  if (blockingGates.length > 0) {
    lines.push('\n### 阻断级硬门禁违规：');
    for (const v of blockingGates.slice(0, 12)) {
      lines.push(`- [${v.ruleName}] ${v.file}:${v.line} — ${v.message}`);
    }
  }

  lines.push('\n请直接修复上述问题并确保所有验收命令通过。');
  return lines.join('\n');
}

// ============================================================================
// 4-Layer Deterministic High-Signal Experience Filter (Zero LLM Token Cost)
// ============================================================================

/** Layer 1: Drop transient environment/network noise */
export function isTransientNoiseError(errorText: string): boolean {
  const text = (errorText || '').trim();
  if (!text) return true;
  return TRANSIENT_NOISE_PATTERNS.some((re) => re.test(text));
}

/** Layer 2: Normalize volatile paths/lines/identifiers into a stable error signature + 12-char sha256 */
export function normalizeErrorSignature(
  command: string,
  errorText: string,
  projectRepo: string = '',
): { fingerprint: string; errorCode: string; normalizedTemplate: string } {
  const raw = (errorText || '').trim();
  const normCmd = command.trim().toLowerCase().replace(/\s+/g, ' ');

  // Extract recognizable error code or exception class
  const codeMatch = raw.match(
    /\b(TS\d{4}|ERR_[A-Z0-9_]+|SQLITE_[A-Z0-9_]+|E[0-9]{4}|SyntaxError|TypeError|ReferenceError|RangeError|AssertionError)\b/,
  );
  const errorCode = codeMatch ? codeMatch[1] : '';

  // Pick the first meaningful error line
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length >= 6 && !/^at\s+/.test(l) && !/^\.{3}\(truncated\)/.test(l));
  const keyLine =
    lines.find((l) => /error|fail|exception|TS\d{4}|ERR_|SQLITE_|expected/i.test(l)) ||
    lines[0] ||
    raw.slice(0, 200);

  // Strip volatile paths, line/col numbers, timestamps, hashes, and quoted identifiers
  const normalizedTemplate = keyLine
    .replace(/[A-Za-z]:\\[^\s:'")]+/g, '<PATH>')
    .replace(/\/(?:[\w.-]+\/)+[\w.-]+/g, '<PATH>')
    .replace(/:\d+(?::\d+)?/g, ':<LINE>')
    .replace(/\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?\b/g, '<TIME>')
    .replace(/\b[0-9a-f]{7,40}\b/gi, '<HEX>')
    .replace(/'[^']{1,60}'/g, "'<ID>'")
    .replace(/"[^"]{1,60}"/g, '"<ID>"')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180)
    .toLowerCase();

  const repoScope = projectRepo.trim()
    ? path.resolve(projectRepo.trim()).replace(/\\/g, '/').toLowerCase()
    : 'global';

  const fingerprint = crypto
    .createHash('sha256')
    .update(`${repoScope}|${normCmd}|${errorCode}|${normalizedTemplate}`)
    .digest('hex')
    .slice(0, 12);

  return { fingerprint, errorCode, normalizedTemplate };
}

export interface HarnessLearningEvaluation {
  filtered: boolean;
  reason: string;
  stat?: HarnessErrorStat;
  correction?: CorrectionInboxItem;
  reinforcedLessonId?: string;
}

/**
 * Layers 1-4 combined:
 * Evaluates a completed verification trajectory and promotes ONLY high-signal recurring/hard errors
 * into `correction_inbox` (never auto-injecting directly into active `soft` lessons).
 */
export function evaluateHarnessSignalForLearning(
  repo: IGuildRepository,
  params: {
    specialistId: string;
    moduleKey?: string;
    runId: string;
    nodeId: string;
    projectRepo: string;
    rounds: VerificationRoundResult[];
    finalPassed: boolean;
    fixSummary?: string;
  },
): HarnessLearningEvaluation {
  const failedRounds = params.rounds.filter((r) => !r.passed);
  if (failedRounds.length === 0) {
    return { filtered: true, reason: '一次通过，无失败修复记录' };
  }

  const firstFailure = failedRounds[0];
  const failedCmd = firstFailure.commands.find((c) => !c.passed);
  const commandLabel = failedCmd ? failedCmd.command : 'hard_gates';
  const rawError = failedCmd
    ? failedCmd.stderrTail || failedCmd.stdoutTail || `exit=${failedCmd.exitCode}`
    : firstFailure.hardGateViolations
        .slice(0, 3)
        .map((v) => `${v.ruleName}: ${v.message}`)
        .join('\n');

  // Layer 1: Drop transient noise
  if (isTransientNoiseError(rawError)) {
    return { filtered: true, reason: 'L1 瞬态环境噪音，已忽略' };
  }

  // Layer 2: Fingerprint normalization & counter update
  const { fingerprint, errorCode } = normalizeErrorSignature(commandLabel, rawError, params.projectRepo);
  const existing = repo.getHarnessErrorStat(fingerprint);
  const now = new Date().toISOString();

  const nextHitCount = (existing?.hitCount || 0) + 1;
  const stat: HarnessErrorStat = repo.upsertHarnessErrorStat({
    fingerprint,
    projectRepo: params.projectRepo || '',
    command: commandLabel,
    errorCode,
    sampleError: rawError.slice(0, 600),
    hitCount: nextHitCount,
    lastFixSummary: params.fixSummary?.slice(0, 400) || existing?.lastFixSummary || '',
    correctionId: existing?.correctionId,
    lessonId: existing?.lessonId,
    dismissed: Boolean(existing?.dismissed),
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  });

  // Respect user's previous "dismiss" decision
  if (stat.dismissed) {
    return { filtered: true, reason: 'L4 该错误指纹已被用户忽略，保持静默', stat };
  }

  // Layer 3: High-signal thresholds
  const isRecurring = stat.hitCount >= 2;
  const isHardFix = params.finalPassed && failedRounds.length >= 2;
  const isExhaustedFailure = !params.finalPassed;

  if (!isRecurring && !isHardFix && !isExhaustedFailure) {
    return {
      filtered: true,
      reason: 'L3 仅单轮偶发修复且首次出现，已记录指纹计数但不打扰收件箱',
      stat,
    };
  }

  // Layer 4: Deduplicate & reinforce existing lesson or pending correction
  if (stat.lessonId) {
    const existingLesson = repo.getLesson(stat.lessonId);
    if (existingLesson) {
      repo.upsertLesson({
        ...existingLesson,
        reinforcements: existingLesson.reinforcements + 1,
        updatedAt: now,
      });
      return {
        filtered: false,
        reason: `L4 命中已有经验 ${existingLesson.id}，已强化计数 (+1)`,
        stat,
        reinforcedLessonId: existingLesson.id,
      };
    }
  }

  if (stat.correctionId) {
    const existingCor = repo.getCorrection(stat.correctionId);
    if (existingCor && existingCor.status === 'pending') {
      const updatedFeedback = `${existingCor.rawFeedback.split('\n[累计命中')[0]}\n[累计命中 ${stat.hitCount} 次 · 最近运行 ${params.runId}]`;
      const updated = repo.updateCorrection(existingCor.id, { rawFeedback: updatedFeedback });
      return {
        filtered: false,
        reason: `L4 已存在待处理纠错 ${existingCor.id}，已合并更新命中次数`,
        stat,
        correction: updated,
      };
    }
    if (existingCor && existingCor.status === 'refined' && existingCor.lessonId) {
      const refinedLesson = repo.getLesson(existingCor.lessonId);
      if (refinedLesson) {
        repo.upsertLesson({
          ...refinedLesson,
          reinforcements: refinedLesson.reinforcements + 1,
          updatedAt: now,
        });
        repo.upsertHarnessErrorStat({ ...stat, lessonId: refinedLesson.id });
        return {
          filtered: false,
          reason: `L4 关联经验 ${refinedLesson.id} 已强化 (+1)`,
          stat,
          reinforcedLessonId: refinedLesson.id,
        };
      }
    }
  }

  const triggerReason = isExhaustedFailure
    ? `自动修复达上限(${failedRounds.length}轮)仍失败`
    : isHardFix
      ? `历经 ${failedRounds.length} 轮自动修复才通过`
      : `跨任务累计命中 ${stat.hitCount} 次`;

  const rawFeedback = [
    `[Harness 高信号] ${triggerReason}`,
    `失败命令：${commandLabel}${errorCode ? ` (${errorCode})` : ''}`,
    `错误摘要：${rawError.slice(0, 360)}`,
    params.fixSummary ? `最终修复摘要：${params.fixSummary.slice(0, 300)}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const correction = enqueueCorrection(repo, {
    specialistId: params.specialistId,
    moduleKey: params.moduleKey,
    source: 'harness_autofix',
    sourceRefId: `${params.runId}/${params.nodeId}`,
    rawFeedback,
    contextExcerpt: rawError.slice(0, 260),
  });

  repo.upsertHarnessErrorStat({
    ...stat,
    correctionId: correction.id,
  });

  return {
    filtered: false,
    reason: `L4 已沉淀至纠错收件箱 (${triggerReason})`,
    stat: { ...stat, correctionId: correction.id },
    correction,
  };
}
