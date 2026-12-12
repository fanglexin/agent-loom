import type {
  CorrectionInboxItem,
  EngineType,
  InterviewAttempt,
  InterviewCase,
  InterviewerEvaluation,
  SpecialistProfile,
  TokenUsage,
  TraceEvent,
} from '../../shared/types.js';
import type { EngineRegistry } from '../engines/registry.js';
import type { ArchiveVault } from '../storage/archiveVault.js';
import type { IGuildRepository } from '../storage/repository.js';
import { enqueueCorrection, formatLessonsForPrompt, retrieveTopLessons } from './learningService.js';
import { composeSpecialistPrompt } from './promptBuilder.js';

export type InterviewEventEmitter = (event: string, payload: unknown) => void;

export interface RunInterviewOptions {
  caseId?: string;
  customPrompt?: string;
  overrideEngine?: EngineType;
  overrideModel?: string;
  cwd?: string;
  dryRun?: boolean;
  emit?: InterviewEventEmitter;
}

const THINKING_PROTOCOL_INSTRUCTION = [
  '【面试作答透明化要求（必须遵守）】',
  '请严格按以下两个 XML 标签分块输出，以便面试官完整审阅你的思考推理链与最终落地回答：',
  '1. <thinking>：写出你的完整思考过程——如何拆解题目、为什么优先选取这几个大厂百万级用户标杆、逐项排查了哪些隐藏陷阱与边界、否决了哪些次优方案及其取舍代价；',
  '2. <answer>：给出结构清晰、细节具体、可直接落地的最终回答。',
].join('\n');

export async function runSpecialistInterview(
  repo: IGuildRepository,
  engines: EngineRegistry,
  specialistId: string,
  opts: RunInterviewOptions = {},
  vault?: ArchiveVault,
): Promise<{ ok: boolean; attempt?: InterviewAttempt; specialist?: SpecialistProfile; error?: string }> {
  const specialist = repo.getSpecialist(specialistId);
  if (!specialist) return { ok: false, error: `未找到专家 ${specialistId}` };

  const chosenCase =
    specialist.interviewCases.find((c) => c.id === opts.caseId) || specialist.interviewCases[0];
  const rawPrompt = (opts.customPrompt || chosenCase?.prompt || '').trim();
  if (!rawPrompt) return { ok: false, error: '面试题不能为空' };

  const attemptId = `INT-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const engine = opts.overrideEngine || specialist.engine;
  const model = opts.overrideModel || specialist.model;
  const topLessons = retrieveTopLessons(repo, specialist.id, 6);
  const injectedLessonIds = topLessons.map((l) => l.id);
  const taskWithThinking = `${rawPrompt}\n\n${THINKING_PROTOCOL_INSTRUCTION}`;
  const fullPrompt = composeSpecialistPrompt(
    { ...specialist, engine, model },
    taskWithThinking,
    formatLessonsForPrompt(topLessons),
  );

  const emit = opts.emit || (() => {});
  emit('interview:start', {
    attemptId,
    specialistId: specialist.id,
    specialistName: specialist.personaName || specialist.name,
    candidateVersion: specialist.version,
    engine,
    model,
    caseTitle: opts.customPrompt ? '自定义面试题' : chosenCase?.title || '标准面试题',
    injectedLessonIds,
  });

  let thinkingText = '';
  let responseText = '';
  let traceEvents: TraceEvent[] = [];
  let usage: TokenUsage | undefined;
  let exitCode = 0;
  let durationMs = 0;

  let effectiveEngine = engine;
  if (opts.dryRun) {
    const t0 = Date.now();
    const dryTrace = (kind: TraceEvent['kind'], summary: string, detail?: string) => {
      const evt: TraceEvent = { at: new Date().toISOString(), elapsedMs: Date.now() - t0, kind, summary, detail };
      traceEvents.push(evt);
      emit('interview:trace', { attemptId, specialistId: specialist.id, event: evt });
    };
    dryTrace(
      'init',
      `演练模式初始化：${specialist.personaName || specialist.name} v${specialist.version}（已注入 ${topLessons.length} 条已激活经验）`,
    );
    await new Promise((r) => setTimeout(r, 60));

    thinkingText = [
      `1. 题目拆解：识别考题「${chosenCase?.title || '自定义面试题'}」的核心考察点与隐藏陷阱。`,
      `2. 大厂标杆检索：严格按百万级用户头部产品标杆对比方案权衡。`,
      `3. 历史坑位核对：核查已激活的 ${injectedLessonIds.join(', ') || '0 条'} 自主进化经验（未确认草案不会注入）。`,
      `4. 边界收敛：补齐并发、脏数据隔离、零控制台报错与可量化验收指标。`,
    ].join('\n');
    emit('interview:chunk', { attemptId, specialistId: specialist.id, channel: 'thinking', delta: thinkingText });
    dryTrace('thinking', '完成 4 步结构化思考推演');
    await new Promise((r) => setTimeout(r, 60));

    responseText = [
      `### [演练模式输出 · ${specialist.personaName || specialist.name} v${specialist.version} (${engine}/${model})]`,
      `- 已加载 **${topLessons.length}** 条已确认生效的自主学习经验（\`${injectedLessonIds.join(', ') || '无'}\`）。`,
      `- 已绑定 Skills：**${(specialist.boundSkills || []).join(', ') || '无'}**。`,
      '',
      `1. **大厂标杆对比**：对标 GitHub / 飞书项目 / Linear / Ant Design 给出架构与交互取舍；`,
      `2. **角色边界遵守**：允许 ${specialist.allowedCapabilities.length} 项 / 禁止 ${specialist.forbiddenCapabilities.length} 项；`,
      `3. **量化红线与极端边界**：提供零缺陷验证方案与可复现验收清单。`,
    ].join('\n');
    emit('interview:chunk', { attemptId, specialistId: specialist.id, channel: 'response', delta: responseText });
    durationMs = Date.now() - t0;
    dryTrace('result', `演练作答完成（${durationMs}ms）`);
  } else {
    let rawLiveStream = '';
    const resolved = await engines.resolveExecutionEngine(engine, repo);
    effectiveEngine = resolved.engine;
    const deviceConfig = resolved.config;
    const res = await engines.execute(
      {
        engine: resolved.engine,
        model,
        effort: specialist.effort,
        sandbox: 'read-only',
        prompt: fullPrompt,
        cwd: opts.cwd || process.cwd(),
      },
      {
        onTrace: (evt) => emit('interview:trace', { attemptId, specialistId: specialist.id, event: evt }),
        onThinkingDelta: (delta) =>
          emit('interview:chunk', { attemptId, specialistId: specialist.id, channel: 'thinking', delta }),
        onResponseDelta: (delta) => {
          rawLiveStream += delta;
          const inThinking =
            /<thinking>/i.test(rawLiveStream) && !/<\/thinking>/i.test(rawLiveStream);
          emit('interview:chunk', {
            attemptId,
            specialistId: specialist.id,
            channel: inThinking ? 'thinking' : 'response',
            delta,
          });
        },
      },
      deviceConfig,
    );
    exitCode = res.exitCode;
    durationMs = res.durationMs;
    thinkingText = res.thinking || '';
    responseText = res.stdout || res.stderr || '(无输出)';
    traceEvents = res.traceEvents || [];
    usage = res.usage;
  }

  const attempt: InterviewAttempt = {
    id: attemptId,
    specialistId: specialist.id,
    candidateVersion: specialist.version,
    engine: effectiveEngine,
    model,
    caseTitle: opts.customPrompt ? '自定义面试题' : chosenCase?.title || '标准面试题',
    prompt: rawPrompt,
    fullPrompt,
    injectedLessonIds,
    thinking: thinkingText,
    response: responseText,
    traceEvents,
    usage,
    durationMs,
    exitCode,
    score: null,
    verdict: 'pending',
    reviewerNotes: '',
    createdAt: new Date().toISOString(),
  };

  // Permanent append to SQLite (zero truncation!) + Markdown archive export
  repo.addInterviewAttempt(attempt);
  const updated = repo.getSpecialist(specialist.id);
  if (updated) {
    vault?.exportInterviewTranscript(updated, attempt);
  }

  emit('interview:done', { attemptId, specialistId: specialist.id, attempt });
  return { ok: true, attempt, specialist: updated };
}

export async function runHeadToHeadPK(
  repo: IGuildRepository,
  engines: EngineRegistry,
  specialistId: string,
  params: {
    caseId?: string;
    customPrompt?: string;
    engines?: EngineType[];
    engineA?: EngineType;
    engineB?: EngineType;
    cwd?: string;
    dryRun?: boolean;
    emit?: InterviewEventEmitter;
  },
  vault?: ArchiveVault,
): Promise<{
  ok: boolean;
  attempts?: InterviewAttempt[];
  attemptA?: InterviewAttempt;
  attemptB?: InterviewAttempt;
  failures?: Array<{ engine: EngineType; error: string }>;
  error?: string;
}> {
  const specialist = repo.getSpecialist(specialistId);
  if (!specialist) return { ok: false, error: `未找到专家 ${specialistId}` };

  const rawList: EngineType[] =
    Array.isArray(params.engines) && params.engines.length > 0
      ? params.engines
      : [params.engineA || 'primary', params.engineB || 'codex'];
  const uniqueEngines = [...new Set(rawList.filter(Boolean))];
  if (uniqueEngines.length < 2) {
    return { ok: false, error: '多引擎同题 PK 至少需要选择 2 个不同的引擎' };
  }

  const settled = await Promise.all(
    uniqueEngines.map(async (eng) => {
      try {
        const res = await runSpecialistInterview(
          repo,
          engines,
          specialistId,
          {
            caseId: params.caseId,
            customPrompt: params.customPrompt,
            overrideEngine: eng,
            cwd: params.cwd,
            dryRun: params.dryRun,
            emit: params.emit,
          },
          vault,
        );
        if (res.ok && res.attempt) {
          return { ok: true as const, engine: eng, attempt: res.attempt };
        }
        return { ok: false as const, engine: eng, error: res.error || '执行失败' };
      } catch (err) {
        return { ok: false as const, engine: eng, error: (err as Error).message };
      }
    }),
  );

  const attempts = settled.filter((r) => r.ok).map((r) => r.attempt);
  const failures = settled
    .filter((r): r is { ok: false; engine: EngineType; error: string } => !r.ok)
    .map((r) => ({ engine: r.engine, error: r.error }));

  if (attempts.length === 0) {
    return {
      ok: false,
      failures,
      error: failures.map((f) => `${f.engine}: ${f.error}`).join('；') || '多引擎 PK 执行失败',
    };
  }

  return {
    ok: true,
    attempts,
    attemptA: attempts[0],
    attemptB: attempts[1],
    failures: failures.length > 0 ? failures : undefined,
  };
}

export interface InterviewDecisionInput {
  attemptId: string;
  decision: 'hire' | 'probation' | 'reject_and_upgrade';
  score: number;
  reviewerNotes: string;
  switchEngine?: EngineType;
  switchModel?: string;
  dryRun?: boolean;
  cwd?: string;
}

function stripLegacyVersionClauses(prompt: string): string {
  return prompt
    .replace(/\n*\[v\d+\s*面试淘汰升级强化指令\][\s\S]*?(?=\n\n\[|$)/g, '')
    .replace(/\n*【核心改进准则】[\s\S]*$/g, '')
    .trim();
}

function dedupeMergeList(existing: string[], additions: string[], maxLen = 8): string[] {
  const seen = new Set(existing.map((s) => s.trim().toLowerCase()).filter(Boolean));
  const merged = [...existing.map((s) => s.trim()).filter(Boolean)];
  for (const raw of additions) {
    const item = raw.trim();
    if (!item || seen.has(item.toLowerCase())) continue;
    seen.add(item.toLowerCase());
    merged.push(item);
    if (merged.length >= maxLen) break;
  }
  return merged;
}

function applyUpgradeResult(
  repo: IGuildRepository,
  specialist: SpecialistProfile,
  updatedAttempt: InterviewAttempt | undefined,
  input: InterviewDecisionInput,
  distilled: {
    systemPrompt: string;
    allowedCapabilities?: string[];
    forbiddenCapabilities?: string[];
    upgradeSummary: string;
  },
  vault?: ArchiveVault,
): {
  ok: boolean;
  specialist?: SpecialistProfile;
  upgraded?: boolean;
  upgradeSummary?: string;
  correction?: CorrectionInboxItem;
  error?: string;
} {
  const nextVersion = specialist.version + 1;
  const nextEngine = input.switchEngine || specialist.engine;
  const nextModel = input.switchModel || specialist.model;
  const notes = input.reviewerNotes.trim() || distilled.upgradeSummary;

  const updated = repo.updateSpecialist(specialist.id, {
    version: nextVersion,
    hireStatus: 'candidate',
    engine: nextEngine,
    model: nextModel,
    effort: 'high',
    systemPrompt: distilled.systemPrompt.trim(),
    ...(distilled.allowedCapabilities ? { allowedCapabilities: distilled.allowedCapabilities } : {}),
    ...(distilled.forbiddenCapabilities ? { forbiddenCapabilities: distilled.forbiddenCapabilities } : {}),
    upgradeLog: [
      {
        fromVersion: specialist.version,
        toVersion: nextVersion,
        reason: notes,
        changes: distilled.upgradeSummary,
        at: new Date().toISOString(),
      },
      ...specialist.upgradeLog,
    ],
  });

  if (updated) {
    if (updatedAttempt) vault?.exportInterviewTranscript(updated, updatedAttempt);
    vault?.exportSpecialistManual(updated, retrieveTopLessons(repo, updated.id, 50));
  }

  let correction: CorrectionInboxItem | undefined;
  if (notes.length >= 4) {
    correction = enqueueCorrection(repo, {
      specialistId: specialist.id,
      source: 'interview_reject',
      sourceRefId: input.attemptId,
      rawFeedback: notes,
      contextExcerpt: `面试评分 ${input.score}/100，已提炼优化：${distilled.upgradeSummary}`,
    });
  }

  return {
    ok: true,
    specialist: updated,
    upgraded: true,
    upgradeSummary: distilled.upgradeSummary,
    correction,
  };
}

/**
 * Boss holds final hiring authority.
 * On `reject_and_upgrade`, distills concrete quality rules cleanly (never appending v1/v2 noise)
 * and enqueues a CorrectionInboxItem for the 3-stage learning flow.
 */
export function decideSpecialistInterview(
  repo: IGuildRepository,
  specialistId: string,
  input: InterviewDecisionInput,
  vault?: ArchiveVault,
): {
  ok: boolean;
  specialist?: SpecialistProfile;
  upgraded?: boolean;
  upgradeSummary?: string;
  correction?: CorrectionInboxItem;
  error?: string;
} {
  const specialist = repo.getSpecialist(specialistId);
  if (!specialist) return { ok: false, error: `未找到专家 ${specialistId}` };

  const updatedAttempt = repo.updateInterviewAttempt(input.attemptId, {
    score: input.score,
    reviewerNotes: input.reviewerNotes,
    verdict: input.decision === 'reject_and_upgrade' ? 'fail' : 'pass',
  });

  if (input.decision === 'hire' || input.decision === 'probation') {
    const updated = repo.updateSpecialist(specialist.id, {
      hireStatus: input.decision === 'hire' ? 'hired' : 'probation',
      lockedEngine: input.decision === 'hire' ? true : Boolean(specialist.lockedEngine),
      engine: updatedAttempt?.engine || specialist.engine,
      model: updatedAttempt?.model || specialist.model,
    });
    if (updated && updatedAttempt) {
      vault?.exportInterviewTranscript(updated, updatedAttempt);
      vault?.exportSpecialistManual(updated, retrieveTopLessons(repo, updated.id, 50));
    }
    return { ok: true, specialist: updated, upgraded: false };
  }

  // Deterministic clean distillation (no v1/v2 boilerplate)
  const basePrompt = stripLegacyVersionClauses(specialist.systemPrompt);
  const evalObj = updatedAttempt?.interviewerEval;
  const distilledRules: string[] = [];
  if (input.reviewerNotes.trim()) {
    distilledRules.push(input.reviewerNotes.trim());
  }
  if (evalObj?.upgradeAdvice?.trim()) {
    distilledRules.push(evalObj.upgradeAdvice.trim());
  }
  if (evalObj?.flaws?.length) {
    distilledRules.push(...evalObj.flaws.slice(0, 2).map((f) => `补齐短板：${f.trim()}`));
  }
  if (distilledRules.length === 0) {
    distilledRules.push('先给明确结论与可执行方案，补齐关键边界条件与量化验收标准');
  }

  const uniqueRules = [...new Set(distilledRules)].slice(0, 3);
  const nextPrompt = `${basePrompt}\n\n【核心改进准则】\n${uniqueRules.map((r, i) => `${i + 1}. ${r}`).join('\n')}`;
  const addAllowed = evalObj?.strengths?.slice(0, 1).map((s) => s.slice(0, 28)) || [];
  const addForbidden = input.reviewerNotes.trim()
    ? [`避免：${input.reviewerNotes.trim().slice(0, 24)}`]
    : [];

  return applyUpgradeResult(
    repo,
    specialist,
    updatedAttempt,
    input,
    {
      systemPrompt: nextPrompt,
      allowedCapabilities: addAllowed.length
        ? dedupeMergeList(specialist.allowedCapabilities, addAllowed)
        : undefined,
      forbiddenCapabilities: addForbidden.length
        ? dedupeMergeList(specialist.forbiddenCapabilities, addForbidden)
        : undefined,
      upgradeSummary: `已提炼 ${uniqueRules.length} 条关键改进准则并重写系统提示词`,
    },
    vault,
  );
}

/**
 * AI-assisted upgrade on `reject_and_upgrade`: analyzes the failed attempt, reviewer feedback,
 * chief evaluation, and any strong peer answers to rewrite a clean, concise systemPrompt + rules
 * (strictly eliminating v1/v2 version noise). Falls back cleanly to deterministic distillation.
 */
export async function decideSpecialistInterviewSmart(
  repo: IGuildRepository,
  engines: EngineRegistry,
  specialistId: string,
  input: InterviewDecisionInput,
  vault?: ArchiveVault,
): Promise<{
  ok: boolean;
  specialist?: SpecialistProfile;
  upgraded?: boolean;
  upgradeSummary?: string;
  correction?: CorrectionInboxItem;
  error?: string;
}> {
  if (input.decision !== 'reject_and_upgrade' || input.dryRun) {
    return decideSpecialistInterview(repo, specialistId, input, vault);
  }

  const specialist = repo.getSpecialist(specialistId);
  if (!specialist) return { ok: false, error: `未找到专家 ${specialistId}` };

  const updatedAttempt = repo.updateInterviewAttempt(input.attemptId, {
    score: input.score,
    reviewerNotes: input.reviewerNotes,
    verdict: 'fail',
  });

  // Collect best peer attempt (e.g., from recent N-engine PK) for high-quality reference if available
  const peerBest = specialist.interviewHistory
    .filter((a) => a.id !== input.attemptId && a.response.trim().length > 80)
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))[0];

  try {
    const resolved = await engines.resolveExecutionEngine('primary', repo);
    const basePrompt = stripLegacyVersionClauses(specialist.systemPrompt);
    const evalObj = updatedAttempt?.interviewerEval;
    const analysisPrompt = [
      '你是角色提示词精炼师。当前角色在面试中未通过，请你分析问题并提炼优质做法，直接重写出一份更强、更简洁的系统提示词与补充规则。',
      '硬性要求：',
      '1. 绝对禁止在提示词中出现「v1」「v2」「上一任候选人」「被淘汰」等版本历史废话；',
      '2. systemPrompt 控制在 100-220 字以内，用 3-5 条清晰编号指令直接规定工作方法、关键边界与输出标准；',
      '3. 可选提炼 0-2 条新的优质允许职责（addAllowed，每条 ≤ 22 字）和 0-2 条新的避坑红线（addForbidden，每条 ≤ 22 字）；',
      '4. upgradeSummary 用 1 句话（≤ 40 字）总结本次提炼升级的核心改进点。',
      `角色岗位：${specialist.name}（${specialist.roleTitle}）`,
      `当前系统提示词：\n${basePrompt}`,
      `老板复盘意见（评分 ${input.score}/100）：${input.reviewerNotes.trim() || '未达标，需提升可执行深度与边界意识'}`,
      evalObj
        ? `主考官初评：亮点=${evalObj.strengths.join('；')}｜硬伤=${evalObj.flaws.join('；')}｜建议=${evalObj.upgradeAdvice}`
        : '',
      updatedAttempt ? `本次面试作答摘要：\n${updatedAttempt.response.slice(0, 2200)}` : '',
      peerBest ? `同岗位优秀参考作答摘要（${peerBest.engine}）：\n${peerBest.response.slice(0, 1500)}` : '',
      '严格只输出单个 JSON 对象：',
      '{"systemPrompt":"重写后的精炼系统提示词","addAllowed":["优质做法"],"addForbidden":["避坑红线"],"upgradeSummary":"一句话升级总结"}',
    ]
      .filter(Boolean)
      .join('\n\n');

    const res = await engines.execute(
      {
        engine: resolved.engine,
        model: resolved.config.defaultModel || 'default',
        effort: 'medium',
        sandbox: 'read-only',
        prompt: analysisPrompt,
        cwd: input.cwd || repo.paths.projectRoot,
      },
      {},
      resolved.config,
    );

    const parsed = extractJsonBlock(res.stdout);
    const rewrittenPrompt = typeof parsed?.systemPrompt === 'string' ? parsed.systemPrompt.trim() : '';
    if (rewrittenPrompt.length >= 20) {
      const addAllowed = Array.isArray(parsed?.addAllowed)
        ? parsed.addAllowed.map(String).filter(Boolean).slice(0, 2)
        : [];
      const addForbidden = Array.isArray(parsed?.addForbidden)
        ? parsed.addForbidden.map(String).filter(Boolean).slice(0, 2)
        : [];
      const upgradeSummary =
        typeof parsed?.upgradeSummary === 'string' && parsed.upgradeSummary.trim()
          ? parsed.upgradeSummary.trim()
          : '已结合面试复盘提炼优质准则并重写系统提示词';

      return applyUpgradeResult(
        repo,
        specialist,
        updatedAttempt,
        input,
        {
          systemPrompt: stripLegacyVersionClauses(rewrittenPrompt),
          allowedCapabilities: addAllowed.length
            ? dedupeMergeList(specialist.allowedCapabilities, addAllowed)
            : undefined,
          forbiddenCapabilities: addForbidden.length
            ? dedupeMergeList(specialist.forbiddenCapabilities, addForbidden)
            : undefined,
          upgradeSummary,
        },
        vault,
      );
    }
  } catch {
    // Fall back cleanly to deterministic distillation
  }

  return decideSpecialistInterview(repo, specialistId, input, vault);
}

function extractJsonBlock(raw: string): Record<string, unknown> | null {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : raw.trim();
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(candidate.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export async function generateInterviewCaseWithChief(
  repo: IGuildRepository,
  engines: EngineRegistry,
  params: {
    specialistId: string;
    focusTopic: string;
    difficulty?: 'senior' | 'staff' | 'principal';
    cwd?: string;
    dryRun?: boolean;
  },
): Promise<{ ok: boolean; interviewCase?: InterviewCase; specialist?: SpecialistProfile; error?: string }> {
  const specialist = repo.getSpecialist(params.specialistId);
  if (!specialist) return { ok: false, error: `未找到专家 ${params.specialistId}` };

  const chief = repo.getSpecialist('chief-interviewer');
  const topic = params.focusTopic.trim() || specialist.tagline;
  const difficulty = params.difficulty || 'staff';

  let title = `${topic.slice(0, 26)}（大厂实战陷阱题）`;
  let promptText = '';
  let rubric: string[] = [];

  if (params.dryRun || !chief) {
    promptText = [
      `【首席面试官大厂出题 · ${difficulty.toUpperCase()}】针对岗位「${specialist.name}」，围绕「${topic}」完成实战作答：`,
      '1. 先举出 2–3 个大厂百万级用户成熟标杆产品在该场景下的真实做法与权衡；',
      '2. 给出包含极端边界（高并发/脏数据/弱网或窄屏/权限隔离）的完整落地方案与量化指标；',
      '3. 指出 3 个 90% 普通工程师会踩的隐蔽生产坑及可自动拦截的防线。',
    ].join('\n');
    rubric = [
      '必须对标大厂大用户量真实产品，拒绝小众玩具与空洞口号',
      '给出明确数据/接口/状态契约与极端边界处理方案',
      '能识别隐藏生产坑并给出可验证的量化验收红线',
    ];
  } else {
    const taskPrompt = [
      `请作为全行业首席专家面试官，为岗位「${specialist.name}（${specialist.roleTitle}）」设计 1 道大厂 ${difficulty.toUpperCase()} 级高难实战陷阱面试题。`,
      `考察主题：${topic}`,
      `该岗位职责与禁区：允许=${specialist.allowedCapabilities.join('；')}｜禁止=${specialist.forbiddenCapabilities.join('；')}`,
      '严格返回单个 JSON 对象（不要多余说明）：',
      '{"title":"题目标题","prompt":"完整中文面试题（内置2-3个隐蔽真实生产陷阱）","rubric":["评分红线1","评分红线2","评分红线3","评分红线4"]}',
    ].join('\n');
    const fullPrompt = composeSpecialistPrompt(chief, taskPrompt, '');
    const resolvedChief = await engines.resolveExecutionEngine(chief.engine, repo);
    const res = await engines.execute(
      {
        engine: resolvedChief.engine,
        model: chief.model,
        effort: chief.effort,
        sandbox: 'read-only',
        prompt: fullPrompt,
        cwd: params.cwd || process.cwd(),
      },
      {},
      resolvedChief.config,
    );
    const parsed = extractJsonBlock(res.stdout);
    if (parsed && typeof parsed.prompt === 'string' && parsed.prompt.trim()) {
      title = String(parsed.title || title).trim();
      promptText = parsed.prompt.trim();
      rubric = Array.isArray(parsed.rubric)
        ? parsed.rubric.map(String).filter(Boolean)
        : ['必须对标大厂标杆并给出可落地细节'];
    } else {
      promptText = res.stdout.trim() || `请围绕「${topic}」给出大厂级完整落地方案与边界防线。`;
      rubric = ['对标大厂大用户量产品', '方案可落地且覆盖极端边界', '无空洞套话'];
    }
  }

  const newCase: InterviewCase = {
    id: `ci-${Date.now().toString(36)}`,
    title,
    difficulty,
    prompt: promptText,
    rubric,
  };
  const updated = repo.updateSpecialist(specialist.id, {
    interviewCases: [newCase, ...specialist.interviewCases],
  });
  return { ok: true, interviewCase: newCase, specialist: updated };
}

export async function evaluateAttemptWithChief(
  repo: IGuildRepository,
  engines: EngineRegistry,
  params: {
    specialistId: string;
    attemptId: string;
    cwd?: string;
    dryRun?: boolean;
  },
  vault?: ArchiveVault,
): Promise<{
  ok: boolean;
  evaluation?: InterviewerEvaluation;
  specialist?: SpecialistProfile;
  error?: string;
}> {
  const specialist = repo.getSpecialist(params.specialistId);
  if (!specialist) return { ok: false, error: `未找到专家 ${params.specialistId}` };

  const attempt = specialist.interviewHistory.find((a) => a.id === params.attemptId);
  if (!attempt) return { ok: false, error: `未找到面试记录 ${params.attemptId}` };

  const chief = repo.getSpecialist('chief-interviewer');
  let evaluation: InterviewerEvaluation;

  if (params.dryRun || !chief) {
    const respLen = attempt.response.length;
    const hasBench = /github|gitlab|飞书|钉钉|ant|arco|figma|dify|jira|linear|notion/i.test(attempt.response);
    const hasRisk = /边界|并发|安全|隔离|溢出|回滚|xss|报错|量化|验收/i.test(attempt.response);
    const suggestedScore = Math.min(
      95,
      Math.max(55, (respLen > 180 ? 74 : 58) + (hasBench ? 10 : 0) + (hasRisk ? 8 : 0)),
    );
    const recommendation: InterviewerEvaluation['recommendation'] =
      suggestedScore >= 85 ? 'hire' : suggestedScore >= 72 ? 'probation' : 'reject_and_upgrade';

    evaluation = {
      interviewerId: 'chief-interviewer',
      suggestedScore,
      recommendation,
      summary: `首席面试官初评（演练评估）：候选人 v${attempt.candidateVersion}（${attempt.engine}）回答结构完整度${respLen > 180 ? '较高' : '偏单薄'}，${hasBench ? '已结合大厂标杆' : '缺少大厂大用户量标杆对比'}，最终任免权由你拍板。`,
      strengths: [
        hasBench ? '引用了大厂成熟标杆作为设计依据' : '表达逻辑清晰，能切入主题',
        hasRisk ? '主动覆盖了关键异常边界与验证标准' : '响应速度达标',
      ],
      flaws: [
        ...(hasBench ? [] : ['未显式对标大厂百万级用户头部产品，缺乏行业水位锚点']),
        ...(hasRisk ? [] : ['缺少极端边界（并发/数据损坏/窄屏/安全）与量化红线']),
      ],
      followUpQuestions: [
        '如果数据规模放大 100 倍或遇到脏数据/并发写入，你的方案第一处崩溃点在哪里？',
        '这个方案里哪两条最容易复发的错误，可以立刻沉淀为机器硬门禁？',
      ],
      upgradeAdvice:
        recommendation === 'reject_and_upgrade'
          ? '建议淘汰并升至 v+1，强制注入大厂标杆对比约束与量化红线，或切至更强推理引擎复面。'
          : '如决定录用，建议首单配合关键节点人工把关观察实际产出稳定性。',
      evaluatedAt: new Date().toISOString(),
    };
  } else {
    const taskPrompt = [
      '请作为全行业首席专家面试官，严格评审以下候选专家的面试作答。记住硬约束：你只给客观评估与建议，绝不替老板直接录用。',
      `目标岗位：${specialist.name}（${specialist.roleTitle}，候选版本 v${attempt.candidateVersion}，引擎 ${attempt.engine}）`,
      `行业标杆策略：${specialist.benchmarkPolicy || '优先大厂大用户量产品'}`,
      `面试原题：\n${attempt.prompt}`,
      `候选人作答：\n${attempt.response.slice(0, 12000)}`,
      '严格返回单个 JSON 对象（不要多余文字）：',
      '{"suggestedScore":82,"recommendation":"hire|probation|reject_and_upgrade","summary":"一句话毒舌客观总结","strengths":["亮点1"],"flaws":["硬伤1"],"followUpQuestions":["犀利追问1","犀利追问2"],"upgradeAdvice":"如果淘汰应如何定向升级"}',
    ].join('\n\n');

    const fullPrompt = composeSpecialistPrompt(chief, taskPrompt, '');
    const resolvedChief = await engines.resolveExecutionEngine(chief.engine, repo);
    const res = await engines.execute(
      {
        engine: resolvedChief.engine,
        model: chief.model,
        effort: chief.effort,
        sandbox: 'read-only',
        prompt: fullPrompt,
        cwd: params.cwd || process.cwd(),
      },
      {},
      resolvedChief.config,
    );
    const parsed = extractJsonBlock(res.stdout);
    const recRaw = String(parsed?.recommendation || '');
    const recommendation: InterviewerEvaluation['recommendation'] =
      recRaw === 'hire' || recRaw === 'probation' || recRaw === 'reject_and_upgrade'
        ? recRaw
        : Number(parsed?.suggestedScore ?? 75) >= 85
          ? 'hire'
          : 'reject_and_upgrade';

    evaluation = {
      interviewerId: 'chief-interviewer',
      suggestedScore: Math.min(100, Math.max(0, Number(parsed?.suggestedScore ?? 75))),
      recommendation,
      summary: String(parsed?.summary || res.stdout.slice(0, 300)),
      strengths: Array.isArray(parsed?.strengths) ? parsed.strengths.map(String) : [],
      flaws: Array.isArray(parsed?.flaws) ? parsed.flaws.map(String) : [],
      followUpQuestions: Array.isArray(parsed?.followUpQuestions) ? parsed.followUpQuestions.map(String) : [],
      upgradeAdvice: String(parsed?.upgradeAdvice || ''),
      evaluatedAt: new Date().toISOString(),
    };
  }

  const updatedAttempt = repo.updateInterviewAttempt(attempt.id, { interviewerEval: evaluation });
  const updated = repo.getSpecialist(specialist.id);
  if (updated && updatedAttempt) {
    vault?.exportInterviewTranscript(updated, updatedAttempt);
  }
  return { ok: true, evaluation, specialist: updated };
}
