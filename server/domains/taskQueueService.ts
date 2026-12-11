import path from 'node:path';
import type {
  DagWorkflow,
  EngineSlotStatus,
  EngineType,
  MissionQueueSnapshot,
  PromptMode,
  VerificationConfig,
  WorkflowRunRecord,
} from '../../shared/types.js';
import type { EngineRegistry } from '../engines/registry.js';
import type { ArchiveVault } from '../storage/archiveVault.js';
import { AppError, type IGuildRepository } from '../storage/repository.js';
import { normalizeVerificationConfig } from './harnessService.js';
import { startDagWorkflow, type RunEventListener, type StartRunInput } from './workflowService.js';

export type WorkspaceIsolationStrategy = 'dir_lock' | 'git_worktree';

export interface EnqueueMissionInput {
  workflowId?: string;
  specialistId?: string;
  title?: string;
  requirement: string;
  targetRepo: string;
  executionMode?: 'live' | 'dry_run';
  promptMode?: PromptMode;
  verification?: Partial<VerificationConfig>;
  bypassApprovals?: boolean;
  priority?: number;
  parentBatchId?: string;
}

export interface DecomposedSubtaskDraft {
  title: string;
  requirement: string;
  specialistId?: string;
  targetRepo?: string;
}

interface QueuedEntry {
  runId: string;
  input: StartRunInput;
  engineKey: EngineType;
  requiresWriteLock: boolean;
  normalizedDir: string | null;
  priority: number;
  enqueuedAt: number;
}

interface ActiveSlot {
  runId: string;
  engineKey: EngineType;
  lockedDir: string | null;
}

function normalizeDir(dir?: string): string | null {
  const cleaned = (dir || '').trim();
  if (!cleaned) return null;
  return path.resolve(cleaned).replace(/\\/g, '/').toLowerCase();
}

export class TaskQueueService {
  private paused = false;
  private readonly queue: QueuedEntry[] = [];
  private readonly active = new Map<string, ActiveSlot>();
  private readonly dirLocks = new Map<string, string>(); // normalizedDir -> runId
  readonly workspaceIsolation: WorkspaceIsolationStrategy = 'dir_lock';

  constructor(
    private readonly repo: IGuildRepository,
    private readonly engines: EngineRegistry,
    private readonly vault: ArchiveVault,
    private readonly emit: RunEventListener,
  ) {}

  private resolveEngineKeyForWorkflow(wf: DagWorkflow): { engineKey: EngineType; requiresWriteLock: boolean } {
    const primaryEngine = this.repo.getPrimaryEngineId() || 'antigravity';
    let firstEngine: EngineType = primaryEngine;
    let requiresWriteLock = false;

    for (const node of wf.nodes.filter((n) => n.enabled)) {
      const sp = this.repo.getSpecialist(node.specialistId);
      if (!sp) continue;
      if (sp.sandbox === 'workspace-write') {
        requiresWriteLock = true;
      }
      const resolved = sp.engine === 'primary' ? primaryEngine : sp.engine;
      if (firstEngine === primaryEngine && resolved) {
        firstEngine = resolved;
      }
    }
    return { engineKey: firstEngine, requiresWriteLock };
  }

  private getMaxConcurrency(engineKey: EngineType): number {
    const cfg = this.repo.getDeviceEngine(engineKey);
    return Math.max(1, Math.min(20, Number(cfg?.maxConcurrency || 2)));
  }

  private getActiveCountForEngine(engineKey: EngineType): number {
    let count = 0;
    for (const slot of this.active.values()) {
      if (slot.engineKey === engineKey) count += 1;
    }
    return count;
  }

  private ensureDirectWorkflow(specialistId?: string, title?: string): DagWorkflow {
    const allSpecialists = this.repo.listSpecialists();
    const targetSp =
      (specialistId ? this.repo.getSpecialist(specialistId) : undefined) ||
      allSpecialists.find((s) => !s.isMetaInterviewer && s.hireStatus === 'hired') ||
      allSpecialists.find((s) => !s.isMetaInterviewer) ||
      allSpecialists[0];

    if (!targetSp) {
      throw new AppError('VALIDATION_ERROR', '当前没有任何可用专家角色，请先创建或导入角色', 400);
    }

    const wfId = `mission-direct-${targetSp.id}`;
    const existing = this.repo.getWorkflow(wfId);
    const label = title?.trim() || `${targetSp.personaName || targetSp.name} 直派执行`;

    if (existing) {
      return existing;
    }

    return this.repo.upsertWorkflow({
      id: wfId,
      name: `速派 · ${targetSp.personaName || targetSp.name}`,
      description: '由总控看板自动维护的单专家高速直派通道',
      requireHiredOnly: false,
      entryMode: 'direct_role',
      promptMode: 'native',
      nodes: [
        {
          id: 'direct-exec',
          specialistId: targetSp.id,
          label,
          moduleKey: `mission:${targetSp.id}`,
          inheritModuleContext: true,
          position: { x: 240, y: 140 },
          enabled: true,
          requireApproval: false,
          promptMode: 'native',
        },
      ],
      edges: [],
      updatedAt: new Date().toISOString(),
    });
  }

  enqueue(raw: EnqueueMissionInput): WorkflowRunRecord {
    const requirement = (raw.requirement || '').trim();
    if (!requirement) {
      throw new AppError('VALIDATION_ERROR', '请填写任务目标或需求内容', 400);
    }

    const workflow = raw.workflowId
      ? this.repo.getWorkflow(raw.workflowId)
      : this.ensureDirectWorkflow(raw.specialistId, raw.title);
    if (!workflow) {
      throw new AppError('NOT_FOUND', `未找到任务流程 ${raw.workflowId}`, 404);
    }

    const targetRepo = (raw.targetRepo || '').trim();
    if (targetRepo) {
      this.repo.touchRecentDirectory(targetRepo);
    }

    const { engineKey, requiresWriteLock } = this.resolveEngineKeyForWorkflow(workflow);
    const normalizedDir = requiresWriteLock ? normalizeDir(targetRepo) : null;
    const runId = `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
    const artifactsDir = this.vault.getRunDir(targetRepo, runId);
    const promptMode: PromptMode = raw.promptMode || workflow.promptMode || 'native';
    const verification = normalizeVerificationConfig(raw.verification);
    const priority = Number.isFinite(Number(raw.priority)) ? Number(raw.priority) : 0;

    const initialNodes: WorkflowRunRecord['nodes'] = {};
    for (const n of workflow.nodes) {
      const sp = this.repo.getSpecialist(n.specialistId);
      initialNodes[n.id] = {
        nodeId: n.id,
        specialistId: n.specialistId,
        moduleKey: n.moduleKey || `${workflow.id}:${n.id}`,
        label: n.label,
        engine: sp?.engine || 'primary',
        requireApproval: Boolean(n.requireApproval),
        revisionCount: 0,
        peerRejectHistory: [],
        verificationRounds: [],
        status: n.enabled ? 'pending' : 'skipped',
        injectedLessonIds: [],
        outputPreview: '',
      };
    }

    const queuedRun: WorkflowRunRecord = {
      id: runId,
      workflowId: workflow.id,
      workflowName: raw.title?.trim() || workflow.name,
      requirement,
      targetRepo,
      mode: 'full',
      executionMode: raw.executionMode || 'live',
      status: 'queued',
      startedAt: new Date().toISOString(),
      artifactsDir,
      nodes: initialNodes,
      lessonsLearned: 0,
      priority,
      promptMode,
      verification,
      parentBatchId: raw.parentBatchId,
      queueReason: '等待调度槽位',
    };

    this.repo.saveRun(queuedRun);

    const startInput: StartRunInput = {
      workflowId: workflow.id,
      requirement,
      targetRepo,
      mode: 'full',
      executionMode: raw.executionMode || 'live',
      bypassApprovals: raw.bypassApprovals ?? true,
      promptMode,
      verification,
      priority,
      parentBatchId: raw.parentBatchId,
      existingRunId: runId,
    };

    this.queue.push({
      runId,
      input: startInput,
      engineKey,
      requiresWriteLock,
      normalizedDir,
      priority,
      enqueuedAt: Date.now(),
    });
    this.sortQueue();

    this.emit('run:queued', queuedRun);
    this.drain();
    return this.repo.getRun(runId) || queuedRun;
  }

  enqueueBatch(items: EnqueueMissionInput[]): { batchId: string; runs: WorkflowRunRecord[] } {
    if (!Array.isArray(items) || items.length === 0) {
      throw new AppError('VALIDATION_ERROR', '批量任务列表不能为空', 400);
    }
    const batchId = `batch-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
    const runs = items.map((item) =>
      this.enqueue({
        ...item,
        parentBatchId: batchId,
      }),
    );
    return { batchId, runs };
  }

  private sortQueue(): void {
    this.queue.sort((a, b) => {
      if (b.priority !== a.priority) return b.priority - a.priority;
      return a.enqueuedAt - b.enqueuedAt;
    });
  }

  drain(): void {
    if (this.paused) {
      this.emit('queue:update', this.getSnapshot());
      return;
    }

    let launchedAny = false;
    let idx = 0;

    while (idx < this.queue.length) {
      const entry = this.queue[idx];
      const maxConc = this.getMaxConcurrency(entry.engineKey);
      const activeForEngine = this.getActiveCountForEngine(entry.engineKey);

      if (activeForEngine >= maxConc) {
        this.updateQueueReason(entry.runId, `等待引擎槽位（${entry.engineKey} ${activeForEngine}/${maxConc}）`);
        idx += 1;
        continue;
      }

      if (entry.requiresWriteLock && entry.normalizedDir && this.dirLocks.has(entry.normalizedDir)) {
        const holder = this.dirLocks.get(entry.normalizedDir);
        this.updateQueueReason(entry.runId, `同目录写任务错峰排队（等待 ${holder}）`);
        idx += 1;
        continue;
      }

      // Acquire slot and dispatch
      this.queue.splice(idx, 1);
      if (entry.requiresWriteLock && entry.normalizedDir) {
        this.dirLocks.set(entry.normalizedDir, entry.runId);
      }
      this.active.set(entry.runId, {
        runId: entry.runId,
        engineKey: entry.engineKey,
        lockedDir: entry.requiresWriteLock ? entry.normalizedDir : null,
      });

      const prep = startDagWorkflow(this.repo, this.engines, this.vault, entry.input, this.emit);
      if (!prep.ok || !prep.completion) {
        // Release slot immediately and mark failed
        this.releaseSlot(entry.runId);
        const existing = this.repo.getRun(entry.runId);
        if (existing) {
          existing.status = 'failed';
          existing.finishedAt = new Date().toISOString();
          existing.queueReason = prep.error || '无法启动任务';
          this.repo.saveRun(existing);
          this.emit('run:end', existing);
        }
        continue;
      }

      launchedAny = true;
      void prep.completion.finally(() => {
        this.releaseSlot(entry.runId);
        this.drain();
      });
    }

    if (launchedAny || this.queue.length >= 0) {
      this.emit('queue:update', this.getSnapshot());
    }
  }

  private updateQueueReason(runId: string, reason: string): void {
    const rec = this.repo.getRun(runId);
    if (!rec || rec.status !== 'queued' || rec.queueReason === reason) return;
    rec.queueReason = reason;
    this.repo.saveRun(rec);
  }

  private releaseSlot(runId: string): void {
    const slot = this.active.get(runId);
    if (!slot) return;
    this.active.delete(runId);
    if (slot.lockedDir && this.dirLocks.get(slot.lockedDir) === runId) {
      this.dirLocks.delete(slot.lockedDir);
    }
  }

  pause(): MissionQueueSnapshot {
    this.paused = true;
    const snap = this.getSnapshot();
    this.emit('queue:update', snap);
    return snap;
  }

  resume(): MissionQueueSnapshot {
    this.paused = false;
    this.drain();
    return this.getSnapshot();
  }

  cancelQueued(runId: string): boolean {
    const idx = this.queue.findIndex((q) => q.runId === runId);
    if (idx === -1) return false;
    this.queue.splice(idx, 1);
    const run = this.repo.getRun(runId);
    if (run) {
      run.status = 'aborted';
      run.finishedAt = new Date().toISOString();
      run.queueReason = '已从队列取消';
      this.repo.saveRun(run);
      this.emit('run:end', run);
    }
    this.emit('queue:update', this.getSnapshot());
    return true;
  }

  prioritize(runId: string): boolean {
    const entry = this.queue.find((q) => q.runId === runId);
    if (!entry) return false;
    const maxP = this.queue.reduce((acc, q) => Math.max(acc, q.priority), 0);
    entry.priority = maxP + 10;
    this.sortQueue();
    const run = this.repo.getRun(runId);
    if (run) {
      run.priority = entry.priority;
      this.repo.saveRun(run);
    }
    this.emit('queue:update', this.getSnapshot());
    return true;
  }

  getSnapshot(): MissionQueueSnapshot {
    const devices = this.repo
      .listDeviceEngines()
      .filter((d) => d.enabled !== false && d.engine !== 'deterministic');

    const engineSlots: EngineSlotStatus[] = devices.map((d) => ({
      engine: d.engine,
      displayName: d.displayName,
      active: this.getActiveCountForEngine(d.engine),
      maxConcurrency: Math.max(1, Number(d.maxConcurrency || 2)),
    }));

    return {
      paused: this.paused,
      queuedCount: this.queue.length,
      runningCount: this.active.size,
      engineSlots,
      lockedDirectories: [...this.dirLocks.entries()].map(([dir, runId]) => ({ dir, runId })),
    };
  }

  async decomposeGoal(params: {
    goal: string;
    targetRepo?: string;
    maxTasks?: number;
    dryRun?: boolean;
  }): Promise<DecomposedSubtaskDraft[]> {
    const goal = (params.goal || '').trim();
    if (goal.length < 4) {
      throw new AppError('VALIDATION_ERROR', '请先输入至少 4 个字符的大目标描述', 400);
    }
    const maxTasks = Math.max(2, Math.min(20, Number(params.maxTasks || 6)));

    if (params.dryRun) {
      const lines = goal
        .split(/\r?\n|[；;]/)
        .map((s) => s.trim())
        .filter((s) => s.length >= 2);
      if (lines.length >= 2) {
        return lines.slice(0, maxTasks).map((line, i) => ({
          title: `子任务 ${i + 1}`,
          requirement: line,
          targetRepo: params.targetRepo || '',
        }));
      }
      return [
        { title: '调研与方案梳理', requirement: `针对目标「${goal}」调研现状代码并输出可执行改动清单`, targetRepo: params.targetRepo || '' },
        { title: '核心逻辑实现', requirement: `针对目标「${goal}」完成核心代码实现并确保编译通过`, targetRepo: params.targetRepo || '' },
        { title: '测试与回归验证', requirement: `针对目标「${goal}」补充单元测试并验证边界场景`, targetRepo: params.targetRepo || '' },
      ];
    }

    const resolved = await this.engines.resolveExecutionEngine('primary', this.repo);
    const prompt = [
      '请将以下大目标拆解为若干个尽量互相独立、可并发/分批执行的子任务。',
      `大目标：${goal}`,
      params.targetRepo ? `默认目标目录：${params.targetRepo}` : '',
      `最多拆解 ${maxTasks} 条。`,
      '请严格只返回一个 JSON 数组（不要输出多余解释），格式如下：',
      '[{"title":"简短标题","requirement":"清晰、可直接执行的子任务指令"}]',
    ]
      .filter(Boolean)
      .join('\n\n');

    const res = await this.engines.execute(
      {
        engine: resolved.engine,
        model: resolved.config.defaultModel || 'default',
        effort: 'medium',
        sandbox: 'read-only',
        prompt,
        cwd: params.targetRepo || this.repo.paths.projectRoot,
      },
      {},
      resolved.config,
    );

    const raw = (res.stdout || '').trim();
    const start = raw.indexOf('[');
    const end = raw.lastIndexOf(']');
    if (start !== -1 && end > start) {
      try {
        const parsed = JSON.parse(raw.slice(start, end + 1)) as Array<Record<string, unknown>>;
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed
            .slice(0, maxTasks)
            .map((item, idx) => ({
              title: String(item.title || `子任务 ${idx + 1}`).trim(),
              requirement: String(item.requirement || item.title || '').trim(),
              targetRepo: params.targetRepo || '',
            }))
            .filter((t) => t.requirement.length > 0);
        }
      } catch {
        // fall through to deterministic split
      }
    }

    return [
      {
        title: '核心实现任务',
        requirement: goal,
        targetRepo: params.targetRepo || '',
      },
    ];
  }
}
