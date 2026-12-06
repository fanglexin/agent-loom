import fs from 'node:fs';
import path from 'node:path';
import type {
  DagNodeConfig,
  DagWorkflow,
  NodeRunRecord,
  PeerRejectLogEntry,
  PeerRejectPayload,
  ResourceRequestPayload,
  SpecialistArtifactRecord,
  WorkflowRunRecord,
} from '../../shared/types.js';
import { parseSpecialistOutput } from '../engines/protocolParser.js';
import type { EngineRegistry } from '../engines/registry.js';
import type { ArchiveVault } from '../storage/archiveVault.js';
import { AppError, type IGuildRepository } from '../storage/repository.js';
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

export function resolveRunCheckpoint(
  runId: string,
  decision: CheckpointDecision,
): { ok: boolean; error?: string } {
  const resolver = pendingCheckpoints.get(runId);
  if (!resolver) {
    return { ok: false, error: `运行 ${runId} 当前没有等待人工把关或补充资源的节点` };
  }
  pendingCheckpoints.delete(runId);
  resolver(decision);
  return { ok: true };
}

export function abortActiveRun(runId: string): boolean {
  const pending = pendingCheckpoints.get(runId);
  if (pending) {
    pendingCheckpoints.delete(runId);
    pending({ action: 'abort', feedback: '由用户手动终止运行' });
    return true;
  }
  const ac = activeRunAbortControllers.get(runId);
  if (ac) {
    ac.abort();
    return true;
  }
  return false;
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
    activeIds = new Set(byId.keys());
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

  const res = await engines.execute(
    {
      engine: 'antigravity',
      model: 'default',
      effort: 'low',
      sandbox: 'read-only',
      prompt,
      cwd: repo.paths.projectRoot,
      timeoutMs: 90_000,
    },
    {},
    repo.getDeviceEngine('antigravity'),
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

  const runId = `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
  const artifactsDir = vault.getRunDir(input.targetRepo, runId);
  fs.writeFileSync(path.join(artifactsDir, '00-requirement.md'), `# 原始需求\n\n${input.requirement}\n`, 'utf-8');

  const nodeRecords: Record<string, NodeRunRecord> = {};
  for (const n of workflow.nodes) {
    const sp = repo.getSpecialist(n.specialistId);
    const inScope = selectedNodes.some((sn) => sn.id === n.id);
    nodeRecords[n.id] = {
      nodeId: n.id,
      specialistId: n.specialistId,
      moduleKey: resolveNodeModuleKey(workflow.id, n),
      label: n.label,
      engine: sp?.engine || 'antigravity',
      requireApproval: Boolean(n.requireApproval),
      revisionCount: 0,
      peerRejectHistory: [],
      status: inScope ? 'pending' : 'skipped',
      injectedLessonIds: [],
      outputPreview: '',
    };
  }

  const runRecord: WorkflowRunRecord = {
    id: runId,
    workflowId: workflow.id,
    workflowName: workflow.name,
    requirement: input.requirement,
    targetRepo: input.targetRepo,
    mode: input.mode,
    entryNodeId: input.entryNodeId,
    executionMode: input.executionMode,
    status: 'running',
    startedAt: new Date().toISOString(),
    artifactsDir,
    nodes: nodeRecords,
    lessonsLearned: 0,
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
    input,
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

async function runSingleNodeExecution(
  repo: IGuildRepository,
  engines: EngineRegistry,
  vault: ArchiveVault,
  workflow: DagWorkflow,
  runRecord: WorkflowRunRecord,
  node: DagNodeConfig,
  input: StartRunInput,
  upstreamHandoffs: Map<string, { label: string; handoff: string; artifactPath?: string }>,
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

  rec.injectedLessonIds = lessons.map((l) => l.id);
  rec.status = 'running';
  rec.pendingResourceRequest = null;
  rec.startedAt = new Date().toISOString();
  rec.error = undefined;
  repo.saveRun(runRecord);
  emit('node:update', { runId: runRecord.id, node: rec });

  const artifactPath = path.join(runRecord.artifactsDir, `${node.id}.md`);
  const started = Date.now();

  const upstreamNodes = workflow.edges
    .filter((e) => e.kind !== 'loop_on_fail' && e.target === node.id)
    .map((e) => workflow.nodes.find((n) => n.id === e.source))
    .filter((n): n is DagNodeConfig => Boolean(n));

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
      if (
        node.customInstruction?.includes('__SIMULATE_RESOURCE_REQUEST__') &&
        !extraDirective.includes('已补充外部资源') &&
        (rec.peerRejectHistory || []).length === 0
      ) {
        rawStdout = `<resource_request>{"reason":"演练模拟需要外部环境地址","canProceedWithAssumptions":true,"defaultAssumption":"使用本地默认 Mock","items":[{"key":"env_url","label":"测试环境地址","type":"url","required":true}]}</resource_request>`;
      } else if (
        node.customInstruction?.includes('__SIMULATE_PEER_REJECT__') &&
        (rec.revisionCount || 0) < (node.customInstruction.includes('__ALWAYS_REJECT__') ? 99 : 1)
      ) {
        rec.revisionCount = (rec.revisionCount || 0) + 1;
        rawStdout = `<answer>审查发现阻断问题，打回上游返工。</answer><peer_reject>{"reason":"缺少幂等键与并发回滚设计","requiredFixes":["补充幂等键约束","补充回滚补偿流程"]}</peer_reject>`;
      } else {
        rawStdout = [
          `<answer># ${node.label}（${sp.personaName || sp.name} v${sp.version} · ${sp.engine}）`,
          '- **执行模式**：模拟校验（不写入正式产物库）',
          `- **当前版本**：第 ${(rec.revisionCount || 0) + 1} 版`,
          extraDirective ? `- **已吸收指令/打回意见**：${extraDirective}` : '',
          `- **责任模块**：\`${moduleKey}\`（已继承 ${lessons.length} 条生效经验，${moduleRefArtifacts.length} 份同模块历史产物）`,
          `- **目标仓库**：\`${input.targetRepo}\``,
          `</answer>`,
          `<handoff>- 节点「${node.label}」已完成交付\n- 模块 \`${moduleKey}\` 核心约束已冻结</handoff>`,
        ]
          .filter(Boolean)
          .join('\n');
      }
      durationMs = Date.now() - started;
    } else {
      const upstreamCtx = [...upstreamHandoffs.entries()]
        .map(
          ([uid, u]) =>
            `### 上游节点 [${uid}] ${u.label}\n${u.artifactPath ? `- 完整产物路径：\`${u.artifactPath}\`\n` : ''}${u.handoff}`,
        )
        .join('\n\n');

      const taskPrompt = [
        `原始需求：${input.requirement}`,
        `目标工作区：${input.targetRepo}`,
        `当前负责模块标识：${moduleKey}`,
        node.customInstruction ? `节点补充要求：${node.customInstruction}` : '',
        extraDirective ? `【高优指令 — 必须逐条响应】：\n${extraDirective}` : '',
        upstreamCtx ? `上游专家交接包（优先据此接力）：\n${upstreamCtx}` : '',
        '请按你的双受众目标结果契约直接交付高质量最终成果，并在末尾附上 <handoff> 下游交接摘要。',
      ]
        .filter(Boolean)
        .join('\n\n');

      const fullPrompt = composeSpecialistPrompt(sp, taskPrompt, {
        injectedLessonsMarkdown: formatLessonsForPrompt(lessons, sp.id),
        moduleReferenceArtifacts: moduleRefArtifacts,
        allowPeerReject: upstreamNodes.length > 0,
        upstreamNodes: upstreamNodes.map((u) => ({ nodeId: u.id, label: u.label })),
        includeExecutionProtocol: true,
      });

      const deviceConfig = repo.getDeviceEngine(sp.engine);
      const res = await engines.execute(
        {
          engine: sp.engine,
          model: sp.model,
          effort: sp.effort,
          sandbox: sp.sandbox,
          prompt: fullPrompt,
          cwd: fs.existsSync(input.targetRepo) ? input.targetRepo : process.cwd(),
          timeoutMs: (node.timeoutSec || deviceConfig?.defaultTimeoutSec || 300) * 1000,
          signal,
        },
        {
          onThinkingDelta: (delta) =>
            emit('node:stream', { runId: runRecord.id, nodeId: node.id, channel: 'thinking', delta }),
          onResponseDelta: (delta) =>
            emit('node:stream', { runId: runRecord.id, nodeId: node.id, channel: 'response', delta }),
        },
        deviceConfig,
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

    const parsed = parseSpecialistOutput(rawStdout, nativeThinking);
    let outputText = parsed.answer || rawStdout;

    if (sp.id === 'qa-craft-auditor' && fs.existsSync(input.targetRepo)) {
      const scan = scanRepoWithHardGates(repo, input.targetRepo);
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

  // Seed upstream handoffs if continuing from a prior run's human-refined artifacts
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
          pendingCheckpoints.set(runRecord.id, resolve);
        });
        runRecord.pendingApprovalNodeId = undefined;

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

      // Case B: Peer rejection from reviewer node -> bubble up to wave loop for loopback or circuit breaker
      if (outcome.status === 'peer_rejected' && outcome.peerReject) {
        return { finished: false, peerReject: outcome.peerReject };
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
          pendingCheckpoints.set(runRecord.id, resolve);
        });
        runRecord.pendingApprovalNodeId = undefined;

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
        rec.revisionCount = (rec.revisionCount || 0) + 1;
        rec.humanFeedback = fb;
        runRecord.status = 'running';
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

  for (let wIdx = 0; wIdx < waves.length; wIdx += 1) {
    if (anyBlockingFailure || aborted || signal.aborted) break;
    const wave = waves[wIdx];

    for (const node of wave) {
      if (anyBlockingFailure || aborted || signal.aborted) break;
      let res = await executeNodeWithInteractiveGates(node);

      // Handle peer rejection loop-back with strict circuit breaker!
      while (res.peerReject && !anyBlockingFailure && !aborted && !signal.aborted) {
        const reject = res.peerReject;
        const targetNode = resolvePeerRejectTarget(workflow, node.id, reject);
        if (!targetNode) {
          // No upstream target to loop back -> escalate to boss arbitration
          const rec = runRecord.nodes[node.id];
          rec.error = `专家提出打回但未找到目标节点：${reject.reason}`;
          rec.status = 'failed';
          anyBlockingFailure = true;
          repo.saveRun(runRecord);
          emit('node:update', { runId: runRecord.id, node: rec });
          break;
        }

        const pairKey = `${node.id}->${targetNode.id}`;
        const nextRound = (rejectLoopCounter.get(pairKey) || 0) + 1;
        rejectLoopCounter.set(pairKey, nextRound);
        const maxLoops = Math.max(1, Math.min(5, targetNode.maxRejectLoops ?? 2));

        const targetRec = runRecord.nodes[targetNode.id];
        const entry: PeerRejectLogEntry = {
          round: nextRound,
          fromNodeId: node.id,
          fromSpecialistId: node.specialistId,
          fromLabel: node.label,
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
          // Circuit breaker tripped! Pause for Boss Human Arbitration!
          const reviewerRec = runRecord.nodes[node.id];
          reviewerRec.status = 'awaiting_approval';
          reviewerRec.humanFeedback = `⚠️ 专家互审返工已达上限（${maxLoops}/${maxLoops}）：「${node.label}」再次打回「${targetNode.label}」，原因：${reject.reason}。请由你拍板仲裁。`;
          runRecord.status = 'waiting_approval';
          runRecord.pendingApprovalNodeId = node.id;
          repo.saveRun(runRecord);
          emit('node:update', { runId: runRecord.id, node: reviewerRec });
          emit('run:waiting_approval', { run: runRecord, node: reviewerRec });

          const arb = await new Promise<CheckpointDecision>((resolve) => {
            pendingCheckpoints.set(runRecord.id, resolve);
          });
          runRecord.pendingApprovalNodeId = undefined;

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
          // Boss explicitly granted 1 more loop with directive
          runRecord.status = 'running';
          const bossDirective = `【老板仲裁追加返工 · 来自「${node.label}」打回】\n- 评审打回原因：${reject.reason}\n- 老板仲裁指示：${arb.feedback || '请严格修补上述缺陷'}\n- 必填修改项：\n${reject.requiredFixes.map((f) => `  - ${f}`).join('\n')}`;
          const rerunTarget = await executeNodeWithInteractiveGates(targetNode, bossDirective);
          if (!rerunTarget.finished) break;
          res = await executeNodeWithInteractiveGates(node);
          continue;
        }

        // Auto loop-back: re-run targetNode with peer rejection details, then re-run reviewer node!
        const peerDirective = [
          `【专家互审打回返工（第 ${nextRound}/${maxLoops} 轮）· 来自「${node.label}」】`,
          `- 打回原因：${reject.reason}`,
          `- 必须修改清单：\n${reject.requiredFixes.map((f) => `  - ${f}`).join('\n')}`,
          reject.acceptanceCriteria?.length
            ? `- 复审验收标准：\n${reject.acceptanceCriteria.map((c) => `  - ${c}`).join('\n')}`
            : '',
        ]
          .filter(Boolean)
          .join('\n');

        const rerunTarget = await executeNodeWithInteractiveGates(targetNode, peerDirective);
        if (!rerunTarget.finished) break;
        res = await executeNodeWithInteractiveGates(node);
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
