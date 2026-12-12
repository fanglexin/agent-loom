import fs from 'node:fs';
import path from 'node:path';
import type {
  DagWorkflow,
  HardGateRule,
  LessonRecord,
  SpecialistProfile,
  WorkflowRunRecord,
} from '../../shared/types.js';
import type { ArchiveVault } from './archiveVault.js';
import {
  CHIEF_INTERVIEWER_SYSTEM_PROMPT,
  isLegacyChiefInterviewerPrompt,
} from './builtinPrompts.js';
import type { IGuildRepository } from './repository.js';

/**
 * Editable default human-friendly Chinese persona names & specialty tags
 * applied only when migrating legacy specialists that lack `personaName`.
 */
const LEGACY_ANCIENT_PERSONA_NAMES: Record<string, string> = {
  'chief-interviewer': '严衡 · 吏部考功郎',
  researcher: '林砚 · 翰林待诏',
  architect: '沈策 · 中书舍人',
  'codex-redteam': '陆锋 · 门下给事中',
  'domain-security': '程默 · 兵部司马',
  'ui-craft': '苏白 · 将作少监',
  'qa-craft-auditor': '周检 · 监察御史',
  'ocr-auditor': '季审 · 殿中侍御史',
  reflector: '顾思 · 史馆修撰',
};

const DEFAULT_PERSONA_DECORATIONS: Record<string, { personaName: string; specialtyTags: string[] }> = {
  'chief-interviewer': {
    personaName: '首席面试官',
    specialtyTags: ['大厂 P7/P8 陷阱题', '毒舌客观初评', '只建议不越权'],
  },
  researcher: {
    personaName: '行业研究员',
    specialtyTags: ['百万级大厂标杆', '竞品深度对比', '架构取舍'],
  },
  architect: {
    personaName: '系统架构师',
    specialtyTags: ['规格与契约建模', '状态机边界', '解耦分层'],
  },
  'codex-redteam': {
    personaName: '代码审查官',
    specialtyTags: ['只读严格审查', '并发与越权审计', '边界击穿'],
  },
  'domain-security': {
    personaName: '后端与安全工程师',
    specialtyTags: ['领域逻辑实现', '数据一致性', '零漏洞防线'],
  },
  'ui-craft': {
    personaName: 'UI/UX 设计师',
    specialtyTags: ['Emil 动效美学', '信息层级', '极值状态打磨'],
  },
  'qa-craft-auditor': {
    personaName: '质量验收工程师',
    specialtyTags: ['真实浏览器实测', '200 分体验验收', 'L3 硬门禁扫描'],
  },
  'ocr-auditor': {
    personaName: 'Diff 审计工程师',
    specialtyTags: ['Diff 回归审计', '异构模型复核', '降级容错'],
  },
  reflector: {
    personaName: '经验沉淀工程师',
    specialtyTags: ['复发模式提炼', '三门槛经验沉淀', '硬门禁晋升'],
  },
};

function readLegacyJson<T>(filePath: string, fallback: T): T {
  if (!fs.existsSync(filePath)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf-8')) as T;
  } catch {
    return fallback;
  }
}

export interface MigrationReport {
  skipped: boolean;
  specialistsImported: number;
  attemptsImported: number;
  workflowsImported: number;
  lessonsImported: number;
  hardGatesImported: number;
  runsImported: number;
}

/**
 * Lossless one-time migration from legacy JSON files (`specialists/registry.json`,
 * `workflows/workflows.json`, `memory/lessons.json`, `memory/hard-gates.json`, `runs/*.json`)
 * into SQLite WAL + Permanent Archives. Original legacy JSON files are left completely untouched.
 */
export function migrateLegacyJsonIfNeeded(
  repo: IGuildRepository,
  vault: ArchiveVault,
): MigrationReport {
  if (repo.hasMigration('legacy_json_v1')) {
    if (!repo.hasMigration('modernize_persona_names_v1')) {
      for (const [spId, oldAncientName] of Object.entries(LEGACY_ANCIENT_PERSONA_NAMES)) {
        const sp = repo.getSpecialist(spId);
        const deco = DEFAULT_PERSONA_DECORATIONS[spId];
        if (sp && deco && sp.personaName === oldAncientName) {
          const nextTags = (sp.specialtyTags || []).map((t) =>
            t === '只读封驳挑刺' ? '只读严格审查' : t,
          );
          repo.updateSpecialist(spId, {
            personaName: deco.personaName,
            specialtyTags: nextTags,
          });
        }
      }
      repo.recordMigration('modernize_persona_names_v1');
    }
    return {
      skipped: true,
      specialistsImported: 0,
      attemptsImported: 0,
      workflowsImported: 0,
      lessonsImported: 0,
      hardGatesImported: 0,
      runsImported: 0,
    };
  }

  let specialistsImported = 0;
  let attemptsImported = 0;
  let workflowsImported = 0;
  let lessonsImported = 0;
  let hardGatesImported = 0;
  let runsImported = 0;

  // 1. Lessons (import first so specialist manuals can include active lessons)
  const legacyLessons = readLegacyJson<LessonRecord[]>(repo.paths.legacyLessonsFile, []);
  for (const lesson of legacyLessons) {
    if (!lesson.id || !lesson.fingerprint) continue;
    repo.upsertLesson(lesson);
    lessonsImported += 1;
  }

  // 2. Hard Gates
  const legacyGates = readLegacyJson<HardGateRule[]>(repo.paths.legacyHardGatesFile, []);
  for (const gate of legacyGates) {
    if (!gate.id) continue;
    repo.upsertHardGate(gate);
    hardGatesImported += 1;
  }

  // 3. Specialists + ALL historical interview attempts (zero truncation!)
  const legacySpecialists = readLegacyJson<SpecialistProfile[]>(repo.paths.legacySpecialistsFile, []);
  for (const rawSp of legacySpecialists) {
    if (!rawSp.id) continue;
    const deco = DEFAULT_PERSONA_DECORATIONS[rawSp.id];
    const enriched: SpecialistProfile = {
      ...rawSp,
      systemPrompt:
        rawSp.id === 'chief-interviewer' && isLegacyChiefInterviewerPrompt(rawSp.systemPrompt)
          ? CHIEF_INTERVIEWER_SYSTEM_PROMPT
          : rawSp.systemPrompt,
      personaName: rawSp.personaName || deco?.personaName || rawSp.name,
      specialtyTags:
        rawSp.specialtyTags && rawSp.specialtyTags.length > 0
          ? rawSp.specialtyTags
          : deco?.specialtyTags || [],
      boundSkills: rawSp.boundSkills || [],
    };
    if (!repo.getSpecialist(enriched.id)) {
      repo.createSpecialist(enriched);
      specialistsImported += 1;
      attemptsImported += (enriched.interviewHistory || []).length;

      const spLessons = repo
        .listLessons({ specialistId: enriched.id })
        .filter((l) => l.tier === 'soft' || l.tier === 'promoted_hard_gate');
      vault.exportSpecialistManual(enriched, spLessons);
      for (const att of enriched.interviewHistory || []) {
        vault.exportInterviewTranscript(enriched, att);
      }
    }
  }

  // 4. Workflows (preserve user's exact live workflows without re-adding deleted ones!)
  const legacyWorkflows = readLegacyJson<DagWorkflow[]>(repo.paths.legacyWorkflowsFile, []);
  for (const wf of legacyWorkflows) {
    if (!wf.id) continue;
    repo.upsertWorkflow(wf);
    workflowsImported += 1;
  }

  // 5. Historical runs JSON files if present
  if (fs.existsSync(repo.paths.legacyRunsDir)) {
    for (const ent of fs.readdirSync(repo.paths.legacyRunsDir)) {
      if (!ent.endsWith('.json')) continue;
      const run = readLegacyJson<WorkflowRunRecord | null>(path.join(repo.paths.legacyRunsDir, ent), null);
      if (run && run.id && run.workflowId) {
        repo.saveRun(run);
        runsImported += 1;
      }
    }
  }

  repo.recordMigration('legacy_json_v1');
  repo.recordMigration('modernize_persona_names_v1');

  return {
    skipped: false,
    specialistsImported,
    attemptsImported,
    workflowsImported,
    lessonsImported,
    hardGatesImported,
    runsImported,
  };
}
