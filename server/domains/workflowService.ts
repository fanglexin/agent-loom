import fs from 'node:fs';
import path from 'node:path';
import type {
  DagNodeConfig,
  DagWorkflow,
  NodeRunRecord,
  PeerRejectLogEntry,
  PeerRejectPayload,
  PromptMode,
  ResourceRequestPayload,
  SpecialistArtifactRecord,
  VerificationConfig,
  WorkflowRunRecord,
} from '../../shared/types.js';
import { parseSpecialistOutput } from '../engines/protocolParser.js';
import type { EngineRegistry } from '../engines/registry.js';
import { StreamingThinkSplitter } from '../engines/streamTagSplitter.js';
import type { ArchiveVault } from '../storage/archiveVault.js';
import { AppError, type IGuildRepository } from '../storage/repository.js';
import {
  buildAutoFixDirective,
  evaluateHarnessSignalForLearning,
  executeVerificationRound,
  normalizeVerificationConfig,
  resolveEffectiveVerification,
} from './harnessService.js';
import {
  enqueueCorrection,
  formatLessonsForPrompt,
  retrieveContextualLessons,
  scanRepoWithHardGates,
} from './learningService.js';
import { composeSpecialistPrompt } from './promptBuilder.js';

export type RunEventListener = (event: string, payload: unknown) => void;

export interface CheckpointDecision {
  action: 'approve' | 'revise' | 'abort' | 'provide_resources';
  /** Target nodeId when multiple parallel nodes may be waiting */
  nodeId?: string;
  /** Optional upstream target nodeId when human chooses to reject back to an earlier node (e.g. C -> A or C -> B) */
  rejectTargetNodeId?: string;
  feedback?: string;
  /** Optional human-refined final content & handoff when approving */
  finalContent?: string;
  finalHandoff?: string;
  humanEditNote?: string;
  /** Supplied external resources when resolving awaiting_input */
  resourceResponse?: Record<string, unknown>;
  useDefaultAssumptions?: boolean;
}

const pendingCheckpoints = new Map<string, (decision: CheckpointDecision) => void>();
const activeRunAbortControllers = new Map<string, AbortController>();

function checkpointKey(runId: string, nodeId: string): string {
  return `${runId}:${nodeId}`;
}

export function resolveRunCheckpoint(
  runId: string,
  decision: CheckpointDecision,
): { ok: boolean; error?: string } {
  let key: string | undefined;
  if (decision.nodeId) {
    const exact = checkpointKey(runId, decision.nodeId);
    if (pendingCheckpoints.has(exact)) key = exact;
  }
  if (!key) {
    const prefix = `${runId}:`;
    for (const k of pendingCheckpoints.keys()) {
      if (k.startsWith(prefix)) {
        key = k;
        break;
      }
    }
  }
  if (!key) {
    return { ok: false, error: `运行 ${runId} 当前没有等待人工把关或补充资源的节点` };
  }
  const resolver = pendingCheckpoints.get(key)!;
  pendingCheckpoints.delete(key);
  resolver(decision);
  return { ok: true };
}

export function abortActiveRun(runId: string): boolean {
  let handled = false;
  const prefix = `${runId}:`;
  for (const [k, pending] of [...pendingCheckpoints.entries()]) {
    if (k.startsWith(prefix)) {
      pendingCheckpoints.delete(k);
      pending({ action: 'abort', feedback: '由用户手动终止运行' });
      handled = true;
    }
  }
  const ac = activeRunAbortControllers.get(runId);
  if (ac) {
    ac.abort();
    handled = true;
  }
  return handled;
}

export function resolveNodeModuleKey(workflowId: string, node: DagNodeConfig): string {
  return node.moduleKey?.trim() || `${workflowId}:${node.id}`;
}

export function computeTopologicalWaves(
  workflow: DagWorkflow,
  mode: 'full' | 'single_node' | 'from_node',
  entryNodeId?: string,
): DagNodeConfig[][] {
  const enabledNodes = workflow.nodes.filter((n) => n.enabled);
  const byId = new Map(enabledNodes.map((n) => [n.id, n]));

  let activeIds: Set<string>;
  if (mode === 'single_node' && entryNodeId) {
    activeIds = byId.has(entryNodeId) ? new Set([entryNodeId]) : new Set();
  } else if (mode === 'from_node' && entryNodeId && byId.has(entryNodeId)) {
    activeIds = new Set<string>([entryNodeId]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const e of workflow.edges) {
        if (e.kind === 'loop_on_fail') continue;
        if (activeIds.has(e.source) && byId.has(e.target) && !activeIds.has(e.target)) {
          activeIds.add(e.target);
          grew = true;
        }
      }
    }
  } else {
    // If explicit __START__ edges exist (and not in direct_role mode), only execute nodes reachable from __START__
    const explicitStartTargets =
      workflow.entryMode !== 'direct_role'
        ? workflow.edges
            .filter((e) => e.kind !== 'loop_on_fail' && e.source === '__START__' && byId.has(e.target))
            .map((e) => e.target)
        : [];
    if (explicitStartTargets.length > 0) {
      activeIds = new Set<string>(explicitStartTargets);
      let grew = true;
      while (grew) {
        grew = false;
        for (const e of workflow.edges) {
          if (e.kind === 'loop_on_fail') continue;
          if (activeIds.has(e.source) && byId.has(e.target) && !activeIds.has(e.target)) {
            activeIds.add(e.target);
            grew = true;
          }
        }
      }
    } else {
      activeIds = new Set(byId.keys());
    }
  }

  const inDegree = new Map<string, number>();
  const adj = new Map<string, string[]>();
  for (const id of activeIds) {
    inDegree.set(id, 0);
    adj.set(id, []);
  }
  for (const e of workflow.edges) {
    if (e.kind === 'loop_on_fail') continue;
    if (activeIds.has(e.source) && activeIds.has(e.target)) {
      adj.get(e.source)!.push(e.target);
      inDegree.set(e.target, (inDegree.get(e.target) || 0) + 1);
    }
  }

  const waves: DagNodeConfig[][] = [];
  const remaining = new Set(activeIds);

  while (remaining.size > 0) {
    const ready = [...remaining].filter((id) => (inDegree.get(id) || 0) === 0);
    if (ready.length === 0) {
      const first = [...remaining][0];
      waves.push([byId.get(first)!]);
      remaining.delete(first);
      continue;
    }
    waves.push(ready.map((id) => byId.get(id)!));
    for (const id of ready) {
      remaining.delete(id);
      for (const nxt of adj.get(id) || []) {
        inDegree.set(nxt, Math.max(0, (inDegree.get(nxt) || 0) - 1));
      }
    }
  }
  return waves;
}

export function getAllAncestorNodes(workflow: DagWorkflow, nodeId: string): DagNodeConfig[] {
  const enabledById = new Map(workflow.nodes.filter((n) => n.enabled).map((n) => [n.id, n]));
  const visited = new Set<string>([nodeId]);
  const queue: string[] = [nodeId];
  const ancestors: DagNodeConfig[] = [];

  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const e of workflow.edges) {
      if (e.kind === 'loop_on_fail') continue;
      if (e.target === cur && enabledById.has(e.source) && !visited.has(e.source)) {
        visited.add(e.source);
        ancestors.push(enabledById.get(e.source)!);
        queue.push(e.source);
      }
    }
  }
  return ancestors;
}

/**
 * Computes topological waves for all enabled nodes lying on any sequence path
 * from targetNodeId to reviewerNodeId (inclusive).
 * Example: A -> B -> C, when C rejects A, returns [[A], [B], [C]] so B is re-run with A's new output!
 */
export function computeRollbackSubgraphWaves(
  workflow: DagWorkflow,
  targetNodeId: string,
  reviewerNodeId: string,
): DagNodeConfig[][] {
  const enabledById = new Map(workflow.nodes.filter((n) => n.enabled).map((n) => [n.id, n]));
  if (!enabledById.has(targetNodeId) || !enabledById.has(reviewerNodeId)) return [];

  // Forward reachable from targetNodeId
  const forward = new Set<string>([targetNodeId]);
  const fq: string[] = [targetNodeId];
  while (fq.length > 0) {
    const cur = fq.shift()!;
    for (const e of workflow.edges) {
      if (e.kind === 'loop_on_fail') continue;
      if (e.source === cur && enabledById.has(e.target) && !forward.has(e.target)) {
        forward.add(e.target);
        fq.push(e.target);
      }
    }
  }

  // Backward reachable from reviewerNodeId
  const backward = new Set<string>([reviewerNodeId]);
  const bq: string[] = [reviewerNodeId];
  while (bq.length > 0) {
    const cur = bq.shift()!;
    for (const e of workflow.edges) {
      if (e.kind === 'loop_on_fail') continue;
      if (e.target === cur && enabledById.has(e.source) && !backward.has(e.source)) {
        backward.add(e.source);
        bq.push(e.source);
      }
    }
  }

  const subIds = new Set<string>();
  for (const id of forward) {
    if (backward.has(id)) subIds.add(id);
  }
  // Always ensure target and reviewer are included even if connected only by a loop_on_fail edge
  subIds.add(targetNodeId);
  subIds.add(reviewerNodeId);

  const inDegree = new Map<string, number>();
  const adj = new Map<string, string[]>();
  for (const id of subIds) {
    inDegree.set(id, 0);
    adj.set(id, []);
  }
  for (const e of workflow.edges) {
    if (e.kind === 'loop_on_fail') continue;
    if (subIds.has(e.source) && subIds.has(e.target)) {
      adj.get(e.source)!.push(e.target);
      inDegree.set(e.target, (inDegree.get(e.target) || 0) + 1);
    }
  }

  const waves: DagNodeConfig[][] = [];
  const remaining = new Set(subIds);
  while (remaining.size > 0) {
    const ready = [...remaining].filter((id) => (inDegree.get(id) || 0) === 0);
    if (ready.length === 0) {
      const first = [...remaining][0];
      waves.push([enabledById.get(first)!]);
      remaining.delete(first);
      continue;
    }
    waves.push(ready.map((id) => enabledById.get(id)!));
    for (const id of ready) {
      remaining.delete(id);
      for (const nxt of adj.get(id) || []) {
        inDegree.set(nxt, Math.max(0, (inDegree.get(nxt) || 0) - 1));
      }
    }
  }
  return waves;
}

function resolvePeerRejectTarget(
  workflow: DagWorkflow,
  reviewerNodeId: string,
  reject: PeerRejectPayload,
): DagNodeConfig | undefined {
  const enabledById = new Map(workflow.nodes.filter((n) => n.enabled).map((n) => [n.id, n]));
  if (reject.targetNodeId && enabledById.has(reject.targetNodeId) && reject.targetNodeId !== reviewerNodeId) {
    return enabledById.get(reject.targetNodeId);
  }
  const explicitLoop = workflow.edges.find(
    (e) => e.kind === 'loop_on_fail' && e.source === reviewerNodeId && enabledById.has(e.target),
  );
  if (explicitLoop) return enabledById.get(explicitLoop.target);

  const directUpstream = workflow.edges.find(
    (e) => e.kind !== 'loop_on_fail' && e.target === reviewerNodeId && enabledById.has(e.source),
  );
  if (directUpstream) return enabledById.get(directUpstream.source);
  return undefined;
}

function persistWorkflowArtifact(
  repo: IGuildRepository,
  vault: ArchiveVault,
  runRecord: WorkflowRunRecord,
  node: DagNodeConfig,
  rec: NodeRunRecord,
  finalContent: string,
  handoffSummary: string,
  rawContent: string,
): SpecialistArtifactRecord | undefined {
  // Never pollute permanent deliverable archive with dry_run simulations!
  if (runRecord.executionMode === 'dry_run') return undefined;
  const sp = repo.getSpecialist(node.specialistId);
  if (!sp) return undefined;

  const now = new Date().toISOString();
  const artifactId = rec.artifactId || `ART-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
  const existing = rec.artifactId ? repo.getArtifact(rec.artifactId) : undefined;
  const moduleKey = rec.moduleKey || resolveNodeModuleKey(runRecord.workflowId, node);

  const base = {
    id: artifactId,
    specialistId: sp.id,
    specialistVersion: sp.version,
    engine: sp.engine,
    moduleKey,
    source: 'workflow_node' as const,
    sourceRefId: `${runRecord.id}/${node.id}`,
    workflowId: runRecord.workflowId,
    projectRepo: runRecord.targetRepo,
    title: `${runRecord.workflowName} · ${node.label}`,
    requirementExcerpt: runRecord.requirement.slice(0, 400),
    rawContent: existing?.rawContent || rawContent,
    finalContent,
    handoffSummary,
    humanEdited: Boolean(rec.humanEdited),
    humanEditNote: rec.humanEditNote || '',
    peerRejectCount: (rec.peerRejectHistory || []).length,
    tags: [runRecord.workflowId, sp.id, moduleKey],
    lessonExtractedIds: existing?.lessonExtractedIds || [],
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };

  const { filePath, sha256 } = vault.exportDeliverableArtifact(sp, base);
  const saved = repo.upsertArtifact({ ...base, filePath, sha256 });
  rec.artifactId = saved.id;
  return saved;
}

/**
 * Human artifact refinement & handoff save (works both while paused AND after node finishes!).
 * Preserves AI original in `<node-id>.raw.md` and saves human-refined final in `<node-id>.md`.
 */
export function saveHumanRefinedNodeArtifact(
  repo: IGuildRepository,
  vault: ArchiveVault,
  params: {
    runId: string;
    nodeId: string;
    finalContent: string;
    finalHandoff?: string;
    humanEditNote?: string;
    emit?: RunEventListener;
  },
): { run: WorkflowRunRecord; node: NodeRunRecord; artifact?: SpecialistArtifactRecord } {
  const run = repo.getRun(params.runId);
  if (!run) throw new AppError('NOT_FOUND', `未找到运行记录 ${params.runId}`, 404);
  const rec = run.nodes[params.nodeId];
  if (!rec) throw new AppError('NOT_FOUND', `未找到节点记录 ${params.nodeId}`, 404);

  const wf = repo.getWorkflow(run.workflowId);
  const nodeCfg = wf?.nodes.find((n) => n.id === params.nodeId);

  const artPath = rec.artifactPath || path.join(run.artifactsDir, `${params.nodeId}.md`);
  const rawPath = path.join(run.artifactsDir, `${params.nodeId}.raw.md`);
  fs.mkdirSync(run.artifactsDir, { recursive: true });

  // Preserve original AI artifact once before overwriting with human-edited final
  if (!fs.existsSync(rawPath)) {
    const orig = rec.rawOutput || (fs.existsSync(artPath) ? fs.readFileSync(artPath, 'utf-8') : '');
    fs.writeFileSync(rawPath, orig, 'utf-8');
    rec.rawOutput = orig;
  }

  fs.writeFileSync(artPath, params.finalContent, 'utf-8');
  rec.artifactPath = artPath;
  rec.outputPreview = params.finalContent.slice(0, 1400);
  if (params.finalHandoff !== undefined) rec.finalHandoff = params.finalHandoff;
  rec.humanEdited = true;
  rec.humanEditNote = params.humanEditNote?.trim() || '人工调优定稿';

  let artifact: SpecialistArtifactRecord | undefined;
  if (nodeCfg) {
    artifact = persistWorkflowArtifact(
      repo,
      vault,
      run,
      nodeCfg,
      rec,
      params.finalContent,
      rec.finalHandoff || '',
      rec.rawOutput || params.finalContent,
    );
  }
  repo.saveRun(run);
  vault.writeRunManifest(run);

  if (params.humanEditNote && params.humanEditNote.trim().length >= 4) {
    const cor = enqueueCorrection(repo, {
      specialistId: rec.specialistId,
      moduleKey: rec.moduleKey,
      source: 'dag_human_edit',
      sourceRefId: `${run.id}/${rec.nodeId}`,
      rawFeedback: params.humanEditNote.trim(),
      contextExcerpt: params.finalContent.slice(0, 220),
    });
    params.emit?.('correction:created', cor);
  }
  params.emit?.('node:update', { runId: run.id, node: rec });
  return { run, node: rec, artifact };
}

/**
 * AI-assisted quick distillation of a node's artifact & handoff based on human note (no full node re-run).
 */
export async function refineNodeSummaryWithAi(
  repo: IGuildRepository,
  engines: EngineRegistry,
  params: { runId: string; nodeId: string; note: string; dryRun?: boolean },
): Promise<{ finalContent: string; finalHandoff: string }> {
  const run = repo.getRun(params.runId);
  if (!run) throw new AppError('NOT_FOUND', `未找到运行记录 ${params.runId}`, 404);
  const rec = run.nodes[params.nodeId];
  if (!rec) throw new AppError('NOT_FOUND', `未找到节点 ${params.nodeId}`, 404);

  const currentContent =
    rec.artifactPath && fs.existsSync(rec.artifactPath)
      ? fs.readFileSync(rec.artifactPath, 'utf-8')
      : rec.outputPreview;
  const note = params.note.trim();

  if (params.dryRun || !note) {
    return {
      finalContent: `${currentContent}\n\n---\n### 人工调优补充定稿\n${note || '已确认定稿'}`,
      finalHandoff: rec.finalHandoff
        ? `${rec.finalHandoff}\n- 人工调优定稿重点：${note}`
        : `- 节点「${rec.label}」人工调优重点：${note}\n- 完整产物路径：${rec.artifactPath || ''}`,
    };
  }

  const prompt = [
    '请根据用户的调优批注，将以下专家初版产物精炼整理为「最终定稿正文」和「给下一位专家的精炼交接包」。',
    `用户调优批注：${note}`,
    `原产物全文：\n${currentContent.slice(0, 12000)}`,
    '请用 <answer>...</answer> 输出调优后的完整 Markdown 定稿，并在末尾用 <handoff>...</handoff> 输出给下一位专家的交接摘要。',
  ].join('\n\n');

  const resolved = await engines.resolveExecutionEngine('primary', repo);
  const res = await engines.execute(
    {
      engine: resolved.engine,
      model: resolved.config.defaultModel || 'default',
      effort: 'low',
      sandbox: 'read-only',
      prompt,
      cwd: repo.paths.projectRoot,
    },
    {},
    resolved.config,
  );
  const parsed = parseSpecialistOutput(res.stdout || currentContent, res.thinking);
  return {
    finalContent: parsed.answer || currentContent,
    finalHandoff: parsed.handoff || rec.finalHandoff || `基于人工批注定稿：${note}`,
  };
}

export interface StartRunInput {
  workflowId: string;
  requirement: string;
  targetRepo: string;
  mode: 'full' | 'single_node' | 'from_node';
  entryNodeId?: string;
  executionMode: 'live' | 'dry_run';
  bypassApprovals?: boolean;
  /** Optional: seed upstream handoffs from a prior run (e.g. continuing after human artifact refinement) */
  seedFromRunId?: string;
  /** v3.3: Prompt mode override ('native' | 'structured') */
  promptMode?: PromptMode;
  /** v3.3: Verification harness config override */
  verification?: VerificationConfig;
  /** v3.3: Queue priority & batch grouping */
  priority?: number;
  parentBatchId?: string;
  /** v3.3: Reuse a pre-created queued runId when dispatched from TaskQueueService */
  existingRunId?: string;
}

export interface PreparedRun {
  ok: boolean;
  run?: WorkflowRunRecord;
  completion?: Promise<WorkflowRunRecord>;
  error?: string;
}

export function startDagWorkflow(
  repo: IGuildRepository,
  engines: EngineRegistry,
  vault: ArchiveVault,
  input: StartRunInput,
  emit: RunEventListener,
): PreparedRun {
  const workflow = repo.getWorkflow(input.workflowId);
  if (!workflow) return { ok: false, error: `未找到编排图 ${input.workflowId}` };

  const waves = computeTopologicalWaves(workflow, input.mode, input.entryNodeId);
  const selectedNodes = waves.flat();
  if (selectedNodes.length === 0) {
    return { ok: false, error: '没有可执行的已启用节点' };
  }

  // Block running a live node whose specialist hasn't configured an engine yet
  if (input.executionMode === 'live') {
    const unconfigured = selectedNodes
      .map((n) => repo.getSpecialist(n.specialistId))
      .filter((s) => s && s.engineConfigured === false);
    if (unconfigured.length > 0) {
      const names = [...new Set(unconfigured.map((s) => s!.personaName || s!.name))].join('、');
      return {
        ok: false,
        error: `以下新创建的角色尚未配置挂载引擎，请先前往「专家角色库」绑定引擎后再运行：${names}`,
      };
    }
  }

  if (workflow.requireHiredOnly) {
    const unhired = selectedNodes
      .map((n) => repo.getSpecialist(n.specialistId))
      .filter((s) => s && s.hireStatus !== 'hired');
    if (unhired.length > 0) {
      const names = [...new Set(unhired.map((s) => `${s!.personaName || s!.name}(${s!.hireStatus})`))].join('、');
      return {
        ok: false,
        error: `编排图已开启「仅允许已面试上任专家执行」门禁，以下专家尚未通过面试上任：${names}`,
      };
    }
  }

  const effectiveRequirement =
    input.requirement.trim() ||
    (workflow.entryMode === 'direct_role'
      ? workflow.description?.trim() || '按当前角色职责与工作目录直接执行任务'
      : '执行当前编排验证');
  const normalizedInput: StartRunInput = {
    ...input,
    requirement: effectiveRequirement,
  };

  const runId = normalizedInput.existingRunId || `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
  const artifactsDir = vault.getRunDir(normalizedInput.targetRepo, runId);
  fs.writeFileSync(
    path.join(artifactsDir, '00-requirement.md'),
    `# 原始需求\n\n${normalizedInput.requirement}\n`,
    'utf-8',
  );

  const nodeRecords: Record<string, NodeRunRecord> = {};
  for (const n of workflow.nodes) {
    const sp = repo.getSpecialist(n.specialistId);
    const inScope = selectedNodes.some((sn) => sn.id === n.id);
    nodeRecords[n.id] = {
      nodeId: n.id,
      specialistId: n.specialistId,
      moduleKey: resolveNodeModuleKey(workflow.id, n),
      label: n.label,
      engine: sp?.engine || 'primary',
      requireApproval: Boolean(n.requireApproval),
      revisionCount: 0,
      peerRejectHistory: [],
      verificationRounds: [],
      status: inScope ? 'pending' : 'skipped',
      injectedLessonIds: [],
      outputPreview: '',
    };
  }

  const normalizedVerification = normalizeVerificationConfig(normalizedInput.verification);
  const runRecord: WorkflowRunRecord = {
    id: runId,
    workflowId: workflow.id,
    workflowName: workflow.name,
    requirement: normalizedInput.requirement,
    targetRepo: normalizedInput.targetRepo,
    mode: normalizedInput.mode,
    entryNodeId: normalizedInput.entryNodeId,
    executionMode: normalizedInput.executionMode,
    status: 'running',
    startedAt: new Date().toISOString(),
    artifactsDir,
    nodes: nodeRecords,
    lessonsLearned: 0,
    priority: normalizedInput.priority || 0,
    promptMode: normalizedInput.promptMode || workflow.promptMode,
    verification: normalizedVerification,
    parentBatchId: normalizedInput.parentBatchId,
    queueReason: undefined,
  };
  repo.saveRun(runRecord);
  emit('run:start', runRecord);

  const ac = new AbortController();
  activeRunAbortControllers.set(runId, ac);

  const completion = runWorkflowGraphAsync(
    repo,
    engines,
    vault,
    workflow,
    runRecord,
    waves,
    normalizedInput,
    ac.signal,
    emit,
  ).finally(() => {
    activeRunAbortControllers.delete(runId);
  });
  return { ok: true, run: runRecord, completion };
}

interface NodeExecOutcome {
  status: 'passed' | 'degraded' | 'failed' | 'aborted' | 'awaiting_input' | 'peer_rejected';
  outputText: string;
  handoffText: string;
  resourceRequest: ResourceRequestPayload | null;
  peerReject: PeerRejectPayload | null;
}

function resolveNodeWorkingDir(
  workflow: DagWorkflow,
  node: DagNodeConfig,
  spDefaultWorkingDir: string | undefined,
  runTargetRepo: string,
  resolvedWorkingDirs: Map<string, string>,
): { dir: string; source: 'custom' | 'upstream' | 'run' | 'specialist' | 'default' } {
  if (node.workingDirMode === 'custom' && node.workingDir?.trim()) {
    return { dir: node.workingDir.trim(), source: 'custom' };
  }
  // Default: inherit from direct upstream node -> run targetRepo -> specialist defaultWorkingDir
  const directUpstreamIds = workflow.edges
    .filter((e) => e.kind !== 'loop_on_fail' && e.target === node.id)
    .map((e) => e.source);
  for (const uid of directUpstreamIds) {
    const upDir = resolvedWorkingDirs.get(uid)?.trim();
    if (upDir) return { dir: upDir, source: 'upstream' };
  }
  if (runTargetRepo.trim()) {
    return { dir: runTargetRepo.trim(), source: 'run' };
  }
  if (spDefaultWorkingDir?.trim()) {
    return { dir: spDefaultWorkingDir.trim(), source: 'specialist' };
  }
  return { dir: '', source: 'default' };
}

async function runSingleNodeExecution(
  repo: IGuildRepository,
  engines: EngineRegistry,
  vault: ArchiveVault,
  workflow: DagWorkflow,
  runRecord: WorkflowRunRecord,
  node: DagNodeConfig,
  input: StartRunInput,
  upstreamHandoffs: Map<string, { label: string; handoff: string; artifactPath?: string }>,
  resolvedWorkingDirs: Map<string, string>,
  extraDirective: string,
  signal: AbortSignal,
  emit: RunEventListener,
): Promise<NodeExecOutcome> {
  const sp = repo.getSpecialist(node.specialistId);
  const rec = runRecord.nodes[node.id];
  if (!sp) {
    rec.status = 'failed';
    rec.error = `专家角色 ${node.specialistId} 不存在或已被删除`;
    return { status: 'failed', outputText: '', handoffText: '', resourceRequest: null, peerReject: null };
  }

  const moduleKey = resolveNodeModuleKey(workflow.id, node);
  rec.moduleKey = moduleKey;
  const inheritModule = node.inheritModuleContext !== false;
  const lessons = retrieveContextualLessons(repo, sp.id, inheritModule ? moduleKey : undefined, 8);
  const moduleRefArtifacts = inheritModule
    ? repo.listArtifacts({ moduleKey, limit: 3 })
    : [];

  const wdResolved = resolveNodeWorkingDir(
    workflow,
    node,
    sp.defaultWorkingDir,
    input.targetRepo,
    resolvedWorkingDirs,
  );
  const effectiveWorkingDir = wdResolved.dir;
  rec.resolvedWorkingDir = effectiveWorkingDir || undefined;
  if (effectiveWorkingDir) {
    resolvedWorkingDirs.set(node.id, effectiveWorkingDir);
  }

  rec.injectedLessonIds = lessons.map((l) => l.id);
  rec.status = 'running';
  rec.pendingResourceRequest = null;
  rec.startedAt = new Date().toISOString();
  rec.error = undefined;
  repo.saveRun(runRecord);
  emit('node:update', { runId: runRecord.id, node: rec });

  const artifactPath = path.join(runRecord.artifactsDir, `${node.id}.md`);
  const started = Date.now();

  const directUpstreamNodes = workflow.edges
    .filter((e) => e.kind !== 'loop_on_fail' && e.target === node.id)
    .map((e) => workflow.nodes.find((n) => n.id === e.source && n.enabled))
    .filter((n): n is DagNodeConfig => Boolean(n));

  // Strict edge-based context isolation: only pass handoffs from direct incoming sequence edges!
  const directUpstreamEntries = directUpstreamNodes
    .map((u) => {
      const h = upstreamHandoffs.get(u.id);
      return h ? ([u.id, h] as const) : null;
    })
    .filter((x): x is readonly [string, { label: string; handoff: string; artifactPath?: string }] => Boolean(x));

  // All reachable ancestors + explicit loop_on_fail targets for <peer_reject> targeting (e.g. C can reject A or B)
  const ancestorNodes = getAllAncestorNodes(workflow, node.id);
  const loopEdgeByTarget = new Map(
    workflow.edges
      .filter((e) => e.kind === 'loop_on_fail' && e.source === node.id)
      .map((e) => [e.target, e]),
  );
  const rejectTargetMap = new Map<string, { nodeId: string; label: string; rejectHint?: string }>();
  for (const a of ancestorNodes) {
    const loopEdge = loopEdgeByTarget.get(a.id);
    rejectTargetMap.set(a.id, {
      nodeId: a.id,
      label: a.label,
      rejectHint: loopEdge?.condition?.trim() || (loopEdge?.label && loopEdge.label !== '↩ 打回返工' ? loopEdge.label : undefined),
    });
  }
  for (const [tid, loopEdge] of loopEdgeByTarget.entries()) {
    if (!rejectTargetMap.has(tid)) {
      const targetCfg = workflow.nodes.find((n) => n.id === tid && n.enabled);
      if (targetCfg) {
        rejectTargetMap.set(tid, {
          nodeId: targetCfg.id,
          label: targetCfg.label,
          rejectHint: loopEdge.condition?.trim() || loopEdge.label || undefined,
        });
      }
    }
  }
  const rejectCandidates = [...rejectTargetMap.values()];

  try {
    let rawStdout = '';
    let nativeThinking = '';
    let exitCode = 0;
    let durationMs = 0;
    let stderr = '';
    let aborted = false;

    if (input.executionMode === 'dry_run') {
      await new Promise((r) => setTimeout(r, 90));
      if (signal.aborted) {
        return { status: 'aborted', outputText: '', handoffText: '', resourceRequest: null, peerReject: null };
      }

      // Allow deterministic unit testing of <resource_request> or <peer_reject> via customInstruction markers
      const explicitTargetMatch = node.customInstruction?.match(/__SIMULATE_PEER_REJECT_TARGET:([^\s_]+?)__/);
      if (
        node.customInstruction?.includes('__SIMULATE_RESOURCE_REQUEST__') &&
        !extraDirective.includes('已补充外部资源') &&
        (rec.peerRejectHistory || []).length === 0
      ) {
        rawStdout = `<resource_request>{"reason":"演练模拟需要外部环境地址","canProceedWithAssumptions":true,"defaultAssumption":"使用本地默认 Mock","items":[{"key":"env_url","label":"测试环境地址","type":"url","required":true}]}</resource_request>`;
      } else if (
        (node.customInstruction?.includes('__SIMULATE_PEER_REJECT__') || explicitTargetMatch) &&
        (rec.revisionCount || 0) < (node.customInstruction?.includes('__ALWAYS_REJECT__') ? 99 : 1)
      ) {
        rec.revisionCount = (rec.revisionCount || 0) + 1;
        const targetField = explicitTargetMatch ? `"targetNodeId":"${explicitTargetMatch[1]}",` : '';
        rawStdout = `<answer>审查发现阻断问题，打回上游返工。</answer><peer_reject>{${targetField}"reason":"缺少幂等键与并发回滚设计","requiredFixes":["补充幂等键约束","补充回滚补偿流程"]}</peer_reject>`;
      } else {
        const upstreamIdsSummary = directUpstreamEntries.map(([uid]) => uid).join(', ') || '无';
        rawStdout = [
          `<answer># ${node.label}（${sp.personaName || sp.name} v${sp.version} · ${sp.engine}）`,
          '- **执行模式**：模拟校验（不写入正式产物库）',
          `- **当前版本**：第 ${(rec.revisionCount || 0) + 1} 版`,
          `- **接收上游**：\`${upstreamIdsSummary}\``,
          extraDirective ? `- **已吸收指令/打回意见**：${extraDirective}` : '',
          `- **责任模块**：\`${moduleKey}\`（已继承 ${lessons.length} 条生效经验，${moduleRefArtifacts.length} 份同模块历史产物）`,
          `- **工作区**：\`${effectiveWorkingDir || '未指定'}\`（来源：${wdResolved.source}）`,
          `</answer>`,
          `<handoff>- 节点「${node.label}」已完成交付（第 ${(rec.revisionCount || 0) + 1} 版）\n- 模块 \`${moduleKey}\` 核心约束已冻结</handoff>`,
        ]
          .filter(Boolean)
          .join('\n');
      }
      durationMs = Date.now() - started;
    } else {
      const upstreamCtx = directUpstreamEntries
        .map(
          ([uid, u]) =>
            `### 上游节点 [${uid}] ${u.label}\n${u.artifactPath ? `- 完整产物路径：\`${u.artifactPath}\`\n` : ''}${u.handoff}`,
        )
        .join('\n\n');

      const isFanInJoin = directUpstreamEntries.length >= 2 && node.joinEvaluationPrompt !== false;
      const fanInDirective = isFanInJoin
        ? `【多路并行汇聚评估模式】：以下 ${directUpstreamEntries.length} 份交接包来自不同角色/分支针对同一任务的**独立并行交付**。请你逐一客观评估对比各方案的优缺点、覆盖度与风险，取长补短，最终输出综合最优方案与明确结论（如发现某分支存在阻断性缺陷，可通过 <peer_reject> 精准打回对应节点）。`
        : '';

      const workspaceLine = effectiveWorkingDir
        ? `当前节点工作目录：${effectiveWorkingDir}${input.targetRepo && input.targetRepo !== effectiveWorkingDir ? `（全局项目参考目录：${input.targetRepo}）` : ''}`
        : '工作区：未指定（通用任务，无特定代码仓限制）';

      const effectivePromptMode: PromptMode =
        node.promptMode || runRecord.promptMode || workflow.promptMode || sp.promptMode || 'structured';
      const effectiveVerification = resolveEffectiveVerification(repo, runRecord, workflow, node, effectiveWorkingDir);

      const taskPrompt = [
        `原始需求：${input.requirement}`,
        workspaceLine,
        effectivePromptMode === 'structured' ? `当前负责模块标识：${moduleKey}` : '',
        node.customInstruction ? `节点补充要求：${node.customInstruction}` : '',
        fanInDirective,
        extraDirective ? `【高优指令 — 必须逐条响应】：\n${extraDirective}` : '',
        upstreamCtx ? `上游专家交接包（严格按连线关系注入）：\n${upstreamCtx}` : '',
        effectivePromptMode === 'structured'
          ? '请按你的双受众目标结果契约直接交付高质量最终成果，并在末尾附上 <handoff> 下游交接摘要。'
          : '请直接完成任务并给出清晰的结果与变更摘要。',
      ]
        .filter(Boolean)
        .join('\n\n');

      const fullPrompt = composeSpecialistPrompt(sp, taskPrompt, {
        injectedLessonsMarkdown: formatLessonsForPrompt(lessons, sp.id),
        moduleReferenceArtifacts: moduleRefArtifacts,
        allowPeerReject: rejectCandidates.length > 0,
        upstreamNodes: rejectCandidates,
        includeExecutionProtocol: effectivePromptMode === 'structured',
        promptMode: effectivePromptMode,
        verificationCommands: effectiveVerification?.commands,
      });

      const resolved = await engines.resolveExecutionEngine(sp.engine, repo);
      const deviceConfig = resolved.config;
      runRecord.nodes[node.id].engine = resolved.engine;
      const thinkSplitter = new StreamingThinkSplitter();
      const res = await engines.execute(
        {
          engine: resolved.engine,
          model: sp.model,
          effort: sp.effort,
          sandbox: sp.sandbox,
          prompt: fullPrompt,
          cwd: effectiveWorkingDir && fs.existsSync(effectiveWorkingDir) ? effectiveWorkingDir : process.cwd(),
          timeoutMs: node.timeoutSec && node.timeoutSec > 0 ? node.timeoutSec * 1000 : undefined,
          signal,
        },
        {
          onTrace: (event) => emit('node:trace', { runId: runRecord.id, nodeId: node.id, event }),
          onThinkingDelta: (delta) =>
            emit('node:stream', { runId: runRecord.id, nodeId: node.id, channel: 'thinking', delta }),
          onResponseDelta: (delta) =>
            thinkSplitter.push(
              delta,
              (t) => emit('node:stream', { runId: runRecord.id, nodeId: node.id, channel: 'thinking', delta: t }),
              (r) => emit('node:stream', { runId: runRecord.id, nodeId: node.id, channel: 'response', delta: r }),
            ),
        },
        deviceConfig,
      );
      thinkSplitter.flush(
        (t) => emit('node:stream', { runId: runRecord.id, nodeId: node.id, channel: 'thinking', delta: t }),
        (r) => emit('node:stream', { runId: runRecord.id, nodeId: node.id, channel: 'response', delta: r }),
      );

      aborted = Boolean(res.aborted);
      exitCode = res.exitCode;
      durationMs = res.durationMs;
      stderr = res.stderr;
      rawStdout = res.stdout || res.stderr || '(无输出)';
      nativeThinking = res.thinking || '';
    }

    if (aborted) {
      rec.durationMs = durationMs;
      rec.error = '用户中止运行';
      return { status: 'aborted', outputText: '', handoffText: '', resourceRequest: null, peerReject: null };
    }

    const effectivePromptModeForParse: PromptMode =
      node.promptMode || runRecord.promptMode || workflow.promptMode || sp.promptMode || 'structured';
    const parsed = parseSpecialistOutput(rawStdout, nativeThinking, { promptMode: effectivePromptModeForParse });
    let outputText = parsed.answer || rawStdout;

    const scanDir = effectiveWorkingDir || input.targetRepo;
    if (sp.id === 'qa-craft-auditor' && scanDir && fs.existsSync(scanDir)) {
      const scan = scanRepoWithHardGates(repo, scanDir);
      outputText += `\n\n## L3 确定性硬门禁实扫\n- 扫描文件：${scan.scannedFiles}，规则数：${scan.rulesExecuted}，违规数：${scan.violations.length}`;
    }

    const handoffText = parsed.handoff || outputText.slice(0, 1800);
    fs.writeFileSync(artifactPath, outputText, 'utf-8');
    rec.durationMs = durationMs;
    rec.exitCode = exitCode;
    rec.artifactPath = artifactPath;
    rec.rawOutput = outputText;
    rec.finalHandoff = handoffText;
    rec.outputPreview = outputText.slice(0, 1400);

    // 1. Check standard <resource_request> first
    if (parsed.resourceRequest) {
      rec.pendingResourceRequest = parsed.resourceRequest;
      return {
        status: 'awaiting_input',
        outputText,
        handoffText,
        resourceRequest: parsed.resourceRequest,
        peerReject: null,
      };
    }

    // 2. Check standard <peer_reject>
    if (parsed.peerReject && exitCode === 0) {
      return {
        status: 'peer_rejected',
        outputText,
        handoffText,
        resourceRequest: null,
        peerReject: parsed.peerReject,
      };
    }

    if (exitCode === 0) {
      persistWorkflowArtifact(repo, vault, runRecord, node, rec, outputText, handoffText, outputText);
      return { status: 'passed', outputText, handoffText, resourceRequest: null, peerReject: null };
    }

    const timeoutNote =
      exitCode === 124
        ? `执行超时（已保留已产出的部分内容，可在右上角设备引擎抽屉调高超时秒数）`
        : stderr.slice(0, 400) || `exit code ${exitCode}`;

    if (node.optional) {
      rec.error = timeoutNote;
      return { status: 'degraded', outputText, handoffText, resourceRequest: null, peerReject: null };
    }
    rec.error = timeoutNote;
    return { status: 'failed', outputText, handoffText, resourceRequest: null, peerReject: null };
  } catch (err) {
    rec.durationMs = Date.now() - started;
    rec.error = (err as Error).message;
    return {
      status: node.optional ? 'degraded' : 'failed',
      outputText: '',
      handoffText: '',
      resourceRequest: null,
      peerReject: null,
    };
  }
}

async function runWorkflowGraphAsync(
  repo: IGuildRepository,
  engines: EngineRegistry,
  vault: ArchiveVault,
  workflow: DagWorkflow,
  runRecord: WorkflowRunRecord,
  waves: DagNodeConfig[][],
  input: StartRunInput,
  signal: AbortSignal,
  emit: RunEventListener,
): Promise<WorkflowRunRecord> {
  let anyBlockingFailure = false;
  let anyDegraded = false;
  let aborted = false;

  const upstreamHandoffs = new Map<string, { label: string; handoff: string; artifactPath?: string }>();
  const resolvedWorkingDirs = new Map<string, string>();

  // Seed upstream handoffs & workingDirs if continuing from a prior run's human-refined artifacts
  if (input.seedFromRunId) {
    const prevRun = repo.getRun(input.seedFromRunId);
    if (prevRun) {
      for (const [nid, nrec] of Object.entries(prevRun.nodes)) {
        if (nrec.status === 'passed' && (nrec.finalHandoff || nrec.outputPreview)) {
          upstreamHandoffs.set(nid, {
            label: nrec.label,
            handoff: nrec.finalHandoff || nrec.outputPreview,
            artifactPath: nrec.artifactPath,
          });
        }
        if (nrec.resolvedWorkingDir) {
          resolvedWorkingDirs.set(nid, nrec.resolvedWorkingDir);
        }
      }
    }
  }

  const rejectLoopCounter = new Map<string, number>();

  async function executeNodeWithInteractiveGates(
    node: DagNodeConfig,
    initialDirective: string = '',
  ): Promise<{ finished: boolean; peerReject?: PeerRejectPayload }> {
    const rec = runRecord.nodes[node.id];
    let directive = initialDirective;

    while (!signal.aborted && !aborted && !anyBlockingFailure) {
      const outcome = await runSingleNodeExecution(
        repo,
        engines,
        vault,
        workflow,
        runRecord,
        node,
        input,
        upstreamHandoffs,
        resolvedWorkingDirs,
        directive,
        signal,
        emit,
      );

      if (outcome.status === 'aborted') {
        rec.status = 'aborted';
        rec.finishedAt = new Date().toISOString();
        aborted = true;
        repo.saveRun(runRecord);
        emit('node:update', { runId: runRecord.id, node: rec });
        return { finished: false };
      }

      if (outcome.status === 'failed') {
        rec.status = 'failed';
        rec.finishedAt = new Date().toISOString();
        anyBlockingFailure = true;
        repo.saveRun(runRecord);
        emit('node:update', { runId: runRecord.id, node: rec });
        return { finished: false };
      }

      if (outcome.status === 'degraded') {
        rec.status = 'degraded';
        rec.finishedAt = new Date().toISOString();
        anyDegraded = true;
        repo.saveRun(runRecord);
        emit('node:update', { runId: runRecord.id, node: rec });
        return { finished: true };
      }

      // Case A: Standard <resource_request> pause -> wait for human resource form submission
      if (outcome.status === 'awaiting_input') {
        rec.status = 'awaiting_input';
        runRecord.status = 'waiting_input';
        runRecord.pendingApprovalNodeId = node.id;
        repo.saveRun(runRecord);
        emit('node:update', { runId: runRecord.id, node: rec });
        emit('run:waiting_approval', { run: runRecord, node: rec });

        const decision = await new Promise<CheckpointDecision>((resolve) => {
          pendingCheckpoints.set(checkpointKey(runRecord.id, node.id), resolve);
        });
        if (runRecord.pendingApprovalNodeId === node.id) {
          runRecord.pendingApprovalNodeId = undefined;
        }

        if (decision.action === 'abort') {
          rec.status = 'aborted';
          rec.finishedAt = new Date().toISOString();
          aborted = true;
          repo.saveRun(runRecord);
          emit('node:update', { runId: runRecord.id, node: rec });
          return { finished: false };
        }

        rec.pendingResourceRequest = null;
        runRecord.status = 'running';
        directive = decision.useDefaultAssumptions
          ? `用户选择按你的默认假设直接完成全部工作，请勿再请求资源，直接产出标准最终结果。${decision.feedback ? `\n补充：${decision.feedback}` : ''}`
          : `用户已补充外部资源，请立即基于以下资源完成标准最终交付：\n${JSON.stringify(decision.resourceResponse || {}, null, 2)}${decision.feedback ? `\n补充说明：${decision.feedback}` : ''}`;
        continue;
      }

      // Case B: Peer rejection from reviewer node -> bubble up for subgraph loopback or circuit breaker
      if (outcome.status === 'peer_rejected' && outcome.peerReject) {
        return { finished: false, peerReject: outcome.peerReject };
      }

      // Case B2: Deterministic Verification Harness + Auto-Fix Loop (v3.3)
      const effectiveVerification = resolveEffectiveVerification(
        repo,
        runRecord,
        workflow,
        node,
        rec.resolvedWorkingDir || input.targetRepo,
      );
      if (effectiveVerification?.enabled && input.executionMode === 'live') {
        const verifyDir = rec.resolvedWorkingDir || input.targetRepo || repo.paths.projectRoot;
        const roundIndex = (rec.verificationRounds?.length || 0) + 1;
        rec.status = 'verifying';
        runRecord.status = 'verifying';
        repo.saveRun(runRecord);
        emit('node:update', { runId: runRecord.id, node: rec });

        const verifyRes = await executeVerificationRound(
          repo,
          effectiveVerification,
          verifyDir,
          roundIndex,
          signal,
        );
        rec.verificationRounds = [...(rec.verificationRounds || []), verifyRes];
        rec.verificationPassed = verifyRes.passed;
        runRecord.status = 'running';
        repo.saveRun(runRecord);
        emit('node:verify', { runId: runRecord.id, nodeId: node.id, result: verifyRes });
        emit('node:update', { runId: runRecord.id, node: rec });

        if (!verifyRes.passed) {
          const maxFix = effectiveVerification.maxAutoFixRounds ?? 3;
          if (roundIndex <= maxFix && !signal.aborted) {
            rec.revisionCount = (rec.revisionCount || 0) + 1;
            directive = buildAutoFixDirective(verifyRes, maxFix);
            continue;
          }

          // Exhausted max auto-fix rounds -> evaluate high-signal learning & fail node
          const evalRes = evaluateHarnessSignalForLearning(repo, {
            specialistId: node.specialistId,
            moduleKey: rec.moduleKey,
            runId: runRecord.id,
            nodeId: node.id,
            projectRepo: verifyDir,
            rounds: rec.verificationRounds,
            finalPassed: false,
          });
          if (evalRes.correction) {
            emit('correction:created', evalRes.correction);
          }

          rec.status = 'failed';
          rec.error = `自动验收未通过（已尝试自动修复 ${maxFix} 轮）：${verifyRes.summary}`;
          rec.finishedAt = new Date().toISOString();
          anyBlockingFailure = true;
          repo.saveRun(runRecord);
          emit('node:update', { runId: runRecord.id, node: rec });
          return { finished: false };
        }

        // Verification passed: if there were earlier failed rounds, run 4-layer high-signal filter
        if (rec.verificationRounds.some((r) => !r.passed)) {
          const evalRes = evaluateHarnessSignalForLearning(repo, {
            specialistId: node.specialistId,
            moduleKey: rec.moduleKey,
            runId: runRecord.id,
            nodeId: node.id,
            projectRepo: verifyDir,
            rounds: rec.verificationRounds,
            finalPassed: true,
            fixSummary: outcome.handoffText || outcome.outputText.slice(0, 300),
          });
          if (evalRes.correction) {
            emit('correction:created', evalRes.correction);
          }
        }
      }

      // Case C: Passed (either pause for human approval / refinement OR continue immediately)
      if (node.requireApproval && !input.bypassApprovals) {
        rec.status = 'awaiting_approval';
        runRecord.status = 'waiting_approval';
        runRecord.pendingApprovalNodeId = node.id;
        repo.saveRun(runRecord);
        emit('node:update', { runId: runRecord.id, node: rec });
        emit('run:waiting_approval', { run: runRecord, node: rec });

        const decision = await new Promise<CheckpointDecision>((resolve) => {
          pendingCheckpoints.set(checkpointKey(runRecord.id, node.id), resolve);
        });
        if (runRecord.pendingApprovalNodeId === node.id) {
          runRecord.pendingApprovalNodeId = undefined;
        }

        if (decision.action === 'abort') {
          rec.status = 'aborted';
          rec.humanFeedback = decision.feedback || '由你在关键节点手动终止流程';
          rec.finishedAt = new Date().toISOString();
          aborted = true;
          repo.saveRun(runRecord);
          emit('node:update', { runId: runRecord.id, node: rec });
          return { finished: false };
        }

        if (decision.action === 'approve') {
          // If boss edited artifact/handoff right in the approval bar, persist refined version first!
          if (decision.finalContent !== undefined || decision.finalHandoff !== undefined) {
            const currentFull =
              rec.artifactPath && fs.existsSync(rec.artifactPath)
                ? fs.readFileSync(rec.artifactPath, 'utf-8')
                : outcome.outputText;
            saveHumanRefinedNodeArtifact(repo, vault, {
              runId: runRecord.id,
              nodeId: node.id,
              finalContent: decision.finalContent ?? currentFull,
              finalHandoff: decision.finalHandoff ?? outcome.handoffText,
              humanEditNote: decision.humanEditNote || decision.feedback,
              emit,
            });
          }
          const latest = repo.getRun(runRecord.id)?.nodes[node.id] || rec;
          Object.assign(rec, latest);
          rec.status = 'passed';
          const note = decision.feedback?.trim();
          rec.humanFeedback = note || (rec.humanEdited ? '人工调优定稿并放行' : '关键节点人工把关通过');
          rec.finishedAt = new Date().toISOString();
          runRecord.status = 'running';
          repo.saveRun(runRecord);
          emit('node:update', { runId: runRecord.id, node: rec });

          if (note && note.length >= 4 && !rec.humanEdited) {
            const cor = enqueueCorrection(repo, {
              specialistId: node.specialistId,
              moduleKey: rec.moduleKey,
              source: 'dag_approve_note',
              sourceRefId: `${runRecord.id}/${node.id}`,
              rawFeedback: note,
              contextExcerpt: rec.outputPreview.slice(0, 220),
            });
            emit('correction:created', cor);
          }

          upstreamHandoffs.set(node.id, {
            label: node.label,
            handoff: `${rec.finalHandoff || outcome.handoffText}${note ? `\n\n[老板把关补充指示] ${note}` : ''}`,
            artifactPath: rec.artifactPath,
          });
          return { finished: true };
        }

        // action === 'revise'
        const fb = (decision.feedback || '请按更高行业标杆标准深化重做').trim();
        rec.humanFeedback = fb;
        runRecord.status = 'running';

        // If human explicitly chose an upstream node to reject back to (e.g. C -> A or C -> B), trigger subgraph rollback!
        if (decision.rejectTargetNodeId && decision.rejectTargetNodeId !== node.id) {
          const targetCfg = workflow.nodes.find((n) => n.id === decision.rejectTargetNodeId && n.enabled);
          if (targetCfg) {
            if (fb.length >= 4) {
              const cor = enqueueCorrection(repo, {
                specialistId: targetCfg.specialistId,
                moduleKey: runRecord.nodes[targetCfg.id]?.moduleKey,
                source: 'dag_revise',
                sourceRefId: `${runRecord.id}/${targetCfg.id}`,
                rawFeedback: fb,
                contextExcerpt: (runRecord.nodes[targetCfg.id]?.outputPreview || '').slice(0, 220),
              });
              emit('correction:created', cor);
            }
            return {
              finished: false,
              peerReject: {
                targetNodeId: targetCfg.id,
                severity: 'blocking',
                reason: `老板审校「${node.label}」后定向打回：${fb}`,
                requiredFixes: [fb],
              },
            };
          }
        }

        rec.revisionCount = (rec.revisionCount || 0) + 1;
        if (fb.length >= 4) {
          const cor = enqueueCorrection(repo, {
            specialistId: node.specialistId,
            moduleKey: rec.moduleKey,
            source: 'dag_revise',
            sourceRefId: `${runRecord.id}/${node.id}`,
            rawFeedback: fb,
            contextExcerpt: rec.outputPreview.slice(0, 220),
          });
          emit('correction:created', cor);
        }
        directive = `【老板关键节点打回修改意见 — 必须优先逐条响应】：${fb}`;
        continue;
      }

      rec.status = 'passed';
      rec.finishedAt = new Date().toISOString();
      repo.saveRun(runRecord);
      emit('node:update', { runId: runRecord.id, node: rec });
      upstreamHandoffs.set(node.id, {
        label: node.label,
        handoff: rec.finalHandoff || outcome.handoffText,
        artifactPath: rec.artifactPath,
      });
      return { finished: true };
    }
    return { finished: false };
  }

  /**
   * Replay all nodes along the path subgraph from targetNode -> ... -> reviewerNode in topological order.
   * Example: A -> B -> C, when C rejects A, replays A (with directive), then B (with A's new handoff), then C!
   */
  async function replayRollbackSubgraph(
    targetNode: DagNodeConfig,
    reviewerNode: DagNodeConfig,
    targetDirective: string,
  ): Promise<{ finished: boolean; peerReject?: PeerRejectPayload }> {
    const subWaves = computeRollbackSubgraphWaves(workflow, targetNode.id, reviewerNode.id);
    if (subWaves.length === 0) return { finished: false };

    // Reset intermediate & reviewer nodes in subgraph to pending and clear stale handoffs
    for (const sw of subWaves) {
      for (const sn of sw) {
        if (sn.id !== targetNode.id) {
          const srec = runRecord.nodes[sn.id];
          if (srec) {
            srec.status = 'pending';
            emit('node:update', { runId: runRecord.id, node: srec });
          }
        }
        upstreamHandoffs.delete(sn.id);
      }
    }
    repo.saveRun(runRecord);

    let lastReviewerRes: { finished: boolean; peerReject?: PeerRejectPayload } = { finished: false };
    for (const sw of subWaves) {
      if (anyBlockingFailure || aborted || signal.aborted) return { finished: false };
      for (const sn of sw) {
        if (anyBlockingFailure || aborted || signal.aborted) return { finished: false };
        const dir = sn.id === targetNode.id ? targetDirective : '';
        const r = await executeNodeWithInteractiveGates(sn, dir);
        if (sn.id === reviewerNode.id) {
          lastReviewerRes = r;
        } else if (r.peerReject) {
          // Intermediate node itself rejected even further upstream
          await resolvePeerRejectLoop(sn, r.peerReject);
          if (anyBlockingFailure || aborted || signal.aborted) return { finished: false };
        } else if (!r.finished) {
          return { finished: false };
        }
      }
    }
    return lastReviewerRes;
  }

  async function resolvePeerRejectLoop(
    reviewerNode: DagNodeConfig,
    initialReject: PeerRejectPayload,
  ): Promise<void> {
    let currentReject: PeerRejectPayload | undefined = initialReject;
    while (currentReject && !anyBlockingFailure && !aborted && !signal.aborted) {
      const reject = currentReject;
      const targetNode = resolvePeerRejectTarget(workflow, reviewerNode.id, reject);
      if (!targetNode) {
        const rec = runRecord.nodes[reviewerNode.id];
        rec.error = `专家提出打回但未找到目标节点：${reject.reason}`;
        rec.status = 'failed';
        anyBlockingFailure = true;
        repo.saveRun(runRecord);
        emit('node:update', { runId: runRecord.id, node: rec });
        break;
      }

      const pairKey = `${reviewerNode.id}->${targetNode.id}`;
      const nextRound = (rejectLoopCounter.get(pairKey) || 0) + 1;
      rejectLoopCounter.set(pairKey, nextRound);
      const maxLoops = Math.max(1, Math.min(5, targetNode.maxRejectLoops ?? 2));

      const targetRec = runRecord.nodes[targetNode.id];
      const entry: PeerRejectLogEntry = {
        round: nextRound,
        fromNodeId: reviewerNode.id,
        fromSpecialistId: reviewerNode.specialistId,
        fromLabel: reviewerNode.label,
        targetNodeId: targetNode.id,
        reason: reject.reason,
        requiredFixes: reject.requiredFixes,
        acceptanceCriteria: reject.acceptanceCriteria,
        at: new Date().toISOString(),
      };
      targetRec.peerRejectHistory = [entry, ...(targetRec.peerRejectHistory || [])];
      targetRec.status = 'rejected_by_peer';
      repo.saveRun(runRecord);
      emit('node:update', { runId: runRecord.id, node: targetRec });
      emit('node:peer_rejected', { runId: runRecord.id, entry });

      if (nextRound > maxLoops) {
        const reviewerRec = runRecord.nodes[reviewerNode.id];
        reviewerRec.status = 'awaiting_approval';
        reviewerRec.humanFeedback = `⚠️ 专家互审返工已达上限（${maxLoops}/${maxLoops}）：「${reviewerNode.label}」再次打回「${targetNode.label}」，原因：${reject.reason}。请由你拍板仲裁。`;
        runRecord.status = 'waiting_approval';
        runRecord.pendingApprovalNodeId = reviewerNode.id;
        repo.saveRun(runRecord);
        emit('node:update', { runId: runRecord.id, node: reviewerRec });
        emit('run:waiting_approval', { run: runRecord, node: reviewerRec });

        const arb = await new Promise<CheckpointDecision>((resolve) => {
          pendingCheckpoints.set(checkpointKey(runRecord.id, reviewerNode.id), resolve);
        });
        if (runRecord.pendingApprovalNodeId === reviewerNode.id) {
          runRecord.pendingApprovalNodeId = undefined;
        }

        if (arb.action === 'abort') {
          reviewerRec.status = 'aborted';
          reviewerRec.finishedAt = new Date().toISOString();
          aborted = true;
          repo.saveRun(runRecord);
          emit('node:update', { runId: runRecord.id, node: reviewerRec });
          break;
        }
        if (arb.action === 'approve') {
          reviewerRec.status = 'passed';
          reviewerRec.finishedAt = new Date().toISOString();
          runRecord.status = 'running';
          repo.saveRun(runRecord);
          emit('node:update', { runId: runRecord.id, node: reviewerRec });
          break;
        }
        runRecord.status = 'running';
        const overrideTarget =
          arb.rejectTargetNodeId
            ? workflow.nodes.find((n) => n.id === arb.rejectTargetNodeId && n.enabled) || targetNode
            : targetNode;
        const bossDirective = `【老板仲裁追加返工 · 来自「${reviewerNode.label}」打回】\n- 评审打回原因：${reject.reason}\n- 老板仲裁指示：${arb.feedback || '请严格修补上述缺陷'}\n- 必填修改项：\n${reject.requiredFixes.map((f) => `  - ${f}`).join('\n')}`;
        const replayRes = await replayRollbackSubgraph(overrideTarget, reviewerNode, bossDirective);
        currentReject = replayRes.peerReject;
        continue;
      }

      const peerDirective = [
        `【专家互审打回返工（第 ${nextRound}/${maxLoops} 轮）· 来自「${reviewerNode.label}」】`,
        `- 打回原因：${reject.reason}`,
        `- 必须修改清单：\n${reject.requiredFixes.map((f) => `  - ${f}`).join('\n')}`,
        reject.acceptanceCriteria?.length
          ? `- 复审验收标准：\n${reject.acceptanceCriteria.map((c) => `  - ${c}`).join('\n')}`
          : '',
      ]
        .filter(Boolean)
        .join('\n');

      const replayRes = await replayRollbackSubgraph(targetNode, reviewerNode, peerDirective);
      currentReject = replayRes.peerReject;
    }
  }

  for (let wIdx = 0; wIdx < waves.length; wIdx += 1) {
    if (anyBlockingFailure || aborted || signal.aborted) break;
    const wave = waves[wIdx];

    if (wave.length === 1) {
      const node = wave[0];
      const res = await executeNodeWithInteractiveGates(node);
      if (res.peerReject) {
        await resolvePeerRejectLoop(node, res.peerReject);
      }
    } else {
      // True parallel execution for independent nodes in the same topological wave!
      const concurrency = Math.min(wave.length, 3);
      const pendingRejects: Array<{ node: DagNodeConfig; reject: PeerRejectPayload }> = [];
      let cursor = 0;

      const workers = Array.from({ length: concurrency }, async () => {
        while (cursor < wave.length && !anyBlockingFailure && !aborted && !signal.aborted) {
          const idx = cursor++;
          const node = wave[idx];
          const res = await executeNodeWithInteractiveGates(node);
          if (res.peerReject) {
            pendingRejects.push({ node, reject: res.peerReject });
          }
        }
      });
      await Promise.all(workers);

      for (const pr of pendingRejects) {
        if (anyBlockingFailure || aborted || signal.aborted) break;
        await resolvePeerRejectLoop(pr.node, pr.reject);
      }
    }
  }

  runRecord.pendingApprovalNodeId = undefined;
  runRecord.finishedAt = new Date().toISOString();
  runRecord.status = aborted
    ? 'aborted'
    : anyBlockingFailure
      ? 'failed'
      : anyDegraded
        ? 'degraded'
        : 'passed';

  repo.saveRun(runRecord);
  vault.writeRunManifest(runRecord);
  emit('run:done', runRecord);
  return runRecord;
}

export async function executeDagWorkflow(
  repo: IGuildRepository,
  engines: EngineRegistry,
  vault: ArchiveVault,
  input: StartRunInput,
  emit: RunEventListener,
): Promise<{ ok: boolean; run?: WorkflowRunRecord; error?: string }> {
  const prep = startDagWorkflow(repo, engines, vault, input, emit);
  if (!prep.ok || !prep.completion) return { ok: false, error: prep.error };
  const finalRun = await prep.completion;
  return { ok: true, run: finalRun };
}
