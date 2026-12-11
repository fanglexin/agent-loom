import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  CorrectionInboxItem,
  CorrectionSource,
  HardGateRule,
  HardGateViolation,
  LessonRecord,
  LessonTier,
} from '../../shared/types.js';
import type { ArchiveVault } from '../storage/archiveVault.js';
import type { IGuildRepository } from '../storage/repository.js';

export interface RecordLessonInput {
  specialistId: string;
  moduleKey?: string;
  title: string;
  trigger: string;
  rootCause: string;
  rule: string;
  evidence: string;
  boundary: string;
  tags?: string[];
  severity?: 'critical' | 'high' | 'medium' | 'low';
  tier?: 'draft' | 'soft';
}

export interface RecordLessonOutcome {
  ok: boolean;
  action?: 'added' | 'reinforced';
  lesson?: LessonRecord;
  autoPromoteRecommended?: boolean;
  error?: string;
}

const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'hub-dist',
  '.turbo',
  '.vite',
  'coverage',
  'data',
]);

function makeFingerprint(specialistId: string, title: string, rule: string): string {
  return crypto
    .createHash('sha256')
    .update(
      `${specialistId.trim().toLowerCase()}|${title.trim().toLowerCase()}|${rule
        .trim()
        .toLowerCase()
        .slice(0, 120)}`,
    )
    .digest('hex')
    .slice(0, 12);
}

function rankLessons(list: LessonRecord[], maxItems: number): LessonRecord[] {
  const sevWeight: Record<LessonRecord['severity'], number> = {
    critical: 40,
    high: 25,
    medium: 12,
    low: 5,
  };
  const active = list.filter((l) => l.tier === 'soft' || l.tier === 'promoted_hard_gate');
  active.sort((a, b) => {
    const scoreA =
      sevWeight[a.severity] +
      (a.tier === 'promoted_hard_gate' ? 20 : 0) +
      a.reinforcements * 10 +
      a.preventedCount * 5;
    const scoreB =
      sevWeight[b.severity] +
      (b.tier === 'promoted_hard_gate' ? 20 : 0) +
      b.reinforcements * 10 +
      b.preventedCount * 5;
    if (scoreB !== scoreA) return scoreB - scoreA;
    return b.updatedAt.localeCompare(a.updatedAt);
  });
  return active.slice(0, maxItems);
}

/**
 * L2 Retrieval (single specialist): ONLY returns active (`soft` / `promoted_hard_gate`).
 * `draft` and `archived` are STRICTLY excluded!
 */
export function retrieveTopLessons(
  repo: IGuildRepository,
  specialistId: string,
  maxItems: number = 6,
): LessonRecord[] {
  return rankLessons(repo.listLessons({ specialistId }), maxItems);
}

/**
 * v3.1 Module-Aware L2 Retrieval: merges `specialistId` active lessons UNION `moduleKey` shared active lessons,
 * so replacing Specialist A with Specialist A1 on Module 1 automatically grants transparent access to Module 1 lessons!
 * Still STRICTLY excludes `draft` and `archived`.
 */
export function retrieveContextualLessons(
  repo: IGuildRepository,
  specialistId: string,
  moduleKey?: string,
  maxItems: number = 8,
): LessonRecord[] {
  const byId = new Map<string, LessonRecord>();
  for (const l of repo.listLessons({ specialistId })) {
    if (l.tier === 'soft' || l.tier === 'promoted_hard_gate') byId.set(l.id, l);
  }
  if (moduleKey?.trim()) {
    for (const l of repo.listLessons({ moduleKey: moduleKey.trim() })) {
      if (l.tier === 'soft' || l.tier === 'promoted_hard_gate') byId.set(l.id, l);
    }
  }
  return rankLessons([...byId.values()], maxItems);
}

export function formatLessonsForPrompt(lessons: LessonRecord[], currentSpecialistId?: string): string {
  if (!lessons.length) return '';
  return lessons
    .map((l) => {
      const badge = l.tier === 'promoted_hard_gate' ? '[硬门禁已生效]' : `[复发×${l.reinforcements}]`;
      const shared =
        currentSpecialistId && l.specialistId !== currentSpecialistId && l.moduleKey
          ? `[模块「${l.moduleKey}」共享 · 前任 ${l.specialistId}] `
          : '';
      return `- **${l.id} ${badge} ${shared}${l.title}**\n  - 触发：${l.trigger}\n  - 强制规则：${l.rule}\n  - 边界：${l.boundary}`;
    })
    .join('\n');
}

function syncSpecialistManual(repo: IGuildRepository, vault: ArchiveVault | undefined, specialistId: string): void {
  if (!vault) return;
  const sp = repo.getSpecialist(specialistId);
  if (!sp) return;
  const active = retrieveTopLessons(repo, specialistId, 50);
  vault.exportSpecialistManual(sp, active);
}

export function enqueueCorrection(
  repo: IGuildRepository,
  input: {
    specialistId: string;
    moduleKey?: string;
    source: CorrectionSource;
    sourceRefId: string;
    rawFeedback: string;
    contextExcerpt?: string;
  },
): CorrectionInboxItem {
  const now = new Date().toISOString();
  const item: CorrectionInboxItem = {
    id: `COR-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
    specialistId: input.specialistId.trim(),
    moduleKey: input.moduleKey?.trim() || undefined,
    source: input.source,
    sourceRefId: input.sourceRefId.trim() || 'manual',
    rawFeedback: input.rawFeedback.trim(),
    contextExcerpt: (input.contextExcerpt || '').trim().slice(0, 600),
    status: 'pending',
    createdAt: now,
    updatedAt: now,
  };
  return repo.createCorrection(item);
}

export function buildDraftFromCorrection(
  repo: IGuildRepository,
  correctionId: string,
): { ok: boolean; draftInput?: RecordLessonInput; correction?: CorrectionInboxItem; error?: string } {
  const item = repo.getCorrection(correctionId);
  if (!item) return { ok: false, error: `未找到纠错记录 ${correctionId}` };
  const sp = repo.getSpecialist(item.specialistId);
  const spName = sp?.personaName || sp?.name || item.specialistId;
  const fb = item.rawFeedback.trim();

  const sourceLabel: Record<CorrectionSource, string> = {
    dag_revise: '流程关键节点打回重做',
    dag_approve_note: '流程节点通过时的补充纠偏',
    dag_node_feedback: '节点巡检快速纠错反馈',
    dag_human_edit: '人工调优产物总结',
    peer_reject: '专家互审打回复盘',
    consult_feedback: '单专家直连对话纠偏',
    interview_reject: '面试淘汰复盘教训',
    interview_synthesize: '面试融合优化沉淀',
    harness_autofix: '自动验收高信号修复',
    manual: '人工手动录入',
  };

  return {
    ok: true,
    correction: item,
    draftInput: {
      specialistId: item.specialistId,
      moduleKey: item.moduleKey,
      title: `${sourceLabel[item.source]}：${fb.slice(0, 38)}`,
      trigger: `当「${spName}」${item.moduleKey ? `在模块「${item.moduleKey}」` : ''}执行同类任务时`,
      rootCause: `初版输出存在偏差，纠偏指出：${fb}`,
      rule: `后续交付必须先核验并满足：${fb}`,
      evidence: `来源 ${sourceLabel[item.source]}（${item.sourceRefId}）${item.contextExcerpt ? `；上下文摘要：${item.contextExcerpt.slice(0, 120)}` : ''}`,
      boundary: `适用于「${spName}」${item.moduleKey ? `及模块「${item.moduleKey}」` : ''}同类交付场景，避免过度泛化。`,
      tags: [item.source, item.specialistId, ...(item.moduleKey ? [item.moduleKey] : [])],
      severity: item.source === 'interview_reject' || item.source === 'peer_reject' ? 'high' : 'medium',
      tier: 'draft',
    },
  };
}

export function recordLesson(
  repo: IGuildRepository,
  input: RecordLessonInput,
  vault?: ArchiveVault,
): RecordLessonOutcome {
  for (const field of ['specialistId', 'title', 'trigger', 'rootCause', 'rule', 'evidence', 'boundary'] as const) {
    if (!input[field] || String(input[field]).trim().length < 4) {
      return {
        ok: false,
        error: `三门槛拦截：字段 "${field}" 缺失或过短（至少 4 个字符，禁止空泛口号）。`,
      };
    }
  }

  const fp = makeFingerprint(input.specialistId, input.title, input.rule);
  const now = new Date().toISOString();
  const existing = repo.findLessonByFingerprint(fp);

  if (existing) {
    existing.reinforcements += 1;
    existing.updatedAt = now;
    if (input.moduleKey && !existing.moduleKey) existing.moduleKey = input.moduleKey.trim();
    if (!existing.evidence.includes(input.evidence.trim())) {
      existing.evidence = `${existing.evidence}；追加实证：${input.evidence.trim()}`;
    }
    if (input.tier === 'soft' && (existing.tier === 'draft' || existing.tier === 'archived')) {
      existing.tier = 'soft';
    }
    repo.upsertLesson(existing);
    if (existing.tier === 'soft') syncSpecialistManual(repo, vault, existing.specialistId);
    return {
      ok: true,
      action: 'reinforced',
      lesson: existing,
      autoPromoteRecommended:
        existing.tier === 'soft' && (existing.reinforcements >= 2 || existing.severity === 'critical'),
    };
  }

  const totalCount = repo.listLessons().length;
  let seq = totalCount + 1;
  let nextId = `L-${String(seq).padStart(3, '0')}`;
  while (repo.getLesson(nextId)) {
    seq += 1;
    nextId = `L-${String(seq).padStart(3, '0')}`;
  }

  const created: LessonRecord = {
    id: nextId,
    fingerprint: fp,
    specialistId: input.specialistId.trim(),
    moduleKey: input.moduleKey?.trim() || undefined,
    title: input.title.trim(),
    trigger: input.trigger.trim(),
    rootCause: input.rootCause.trim(),
    rule: input.rule.trim(),
    evidence: input.evidence.trim(),
    boundary: input.boundary.trim(),
    tags: (input.tags || []).map((t) => t.trim()).filter(Boolean),
    severity: input.severity || 'high',
    tier: input.tier || 'draft',
    reinforcements: 1,
    preventedCount: 0,
    createdAt: now,
    updatedAt: now,
  };

  repo.upsertLesson(created);
  if (created.tier === 'soft') syncSpecialistManual(repo, vault, created.specialistId);
  return {
    ok: true,
    action: 'added',
    lesson: created,
    autoPromoteRecommended: created.tier === 'soft' && created.severity === 'critical',
  };
}

export function refineCorrectionToLesson(
  repo: IGuildRepository,
  correctionId: string,
  lessonInput: RecordLessonInput,
  vault?: ArchiveVault,
): { ok: boolean; lesson?: LessonRecord; correction?: CorrectionInboxItem; error?: string } {
  const correction = repo.getCorrection(correctionId);
  if (!correction) return { ok: false, error: `未找到纠错记录 ${correctionId}` };

  const res = recordLesson(
    repo,
    {
      ...lessonInput,
      specialistId: lessonInput.specialistId || correction.specialistId,
      moduleKey: lessonInput.moduleKey || correction.moduleKey,
      tier: lessonInput.tier || 'draft',
    },
    vault,
  );
  if (!res.ok || !res.lesson) return { ok: false, error: res.error };

  const updated = repo.updateCorrection(correctionId, {
    status: 'refined',
    lessonId: res.lesson.id,
  });
  return { ok: true, lesson: res.lesson, correction: updated };
}

export function setLessonTier(
  repo: IGuildRepository,
  lessonId: string,
  tier: Exclude<LessonTier, 'promoted_hard_gate'>,
  vault?: ArchiveVault,
): LessonRecord | undefined {
  const lesson = repo.getLesson(lessonId);
  if (!lesson) return undefined;
  lesson.tier = tier;
  lesson.updatedAt = new Date().toISOString();
  repo.upsertLesson(lesson);
  syncSpecialistManual(repo, vault, lesson.specialistId);
  return lesson;
}

export function promoteLessonToHardGate(
  repo: IGuildRepository,
  lessonId: string,
  gateInput: {
    name?: string;
    fileGlob: string;
    kind: 'forbid_regex' | 'require_regex';
    pattern: string;
    severity?: 'blocking' | 'high';
  },
  vault?: ArchiveVault,
): { ok: boolean; gate?: HardGateRule; lesson?: LessonRecord; error?: string } {
  try {
    new RegExp(gateInput.pattern, 'm');
  } catch (err) {
    return { ok: false, error: `无效正则表达式：${(err as Error).message}` };
  }

  const lesson = repo.getLesson(lessonId);
  if (!lesson) return { ok: false, error: `未找到经验条目 ${lessonId}` };

  const existingGates = repo.listHardGates();
  let seq = existingGates.length + 1;
  let gateId = `HG-${String(seq).padStart(3, '0')}`;
  const existingIds = new Set(existingGates.map((g) => g.id));
  while (existingIds.has(gateId)) {
    seq += 1;
    gateId = `HG-${String(seq).padStart(3, '0')}`;
  }

  const gate: HardGateRule = {
    id: gateId,
    lessonId: lesson.id,
    specialistId: lesson.specialistId,
    name: (gateInput.name || lesson.title).trim(),
    description: lesson.rule,
    fileGlob: gateInput.fileGlob.trim() || '**/*.{ts,tsx,js,css,html}',
    kind: gateInput.kind,
    pattern: gateInput.pattern,
    severity: gateInput.severity || 'high',
    enabled: true,
    hitCount: 0,
    createdAt: new Date().toISOString(),
  };

  lesson.tier = 'promoted_hard_gate';
  lesson.hardGateId = gateId;
  lesson.updatedAt = new Date().toISOString();

  repo.upsertHardGate(gate);
  repo.upsertLesson(lesson);
  syncSpecialistManual(repo, vault, lesson.specialistId);
  return { ok: true, gate, lesson };
}

function globToRegex(glob: string): RegExp {
  let s = glob.replace(/\\/g, '/').trim();
  s = s.replace(/[.+^$|()[\]]/g, '\\$&');
  s = s.replace(/\{([^}]+)\}/g, (_, group: string) => `(${group.split(',').join('|')})`);
  s = s.replace(/\*\*\//g, '(.*/)?');
  s = s.replace(/\*\*/g, '.*');
  s = s.replace(/\*/g, '[^/]*');
  return new RegExp(`^${s}$`, 'i');
}

function walkFiles(rootDir: string, maxFiles: number = 1200): string[] {
  const out: string[] = [];
  function visit(dir: string): void {
    if (out.length >= maxFiles) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (out.length >= maxFiles) return;
      if (ent.isDirectory()) {
        if (SKIP_DIRS.has(ent.name)) continue;
        visit(path.join(dir, ent.name));
      } else if (ent.isFile()) {
        out.push(path.join(dir, ent.name));
      }
    }
  }
  visit(rootDir);
  return out;
}

export function scanRepoWithHardGates(
  repo: IGuildRepository,
  targetRepo: string,
): {
  scannedFiles: number;
  rulesExecuted: number;
  passed: boolean;
  violations: HardGateViolation[];
} {
  const resolvedRepo = path.resolve(targetRepo);
  if (!fs.existsSync(resolvedRepo)) {
    return { scannedFiles: 0, rulesExecuted: 0, passed: false, violations: [] };
  }

  const gates = repo.listHardGates();
  const enabledGates = gates.filter((g) => g.enabled);
  const allFiles = walkFiles(resolvedRepo);
  const relFiles = allFiles.map((f) => ({
    abs: f,
    rel: path.relative(resolvedRepo, f).replace(/\\/g, '/'),
  }));

  const violations: HardGateViolation[] = [];

  for (const gate of enabledGates) {
    const matcher = globToRegex(gate.fileGlob);
    const matchedFiles = relFiles.filter((f) => matcher.test(f.rel));
    if (matchedFiles.length === 0) continue;

    let rx: RegExp;
    try {
      rx = new RegExp(gate.pattern, 'm');
    } catch {
      continue;
    }

    let gateHit = false;
    if (gate.kind === 'forbid_regex') {
      for (const f of matchedFiles) {
        const text = fs.readFileSync(f.abs, 'utf-8');
        const lines = text.split(/\r?\n/);
        lines.forEach((line, idx) => {
          if (rx.test(line)) {
            violations.push({
              ruleId: gate.id,
              ruleName: gate.name,
              severity: gate.severity,
              file: f.rel,
              line: idx + 1,
              message: `命中禁用模式：${gate.description}`,
            });
            gate.hitCount += 1;
            gateHit = true;
          }
        });
      }
    } else {
      const anySatisfied = matchedFiles.some((f) => rx.test(fs.readFileSync(f.abs, 'utf-8')));
      if (!anySatisfied) {
        violations.push({
          ruleId: gate.id,
          ruleName: gate.name,
          severity: gate.severity,
          file: matchedFiles[0].rel,
          line: 1,
          message: `未检测到必需硬规则（共扫描 ${matchedFiles.length} 个匹配文件）：${gate.description}`,
        });
        gate.hitCount += 1;
        gateHit = true;
      }
    }

    if (gateHit) {
      repo.upsertHardGate(gate);
      const linked = repo.getLesson(gate.lessonId);
      if (linked) {
        linked.preventedCount += 1;
        linked.updatedAt = new Date().toISOString();
        repo.upsertLesson(linked);
      }
    }
  }

  return {
    scannedFiles: allFiles.length,
    rulesExecuted: enabledGates.length,
    passed: violations.length === 0,
    violations,
  };
}
