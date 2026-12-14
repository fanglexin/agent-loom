import dagre from 'dagre';
import type {
  DagEdgeConfig,
  DagNodeConfig,
  DagWorkflow,
  EngineType,
  GeneratedRoleDraft,
  ProposedWorkflowRole,
  SpecialistProfile,
  WorkflowCommitInput,
  WorkflowConfirmedRoleRef,
  WorkflowDagEdgeDraft,
  WorkflowDagNodeDraft,
  WorkflowDagPlan,
  WorkflowRoleMatch,
  WorkflowRolePlan,
} from '../../shared/types.js';
import type { EngineRegistry } from '../engines/registry.js';
import type { ArchiveVault } from '../storage/archiveVault.js';
import { AppError, type IGuildRepository } from '../storage/repository.js';
import { buildFallbackRoleDraft } from './roleGeneratorService.js';
import { discoverInstalledSkills } from './skillsCatalog.js';
import { recruitNewSpecialist } from './specialistService.js';

function extractJsonObject(raw: string): Record<string, any> | null {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : raw.trim();
  const s = candidate.indexOf('{');
  const e = candidate.lastIndexOf('}');
  if (s < 0 || e <= s) return null;
  try {
    return JSON.parse(candidate.slice(s, e + 1));
  } catch {
    return null;
  }
}

function layoutDagNodes(
  nodes: WorkflowDagNodeDraft[],
  edges: WorkflowDagEdgeDraft[],
): WorkflowDagNodeDraft[] {
  const g = new dagre.graphlib.Graph();
  g.setGraph({ rankdir: 'LR', ranksep: 90, nodesep: 60, marginx: 40, marginy: 40 });
  g.setDefaultEdgeLabel(() => ({}));

  for (const n of nodes) {
    g.setNode(n.id, { width: 240, height: 110 });
  }
  for (const e of edges) {
    if (e.kind !== 'loop_on_fail' && g.hasNode(e.source) && g.hasNode(e.target)) {
      g.setEdge(e.source, e.target);
    }
  }
  dagre.layout(g);

  return nodes.map((n, idx) => {
    const pos = g.node(n.id);
    if (pos && Number.isFinite(pos.x) && Number.isFinite(pos.y)) {
      return {
        ...n,
        position: {
          x: Math.round(pos.x - 120),
          y: Math.round(pos.y - 55),
        },
      };
    }
    return {
      ...n,
      position: { x: 80 + idx * 290, y: 120 },
    };
  });
}

function buildFallbackRolePlan(
  idea: string,
  existingSpecialists: SpecialistProfile[],
  skillNames: string[],
  usedEngine: EngineType,
): WorkflowRolePlan {
  const lower = idea.toLowerCase();
  const matchedRoles: WorkflowRoleMatch[] = [];
  const scored = existingSpecialists
    .map((sp) => {
      const haystack = `${sp.name} ${sp.personaName || ''} ${sp.roleTitle} ${sp.tagline} ${(sp.specialtyTags || []).join(' ')}`.toLowerCase();
      let score = 0;
      for (const kw of lower.split(/[\s,，。、；;+/]+/).filter((w) => w.length >= 2)) {
        if (haystack.includes(kw)) score += 2;
      }
      for (const tag of sp.specialtyTags || []) {
        const tl = tag.trim().toLowerCase();
        if (tl.length >= 2 && lower.includes(tl)) score += 2;
      }
      if (/架构|方案|设计|规划/.test(idea) && /架构|中书|方案/.test(haystack)) score += 3;
      if (/前端|ui|页面|交互|界面/.test(idea) && /ui|设计|将作|前端/.test(haystack)) score += 3;
      if (/后端|接口|开发|代码|安全|权限/.test(idea) && /工部|安全|开发|领域/.test(haystack)) score += 3;
      if (/审查|红队|审计|评审|测试|qa/.test(idea) && /红队|审查|御史|门下|测试|qa/.test(haystack)) score += 3;
      if (/调研|竞品|分析|情报/.test(idea) && /调研|不良帅|情报/.test(haystack)) score += 3;
      return { sp, score };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);

  for (const item of scored) {
    matchedRoles.push({
      specialistId: item.sp.id,
      assignedDuty: `负责「${idea.slice(0, 24)}」中的${item.sp.name}环节`,
      matchReason: `现有角色「${item.sp.personaName || item.sp.name}」的专长（${(item.sp.specialtyTags || []).slice(0, 3).join('、') || item.sp.tagline}）与当前任务匹配`,
      selected: true,
    });
  }

  const proposedNewRoles: ProposedWorkflowRole[] = [];
  if (matchedRoles.length === 0) {
    const draft = buildFallbackRoleDraft(idea, skillNames);
    proposedNewRoles.push({
      tempId: `new-role-1`,
      reason: `现有角色库未找到直接匹配「${idea.slice(0, 28)}」的专职角色，建议新抽象此角色负责主链路交付`,
      draft,
      engine: 'primary',
      hireMode: 'hired',
      selected: true,
    });
  }

  return {
    taskSummary: `围绕「${idea}」拆解协作角色，优先复用现有角色库并在缺失环节补充专属角色。`,
    usedEngine,
    usedFallback: true,
    matchedRoles,
    proposedNewRoles,
  };
}

/**
 * Step 1 of Two-Step Workflow Composer:
 * Primary Agent inspects existing roles, matches reusable ones first,
 * and abstracts new roles only for uncovered capabilities.
 */
export async function planWorkflowRoles(
  repo: IGuildRepository,
  engines: EngineRegistry,
  params: {
    idea: string;
    engine?: EngineType;
    preferExisting?: boolean;
    feedback?: string;
    dryRun?: boolean;
  },
): Promise<WorkflowRolePlan> {
  const idea = (params.idea || '').trim();
  if (idea.length < 3) {
    throw new AppError('VALIDATION_ERROR', '请至少用 3 个字描述你想编排的任务目标', 400);
  }

  const existingSpecialists = repo
    .listSpecialists()
    .filter((s) => !s.isMetaInterviewer && s.hireStatus !== 'rejected');
  const skills = discoverInstalledSkills();
  const skillNames = skills.map((s) => s.name);

  if (params.dryRun) {
    return buildFallbackRolePlan(idea, existingSpecialists, skillNames, params.engine || 'primary');
  }

  const resolved = await engines.resolveExecutionEngine(params.engine || 'primary', repo);
  const existingCatalog = existingSpecialists.map((s) => ({
    id: s.id,
    personaName: s.personaName || s.name,
    name: s.name,
    roleTitle: s.roleTitle,
    tagline: s.tagline,
    specialtyTags: (s.specialtyTags || []).slice(0, 5),
    hireStatus: s.hireStatus,
  }));

  const skillSummary = skills
    .slice(0, 25)
    .map((s) => `${s.name}: ${s.description.slice(0, 60)}`)
    .join('\n');

  const prompt = [
    '你是 WorthyHall 的主 Agent（流程总管）。用户希望通过一句话创建一个多智能体协作任务流程。',
    '当前是【第 1 步：角色阵容规划】，请严格遵守「先查现成角色、缺失再抽象新角色」原则：',
    `用户一句话任务目标：${idea}`,
    params.feedback?.trim() ? `用户补充调整要求（必须优先满足）：${params.feedback.trim()}` : '',
    `优先复用现成角色策略：${params.preferExisting !== false ? '严格优先复用现有角色，仅当现有角色库确实缺少关键职能时才提出新角色' : '平衡复用与新建'}`,
    `现有角色库目录（matchedRoles 中的 specialistId 只能从以下 id 中精确选取，严禁编造）：\n${JSON.stringify(existingCatalog, null, 2)}`,
    `本机已安装 Skills（新角色 boundSkills 只能从中挑选 0-3 个）：\n${skillSummary || '（无）'}`,
    '输出要求：',
    '1. 整个流程建议控制在 2–5 个核心角色，精炼不冗余；',
    '2. 若现有角色能胜任某阶段，放入 matchedRoles 并写清 assignedDuty 与 matchReason；',
    '3. 仅对现有角色无法覆盖的缺失环节，放入 proposedNewRoles，每个新角色必须给出完整可直接创建的角色草案（含 personaName、name、roleTitle、tagline、specialtyTags、systemPrompt、outputContract、interviewCaseTitle、interviewCasePrompt、interviewRubric）；',
    '4. 严格输出单个 JSON 对象（不要任何多余解释文字）：',
    JSON.stringify({
      taskSummary: '一句话总结任务拆解思路与核心交付阶段',
      matchedRoles: [
        {
          specialistId: '必须来自现有角色库的精确 id',
          assignedDuty: '该角色在本任务中具体负责什么',
          matchReason: '为什么优先复用这位现成角色',
        },
      ],
      proposedNewRoles: [
        {
          tempId: 'new-role-1',
          reason: '为什么现有角色库无法覆盖，需要新抽象该角色',
          personaName: '角色名称 · 职能头衔',
          name: '简洁角色名称',
          roleTitle: 'English Role Title',
          tagline: '一句话职责定位',
          specialtyTags: ['标签1', '标签2'],
          boundSkills: [],
          allowedCapabilities: ['允许能力1', '允许能力2'],
          forbiddenCapabilities: ['禁区1'],
          benchmarkPolicy: '行业高标准对标策略',
          outputContract: {
            audience: 'both',
            userGoal: '给用户交付的目标结果',
            nextSpecialistGoal: '给下游角色交接的关键上下文',
            requiredSections: ['核心结论', '详细方案', '下游交接包'],
            qualityChecklist: ['验收标准1', '验收标准2'],
          },
          systemPrompt: '精炼、专业、强约束的角色 System Prompt',
          interviewCaseTitle: '首轮实战面试题标题',
          interviewCasePrompt: '完整实战面试题',
          interviewRubric: ['评分红线1', '评分红线2'],
        },
      ],
    }),
  ]
    .filter(Boolean)
    .join('\n\n');

  try {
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
    if (!parsed) {
      return buildFallbackRolePlan(idea, existingSpecialists, skillNames, resolved.engine);
    }

    const existingIdSet = new Set(existingSpecialists.map((s) => s.id));
    const validSkillSet = new Set(skillNames);
    const seenMatched = new Set<string>();
    const matchedRoles: WorkflowRoleMatch[] = [];

    if (Array.isArray(parsed.matchedRoles)) {
      for (const m of parsed.matchedRoles) {
        const spId = String(m?.specialistId || '').trim();
        if (!spId || !existingIdSet.has(spId) || seenMatched.has(spId)) continue;
        seenMatched.add(spId);
        matchedRoles.push({
          specialistId: spId,
          assignedDuty: String(m.assignedDuty || '负责本流程核心环节').trim(),
          matchReason: String(m.matchReason || '与现有角色职责高度匹配').trim(),
          selected: true,
        });
      }
    }

    const proposedNewRoles: ProposedWorkflowRole[] = [];
    if (Array.isArray(parsed.proposedNewRoles)) {
      parsed.proposedNewRoles.slice(0, 5).forEach((raw: any, idx: number) => {
        const cleanName = String(raw?.name || '').trim();
        if (!cleanName) return;
        const base = buildFallbackRoleDraft(cleanName, skillNames);
        const oc = raw.outputContract || {};
        const draft: GeneratedRoleDraft = {
          personaName: String(raw.personaName || cleanName).trim(),
          name: cleanName,
          roleTitle: String(raw.roleTitle || base.roleTitle).trim(),
          tagline: String(raw.tagline || base.tagline).trim(),
          specialtyTags: Array.isArray(raw.specialtyTags)
            ? raw.specialtyTags.map(String).filter(Boolean).slice(0, 5)
            : base.specialtyTags,
          color: base.color,
          boundSkills: Array.isArray(raw.boundSkills)
            ? raw.boundSkills.map(String).filter((s: string) => validSkillSet.has(s)).slice(0, 4)
            : [],
          allowedCapabilities: Array.isArray(raw.allowedCapabilities)
            ? raw.allowedCapabilities.map(String).filter(Boolean)
            : base.allowedCapabilities,
          forbiddenCapabilities: Array.isArray(raw.forbiddenCapabilities)
            ? raw.forbiddenCapabilities.map(String).filter(Boolean)
            : base.forbiddenCapabilities,
          benchmarkPolicy: String(raw.benchmarkPolicy || base.benchmarkPolicy).trim(),
          outputContract: {
            audience:
              oc.audience === 'user' || oc.audience === 'next_specialist' || oc.audience === 'both'
                ? oc.audience
                : 'both',
            userGoal: String(oc.userGoal || base.outputContract.userGoal).trim(),
            nextSpecialistGoal: String(oc.nextSpecialistGoal || base.outputContract.nextSpecialistGoal).trim(),
            requiredSections: Array.isArray(oc.requiredSections)
              ? oc.requiredSections.map(String).filter(Boolean)
              : base.outputContract.requiredSections,
            qualityChecklist: Array.isArray(oc.qualityChecklist)
              ? oc.qualityChecklist.map(String).filter(Boolean)
              : base.outputContract.qualityChecklist,
          },
          resourceHints: base.resourceHints,
          systemPrompt: String(raw.systemPrompt || base.systemPrompt).trim(),
          interviewCases: [
            {
              id: `gen-${Date.now().toString(36)}-${idx + 1}`,
              title: String(raw.interviewCaseTitle || base.interviewCases[0].title).trim(),
              difficulty: 'staff',
              prompt: String(raw.interviewCasePrompt || base.interviewCases[0].prompt).trim(),
              rubric: Array.isArray(raw.interviewRubric)
                ? raw.interviewRubric.map(String).filter(Boolean)
                : base.interviewCases[0].rubric,
            },
          ],
        };

        proposedNewRoles.push({
          tempId: String(raw.tempId || `new-role-${idx + 1}`).trim(),
          reason: String(raw.reason || '现有角色库缺少该专项职能，建议新抽象此角色').trim(),
          draft,
          engine: 'primary',
          hireMode: 'hired',
          selected: true,
        });
      });
    }

    if (matchedRoles.length === 0 && proposedNewRoles.length === 0) {
      return buildFallbackRolePlan(idea, existingSpecialists, skillNames, resolved.engine);
    }

    return {
      taskSummary: String(parsed.taskSummary || `围绕「${idea}」完成角色匹配与缺口分析`).trim(),
      usedEngine: resolved.engine,
      usedFallback: false,
      matchedRoles,
      proposedNewRoles,
    };
  } catch (err) {
    if ((err as { code?: string })?.code === 'ENGINE_UNAVAILABLE') throw err;
    return buildFallbackRolePlan(idea, existingSpecialists, skillNames, resolved.engine);
  }
}

function buildFallbackDagPlan(
  idea: string,
  confirmedRoles: WorkflowConfirmedRoleRef[],
  usedEngine: EngineType,
  defaultRequireApproval: boolean,
): WorkflowDagPlan {
  const nodes: WorkflowDagNodeDraft[] = confirmedRoles.map((role, idx) => ({
    id: `n-${idx + 1}`,
    roleRefId: role.refId,
    isNewRole: role.isNew,
    label: role.personaName || role.name,
    moduleKey: `stage-${idx + 1}`,
    customInstruction: role.assignedDuty || `围绕「${idea}」完成本环节交付并输出下游交接摘要`,
    requireApproval: defaultRequireApproval && (idx === 0 || idx === confirmedRoles.length - 1),
    position: { x: 80 + idx * 290, y: 120 },
  }));

  const edges: WorkflowDagEdgeDraft[] = [];
  for (let i = 0; i < nodes.length - 1; i++) {
    edges.push({
      id: `e-${i + 1}`,
      source: nodes[i].id,
      target: nodes[i + 1].id,
      kind: 'sequence',
      label: '交接',
    });
  }

  return {
    name: `${idea.slice(0, 18)}${idea.length > 18 ? '…' : ''} · 协作流程`,
    description: `基于「${idea}」自动生成的默认多角色任务流。`,
    entryMode: 'requirement_composer',
    usedEngine,
    usedFallback: true,
    nodes: layoutDagNodes(nodes, edges),
    edges,
  };
}

/**
 * Step 2 of Two-Step Workflow Composer:
 * Based on the user-confirmed role roster, Primary Agent generates a default DAG
 * (nodes, sequence/parallel edges, review loop_on_fail edges, approval checkpoints).
 */
export async function planWorkflowDag(
  repo: IGuildRepository,
  engines: EngineRegistry,
  params: {
    idea: string;
    confirmedRoles: WorkflowConfirmedRoleRef[];
    engine?: EngineType;
    defaultRequireApproval?: boolean;
    feedback?: string;
    dryRun?: boolean;
  },
): Promise<WorkflowDagPlan> {
  const idea = (params.idea || '').trim();
  const confirmedRoles = Array.isArray(params.confirmedRoles) ? params.confirmedRoles : [];
  if (idea.length < 3) {
    throw new AppError('VALIDATION_ERROR', '任务描述不能为空', 400);
  }
  if (confirmedRoles.length === 0) {
    throw new AppError('VALIDATION_ERROR', '请至少确认 1 个参与流程的角色', 400);
  }

  const defaultRequireApproval = params.defaultRequireApproval !== false;
  if (params.dryRun) {
    return buildFallbackDagPlan(idea, confirmedRoles, params.engine || 'primary', defaultRequireApproval);
  }

  const resolved = await engines.resolveExecutionEngine(params.engine || 'primary', repo);
  const roleMap = new Map(confirmedRoles.map((r) => [r.refId, r]));

  const prompt = [
    '你是 WorthyHall 的主 Agent（流程总管）。当前是【第 2 步：生成默认任务流程 DAG】。',
    `用户一句话任务目标：${idea}`,
    params.feedback?.trim() ? `用户流程微调意见（必须优先满足）：${params.feedback.trim()}` : '',
    `用户已确认的参与角色清单（每个节点的 roleRefId 必须严格来自以下 refId，不要遗漏也不要编造）：\n${JSON.stringify(confirmedRoles, null, 2)}`,
    '编排要求：',
    '1. 合理安排串行与并行关系（独立且可同时进行的研发/分析节点可并行扇出，汇总/评审节点扇入）；',
    '2. 若包含评审/红队/测试/审计类角色，可酌情添加 1 条 kind="loop_on_fail" 的打回返工边（指向其上游产出节点并写清 condition）；',
    '3. 每个节点写清简洁的 label 和针对本任务的具体 customInstruction；',
    `4. 关键节点（如首版方案/最终验收）${defaultRequireApproval ? '建议开启 requireApproval: true' : '默认 requireApproval: false'}；`,
    '5. 严格输出单个 JSON 对象（不要多余文字）：',
    JSON.stringify({
      name: '简洁明了的流程名称（16字以内）',
      description: '一句话流程说明',
      nodes: [
        {
          id: 'n-1',
          roleRefId: '来自已确认角色清单的 refId',
          label: '节点标题',
          moduleKey: '模块键如 arch / dev / review',
          customInstruction: '该节点在本任务中的具体执行要点与交付要求',
          requireApproval: true,
        },
      ],
      edges: [
        {
          id: 'e-1',
          source: 'n-1',
          target: 'n-2',
          kind: 'sequence',
          label: '交付流转说明',
        },
      ],
    }),
  ]
    .filter(Boolean)
    .join('\n\n');

  try {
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
    if (!parsed || !Array.isArray(parsed.nodes) || parsed.nodes.length === 0) {
      return buildFallbackDagPlan(idea, confirmedRoles, resolved.engine, defaultRequireApproval);
    }

    const validNodes: WorkflowDagNodeDraft[] = [];
    const seenNodeIds = new Set<string>();
    parsed.nodes.forEach((raw: any, idx: number) => {
      const refId = String(raw?.roleRefId || '').trim();
      const role = roleMap.get(refId);
      if (!role) return;
      let nodeId = String(raw?.id || `n-${idx + 1}`).trim().replace(/[^a-zA-Z0-9_-]/g, '') || `n-${idx + 1}`;
      if (seenNodeIds.has(nodeId)) nodeId = `${nodeId}-${idx + 1}`;
      seenNodeIds.add(nodeId);
      validNodes.push({
        id: nodeId,
        roleRefId: role.refId,
        isNewRole: role.isNew,
        label: String(raw?.label || role.personaName || role.name).trim(),
        moduleKey: raw?.moduleKey ? String(raw.moduleKey).trim() : `stage-${idx + 1}`,
        customInstruction: raw?.customInstruction ? String(raw.customInstruction).trim() : role.assignedDuty,
        requireApproval: Boolean(raw?.requireApproval),
        position: { x: 80 + idx * 290, y: 120 },
      });
    });

    if (validNodes.length === 0) {
      return buildFallbackDagPlan(idea, confirmedRoles, resolved.engine, defaultRequireApproval);
    }

    const nodeIdSet = new Set(validNodes.map((n) => n.id));
    const validEdges: WorkflowDagEdgeDraft[] = [];
    const seenEdgeKey = new Set<string>();
    if (Array.isArray(parsed.edges)) {
      parsed.edges.forEach((raw: any, idx: number) => {
        const source = String(raw?.source || '').trim();
        const target = String(raw?.target || '').trim();
        if (!source || !target || source === target) return;
        if (!nodeIdSet.has(source) || !nodeIdSet.has(target)) return;
        const kind = raw?.kind === 'loop_on_fail' ? 'loop_on_fail' : 'sequence';
        const key = `${source}->${target}:${kind}`;
        if (seenEdgeKey.has(key)) return;
        seenEdgeKey.add(key);
        validEdges.push({
          id: String(raw?.id || `e-${idx + 1}`).trim(),
          source,
          target,
          kind,
          label: raw?.label ? String(raw.label).trim() : undefined,
          condition: kind === 'loop_on_fail' && raw?.condition ? String(raw.condition).trim() : undefined,
        });
      });
    }

    // If multi-node DAG has zero sequence edges, wire sequentially as safe default
    if (validNodes.length > 1 && !validEdges.some((e) => e.kind === 'sequence')) {
      for (let i = 0; i < validNodes.length - 1; i++) {
        validEdges.push({
          id: `e-seq-${i + 1}`,
          source: validNodes[i].id,
          target: validNodes[i + 1].id,
          kind: 'sequence',
          label: '交接',
        });
      }
    }

    return {
      name: String(parsed.name || `${idea.slice(0, 18)} · 协作流程`).trim(),
      description: String(parsed.description || `基于「${idea}」生成的协作流程`).trim(),
      entryMode: 'requirement_composer',
      usedEngine: resolved.engine,
      usedFallback: false,
      nodes: layoutDagNodes(validNodes, validEdges),
      edges: validEdges,
    };
  } catch (err) {
    if ((err as { code?: string })?.code === 'ENGINE_UNAVAILABLE') throw err;
    return buildFallbackDagPlan(idea, confirmedRoles, resolved.engine, defaultRequireApproval);
  }
}

/**
 * Step 3 (Commit):
 * Atomically create user-confirmed new roles (supporting both 一键上岗 hired and 待面试上岗 candidate)
 * and persist the confirmed DAG workflow.
 */
export function commitGeneratedWorkflow(
  repo: IGuildRepository,
  vault: ArchiveVault,
  input: WorkflowCommitInput,
): { workflow: DagWorkflow; createdSpecialists: SpecialistProfile[] } {
  const name = (input.name || '').trim();
  if (!name) {
    throw new AppError('VALIDATION_ERROR', '流程名称不能为空', 400);
  }
  if (!Array.isArray(input.nodes) || input.nodes.length === 0) {
    throw new AppError('VALIDATION_ERROR', '流程至少需要包含 1 个节点', 400);
  }

  const tempIdToRealId = new Map<string, string>();
  const createdSpecialists: SpecialistProfile[] = [];

  for (const newRole of input.newRoles || []) {
    const res = recruitNewSpecialist(
      repo,
      {
        personaName: newRole.draft.personaName,
        name: newRole.draft.name,
        roleTitle: newRole.draft.roleTitle,
        tagline: newRole.draft.tagline,
        specialtyTags: newRole.draft.specialtyTags,
        color: newRole.draft.color,
        engine: newRole.engine || 'primary',
        engineConfigured: true,
        boundSkills: newRole.draft.boundSkills,
        benchmarkPolicy: newRole.draft.benchmarkPolicy,
        outputContract: newRole.draft.outputContract,
        resourceHints: newRole.draft.resourceHints,
        allowedCapabilities: newRole.draft.allowedCapabilities,
        forbiddenCapabilities: newRole.draft.forbiddenCapabilities,
        systemPrompt: newRole.draft.systemPrompt,
        interviewCases: newRole.draft.interviewCases,
        hireStatus: newRole.hireMode === 'hired' ? 'hired' : 'candidate',
      },
      vault,
    );
    if (!res.ok || !res.specialist) {
      throw new AppError('VALIDATION_ERROR', res.error || `创建角色「${newRole.draft.name}」失败`, 400);
    }
    tempIdToRealId.set(newRole.tempId, res.specialist.id);
    createdSpecialists.push(res.specialist);
  }

  const dagNodes: DagNodeConfig[] = input.nodes.map((n, idx) => {
    const resolvedSpId = tempIdToRealId.get(n.roleRefId) || n.roleRefId;
    if (!repo.getSpecialist(resolvedSpId)) {
      throw new AppError('VALIDATION_ERROR', `节点「${n.label}」引用的角色「${resolvedSpId}」不存在`, 400);
    }
    return {
      id: n.id || `n-${idx + 1}`,
      specialistId: resolvedSpId,
      label: n.label.trim() || `阶段 ${idx + 1}`,
      moduleKey: n.moduleKey?.trim() || undefined,
      inheritModuleContext: true,
      maxRejectLoops: 2,
      position: n.position || { x: 80 + idx * 290, y: 120 },
      enabled: true,
      requireApproval: Boolean(n.requireApproval),
      customInstruction: n.customInstruction?.trim() || undefined,
      workingDirMode: 'inherit_upstream',
      joinStrategy: 'wait_all',
      joinEvaluationPrompt: true,
    };
  });

  const validNodeIds = new Set(dagNodes.map((n) => n.id));
  const entryMode = input.entryMode === 'direct_role' ? 'direct_role' : 'requirement_composer';
  const dagEdges: DagEdgeConfig[] = (input.edges || [])
    .filter(
      (e) =>
        (validNodeIds.has(e.source) || e.source === '__START__') &&
        validNodeIds.has(e.target) &&
        e.source !== e.target,
    )
    .map((e, idx) => ({
      id: e.id || `e-${idx + 1}`,
      source: e.source,
      target: e.target,
      label: e.label,
      kind: e.kind === 'loop_on_fail' ? 'loop_on_fail' : 'sequence',
      condition: e.condition,
    }));

  // Auto-link __START__ (需求输入) to root node(s) in requirement_composer mode so Start is wired like any role node
  if (entryMode !== 'direct_role' && dagNodes.length > 0 && !dagEdges.some((e) => e.source === '__START__')) {
    const incomingTargets = new Set(
      dagEdges.filter((e) => e.kind !== 'loop_on_fail').map((e) => e.target),
    );
    const roots = dagNodes.filter((n) => !incomingTargets.has(n.id));
    const startTargets = roots.length > 0 ? roots : dagNodes.slice(0, 1);
    for (const root of startTargets) {
      dagEdges.unshift({
        id: `e-start-${root.id}`,
        source: '__START__',
        target: root.id,
        kind: 'sequence',
      });
    }
  }

  const workflow = repo.upsertWorkflow({
    id: `wf-${Date.now().toString(36)}`,
    name,
    description: (input.description || '').trim(),
    // Allow immediate execution even if some newly created roles are in 'candidate' (待面试上岗)
    requireHiredOnly: false,
    entryMode,
    nodes: dagNodes,
    edges: dagEdges,
    updatedAt: new Date().toISOString(),
  });

  return { workflow, createdSpecialists };
}
