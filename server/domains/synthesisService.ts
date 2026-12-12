import type {
  DagWorkflow,
  EngineType,
  InterviewAttempt,
  LessonRecord,
  OutputContract,
  SpecialistProfile,
  SynthesizePreview,
} from '../../shared/types.js';
import type { EngineRegistry } from '../engines/registry.js';
import type { ArchiveVault } from '../storage/archiveVault.js';
import { AppError, type IGuildRepository } from '../storage/repository.js';
import { buildDefaultOutputContract } from '../storage/sqliteRepository.js';
import { recordLesson, retrieveTopLessons } from './learningService.js';
import { recruitNewSpecialist } from './specialistService.js';

function extractJsonObject(raw: string): Record<string, any> | null {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : raw.trim();
  const s = candidate.indexOf('{');
  const e = candidate.lastIndexOf('}');
  if (s === -1 || e === -1 || e <= s) return null;
  try {
    return JSON.parse(candidate.slice(s, e + 1)) as Record<string, any>;
  } catch {
    return null;
  }
}

export async function previewInterviewSynthesis(
  repo: IGuildRepository,
  engines: EngineRegistry,
  params: {
    sourceAttemptIds: string[];
    instruction: string;
    dryRun?: boolean;
  },
): Promise<SynthesizePreview> {
  const uniqueIds = [...new Set(params.sourceAttemptIds.map((s) => s.trim()).filter(Boolean))];
  if (uniqueIds.length === 0) {
    throw new AppError('VALIDATION_ERROR', '请至少勾选 1 条面试记录进行定向优化或融合孵化', 400);
  }

  const attempts: InterviewAttempt[] = [];
  for (const id of uniqueIds) {
    const att = repo.getInterviewAttempt(id);
    if (att) attempts.push(att);
  }
  if (attempts.length === 0) {
    throw new AppError('NOT_FOUND', '未找到选中的面试记录', 404);
  }

  const primaryAttempt = attempts[0];
  const primarySp = repo.getSpecialist(primaryAttempt.specialistId);
  if (!primarySp) {
    throw new AppError('NOT_FOUND', `未找到源专家 ${primaryAttempt.specialistId}`, 404);
  }

  const instruction =
    params.instruction.trim() ||
    (attempts.length > 1
      ? '融合所选多份面试记录的各自优势，去掉冗余套话，补齐极端边界与量化验收标准'
      : '保留本次回答的优秀结构，修补深度与边界细节，强化标准交付与下游交接');

  const isFusion = attempts.length > 1;
  const fallbackNextPrompt = [
    primarySp.systemPrompt,
    '',
    `[下一代${isFusion ? '融合' : '定向优化'}指令 · 基于 ${attempts.length} 份面试记录孵化]`,
    `- 用户诉求：${instruction}`,
    `- 融合/吸收来源：${attempts.map((a) => `${a.specialistId}(${a.engine} v${a.candidateVersion})`).join(' + ')}`,
    '- 强制落地：保留高分回答的架构清晰度与标杆依据，针对用户指出的不足逐项补齐边界防线、量化验收红线与 <handoff> 下游交接包。',
  ].join('\n');

  const fallback: SynthesizePreview = {
    sourceAttemptIds: attempts.map((a) => a.id),
    sourceSpecialistIds: [...new Set(attempts.map((a) => a.specialistId))],
    summary: isFusion
      ? `已融合 ${attempts.length} 条面试记录优势，并按你的要求「${instruction.slice(0, 60)}」生成下一代专家方案。`
      : `已基于「${primarySp.personaName || primarySp.name}（${primaryAttempt.engine}）」该次面试表现，按你的改进意见定向优化出下一代方案。`,
    keptStrengths: attempts.map(
      (a) => `吸收 ${a.specialistId}（${a.engine}）在「${a.caseTitle}」中的结构化论证与实战细节`,
    ),
    fixedWeaknesses: [`针对用户重点改进要求「${instruction}」建立显式约束与验收红线`],
    recommendedPersonaName: `${(primarySp.personaName || primarySp.name).replace(/（.*?）/g, '')} · 晋升版`,
    recommendedName: primarySp.name,
    recommendedEngine: primaryAttempt.engine,
    recommendedSpecialtyTags: [
      ...new Set([...(primarySp.specialtyTags || []), isFusion ? '多引擎融合进化' : '定向优化版']),
    ].slice(0, 5),
    recommendedOutputContract:
      primarySp.outputContract ||
      buildDefaultOutputContract({ id: primarySp.id, name: primarySp.name, roleTitle: primarySp.roleTitle }),
    previousSystemPrompt: primarySp.systemPrompt,
    nextSystemPrompt: fallbackNextPrompt,
    suggestedDraftLesson: {
      title: `面试孵化优化：${instruction.slice(0, 34)}`,
      trigger: `执行「${primarySp.name}」核心交付或架构评审任务时`,
      rootCause: `此前面试回答仍存在不足：${instruction}`,
      rule: `后续交付必须严格落实：${instruction}`,
      boundary: `适用于 ${primarySp.name} 同类高标准交付任务。`,
    },
  };

  if (params.dryRun) {
    return fallback;
  }

  const excerpts = attempts
    .map(
      (a, idx) =>
        `### 面试样本 #${idx + 1}（专家=${a.specialistId}，引擎=${a.engine}，版本=v${a.candidateVersion}，评分=${a.score ?? '未评'}）\n题目：${a.prompt.slice(0, 400)}\n回答摘要：\n${a.response.slice(0, 3500)}`,
    )
    .join('\n\n---\n\n');

  const prompt = [
    '你是 WorthyHall 集贤（大唐三省六部制智能体署衙）的治理与 Prompt 架构师。用户希望基于选中的面试样本和修改意见，总结优化并晋升/孵化出下一代更强的角色配置。命名请延续唐代官职风格（如「姓氏单字名 · 官职」），避免使用「专家」二字。',
    `基础专家：${primarySp.personaName || primarySp.name}（${primarySp.roleTitle}）`,
    `原有 System Prompt：\n${primarySp.systemPrompt}`,
    `用户的融合/改进要求：${instruction}`,
    `面试样本：\n${excerpts}`,
    '严格返回单个 JSON 对象（不要多余文字）：',
    JSON.stringify({
      summary: '一句话总结本次融合/优化的质变点',
      keptStrengths: ['保留/吸收的优点1', '保留/吸收的优点2'],
      fixedWeaknesses: ['修补的不满点1', '修补的不满点2'],
      recommendedPersonaName: '建议下一代花名',
      recommendedSpecialtyTags: ['标签1', '标签2', '标签3'],
      nextSystemPrompt: '完整重写、去重精炼后的新一代 System Prompt（不要机械拼接废话）',
      suggestedDraftLesson: {
        title: '可沉淀的经验草案标题',
        trigger: '触发场景',
        rootCause: '原问题根因',
        rule: '可执行优化规则',
        boundary: '适用边界',
      },
    }),
  ].join('\n\n');

  try {
    const resolved = await engines.resolveExecutionEngine('primary', repo);
    const res = await engines.execute(
      {
        engine: resolved.engine,
        model: resolved.config.defaultModel || 'default',
        effort: 'medium',
        sandbox: 'read-only',
        prompt,
        cwd: repo.paths.projectRoot,
      },
      {},
      resolved.config,
    );
    const parsed = extractJsonObject(res.stdout);
    if (!parsed || !parsed.nextSystemPrompt) return fallback;

    return {
      ...fallback,
      summary: String(parsed.summary || fallback.summary),
      keptStrengths: Array.isArray(parsed.keptStrengths)
        ? parsed.keptStrengths.map(String).filter(Boolean)
        : fallback.keptStrengths,
      fixedWeaknesses: Array.isArray(parsed.fixedWeaknesses)
        ? parsed.fixedWeaknesses.map(String).filter(Boolean)
        : fallback.fixedWeaknesses,
      recommendedPersonaName: String(parsed.recommendedPersonaName || fallback.recommendedPersonaName),
      recommendedSpecialtyTags: Array.isArray(parsed.recommendedSpecialtyTags)
        ? parsed.recommendedSpecialtyTags.map(String).filter(Boolean).slice(0, 5)
        : fallback.recommendedSpecialtyTags,
      nextSystemPrompt: String(parsed.nextSystemPrompt).trim(),
      suggestedDraftLesson: parsed.suggestedDraftLesson?.rule
        ? {
            title: String(parsed.suggestedDraftLesson.title || fallback.suggestedDraftLesson!.title),
            trigger: String(parsed.suggestedDraftLesson.trigger || fallback.suggestedDraftLesson!.trigger),
            rootCause: String(parsed.suggestedDraftLesson.rootCause || fallback.suggestedDraftLesson!.rootCause),
            rule: String(parsed.suggestedDraftLesson.rule),
            boundary: String(parsed.suggestedDraftLesson.boundary || fallback.suggestedDraftLesson!.boundary),
          }
        : fallback.suggestedDraftLesson,
    };
  } catch {
    return fallback;
  }
}

export interface CommitSynthesisInput {
  mode: 'upgrade_in_place' | 'create_new';
  targetSpecialistId: string;
  sourceAttemptIds: string[];
  personaName: string;
  name: string;
  engine: EngineType;
  specialtyTags: string[];
  systemPrompt: string;
  outputContract?: OutputContract;
  summary: string;
  /** Optional: immediately wire this next-gen specialist into a workflow! */
  addToWorkflow?: {
    workflowId: string;
    afterNodeId?: string;
    nodeLabel?: string;
    moduleKey?: string;
    requireApproval?: boolean;
  };
  /** Optional: also save dissatisfaction as a `draft` lesson (NEVER auto-injected) */
  saveDraftLesson?: {
    title: string;
    trigger: string;
    rootCause: string;
    rule: string;
    boundary: string;
  };
}

export function commitInterviewSynthesis(
  repo: IGuildRepository,
  vault: ArchiveVault,
  input: CommitSynthesisInput,
): {
  specialist: SpecialistProfile;
  workflow?: DagWorkflow;
  draftLesson?: LessonRecord;
} {
  const baseSp = repo.getSpecialist(input.targetSpecialistId);
  if (!baseSp) throw new AppError('NOT_FOUND', `未找到基础专家 ${input.targetSpecialistId}`, 404);

  let specialist: SpecialistProfile;
  if (input.mode === 'upgrade_in_place') {
    const nextVersion = baseSp.version + 1;
    const updated = repo.updateSpecialist(baseSp.id, {
      personaName: input.personaName.trim() || baseSp.personaName,
      name: input.name.trim() || baseSp.name,
      engine: input.engine,
      engineConfigured: true,
      sandbox: input.engine === 'codex' || input.engine === 'ocr' ? 'read-only' : baseSp.sandbox,
      specialtyTags: input.specialtyTags,
      systemPrompt: input.systemPrompt.trim(),
      outputContract: input.outputContract || baseSp.outputContract,
      version: nextVersion,
      upgradeLog: [
        {
          fromVersion: baseSp.version,
          toVersion: nextVersion,
          reason: `面试融合/定向优化孵化（来源：${input.sourceAttemptIds.join(', ')}）`,
          changes: input.summary,
          at: new Date().toISOString(),
        },
        ...baseSp.upgradeLog,
      ],
    });
    if (!updated) throw new AppError('INTERNAL_ERROR', '升级专家失败', 500);
    specialist = updated;
    vault.exportSpecialistManual(specialist, retrieveTopLessons(repo, specialist.id, 50));
  } else {
    const created = recruitNewSpecialist(
      repo,
      {
        personaName: input.personaName.trim() || `${baseSp.personaName || baseSp.name} · 进化版`,
        name: input.name.trim() || `${baseSp.name}（进化版）`,
        roleTitle: baseSp.roleTitle,
        tagline: baseSp.tagline,
        specialtyTags: input.specialtyTags,
        color: baseSp.color,
        engine: input.engine,
        engineConfigured: true,
        sandbox: input.engine === 'codex' || input.engine === 'ocr' ? 'read-only' : baseSp.sandbox,
        boundSkills: baseSp.boundSkills,
        benchmarkPolicy: baseSp.benchmarkPolicy,
        outputContract: input.outputContract || baseSp.outputContract,
        resourceHints: baseSp.resourceHints,
        allowedCapabilities: baseSp.allowedCapabilities,
        forbiddenCapabilities: baseSp.forbiddenCapabilities,
        systemPrompt: input.systemPrompt.trim(),
        interviewCases: baseSp.interviewCases,
      },
      vault,
    );
    if (!created.ok || !created.specialist) {
      throw new AppError('VALIDATION_ERROR', created.error || '孵化新角色失败', 400);
    }
    specialist = created.specialist;
  }

  let workflow: DagWorkflow | undefined;
  if (input.addToWorkflow?.workflowId) {
    const wf = repo.getWorkflow(input.addToWorkflow.workflowId);
    if (wf) {
      const maxX = wf.nodes.reduce((m, n) => Math.max(m, n.position.x), 80);
      const newNodeId = `node-${specialist.id}-${Date.now().toString(36).slice(-3)}`;
      const afterNode = input.addToWorkflow.afterNodeId
        ? wf.nodes.find((n) => n.id === input.addToWorkflow!.afterNodeId)
        : undefined;
      const newNode = {
        id: newNodeId,
        specialistId: specialist.id,
        label: input.addToWorkflow.nodeLabel?.trim() || specialist.personaName || specialist.name,
        moduleKey: input.addToWorkflow.moduleKey?.trim() || `${wf.id}:${newNodeId}`,
        inheritModuleContext: true,
        maxRejectLoops: 2,
        position: afterNode
          ? { x: afterNode.position.x + 280, y: afterNode.position.y }
          : { x: maxX + 280, y: 140 },
        enabled: true,
        requireApproval: Boolean(input.addToWorkflow.requireApproval),
      };
      const nextEdges = [...wf.edges];
      if (afterNode) {
        nextEdges.push({
          id: `e-${afterNode.id}-${newNodeId}-${Date.now().toString(36).slice(-3)}`,
          source: afterNode.id,
          target: newNodeId,
          kind: 'sequence',
        });
      }
      workflow = repo.upsertWorkflow({
        ...wf,
        nodes: [...wf.nodes, newNode],
        edges: nextEdges,
      });
    }
  }

  let draftLesson: LessonRecord | undefined;
  if (input.saveDraftLesson && input.saveDraftLesson.rule.trim().length >= 4) {
    const res = recordLesson(
      repo,
      {
        specialistId: specialist.id,
        moduleKey: input.addToWorkflow?.moduleKey,
        title: input.saveDraftLesson.title,
        trigger: input.saveDraftLesson.trigger,
        rootCause: input.saveDraftLesson.rootCause,
        rule: input.saveDraftLesson.rule,
        evidence: `面试融合/定向优化孵化（来源：${input.sourceAttemptIds.join(', ')}）`,
        boundary: input.saveDraftLesson.boundary,
        tags: ['interview-synthesize', specialist.id],
        severity: 'high',
        tier: 'draft', // NEVER auto-injected!
      },
      vault,
    );
    if (res.ok) draftLesson = res.lesson;
  }

  return { specialist, workflow, draftLesson };
}
