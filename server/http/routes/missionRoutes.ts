import type { PromptMode, VerificationConfig } from '../../../shared/types.js';
import { normalizeVerificationConfig } from '../../domains/harnessService.js';
import type { EnqueueMissionInput } from '../../domains/taskQueueService.js';
import { AppError } from '../../storage/repository.js';
import type { AppContext } from '../context.js';
import type { HttpRouter } from '../router.js';

export function registerMissionRoutes(router: HttpRouter, ctx: AppContext): void {
  router.get('/api/missions/queue', ({ json }) => {
    json(200, ctx.taskQueue.getSnapshot());
  });

  router.post('/api/missions/queue/pause', ({ json }) => {
    json(200, ctx.taskQueue.pause());
  });

  router.post('/api/missions/queue/resume', ({ json }) => {
    json(200, ctx.taskQueue.resume());
  });

  router.post('/api/missions/dispatch', async ({ readJson, json }) => {
    const body = await readJson();
    const run = ctx.taskQueue.enqueue({
      workflowId: body.workflowId ? String(body.workflowId) : undefined,
      specialistId: body.specialistId ? String(body.specialistId) : undefined,
      title: body.title ? String(body.title) : undefined,
      requirement: String(body.requirement || ''),
      targetRepo: typeof body.targetRepo === 'string' ? body.targetRepo.trim() : '',
      executionMode: body.executionMode === 'dry_run' ? 'dry_run' : 'live',
      promptMode: body.promptMode === 'structured' ? 'structured' : 'native',
      verification: body.verification as Partial<VerificationConfig> | undefined,
      bypassApprovals: body.bypassApprovals !== false,
      priority: body.priority !== undefined ? Number(body.priority) : 0,
    });
    json(202, run);
  });

  router.post('/api/missions/batch', async ({ readJson, json }) => {
    const body = await readJson();
    const rawItems = Array.isArray(body.items) ? (body.items as Array<Record<string, unknown>>) : [];
    const items: EnqueueMissionInput[] = rawItems.map((it) => ({
      workflowId: it.workflowId ? String(it.workflowId) : undefined,
      specialistId: it.specialistId ? String(it.specialistId) : (body.specialistId ? String(body.specialistId) : undefined),
      title: it.title ? String(it.title) : undefined,
      requirement: String(it.requirement || ''),
      targetRepo: typeof it.targetRepo === 'string'
        ? it.targetRepo.trim()
        : typeof body.targetRepo === 'string'
          ? body.targetRepo.trim()
          : '',
      executionMode: (it.executionMode || body.executionMode) === 'dry_run' ? 'dry_run' : 'live',
      promptMode: (it.promptMode || body.promptMode) === 'structured' ? 'structured' : 'native',
      verification: (it.verification || body.verification) as Partial<VerificationConfig> | undefined,
      bypassApprovals: it.bypassApprovals !== undefined ? Boolean(it.bypassApprovals) : body.bypassApprovals !== false,
      priority: it.priority !== undefined ? Number(it.priority) : 0,
    }));
    const res = ctx.taskQueue.enqueueBatch(items);
    json(202, res);
  });

  router.post('/api/missions/decompose', async ({ readJson, json }) => {
    const body = await readJson();
    const subtasks = await ctx.taskQueue.decomposeGoal({
      goal: String(body.goal || ''),
      targetRepo: typeof body.targetRepo === 'string' ? body.targetRepo.trim() : undefined,
      maxTasks: body.maxTasks !== undefined ? Number(body.maxTasks) : 6,
      dryRun: Boolean(body.dryRun),
    });
    json(200, { subtasks });
  });

  router.post('/api/runs/:id/cancel-queue', ({ params, json }) => {
    const ok = ctx.taskQueue.cancelQueued(params.id);
    if (!ok) throw new AppError('CONFLICT', `运行 ${params.id} 不在排队中，无法取消排队`, 409);
    json(200, { ok: true, id: params.id });
  });

  router.post('/api/runs/:id/prioritize', ({ params, json }) => {
    const ok = ctx.taskQueue.prioritize(params.id);
    if (!ok) throw new AppError('CONFLICT', `运行 ${params.id} 不在排队中`, 409);
    json(200, { ok: true, id: params.id });
  });

  router.get('/api/missions/runs', ({ url, json }) => {
    const limitParam = Number(url.searchParams.get('limit') || 20);
    const limit = Number.isFinite(limitParam) ? Math.max(1, Math.min(200, limitParam)) : 20;
    const offsetParam = Number(url.searchParams.get('offset') || 0);
    const offset = Number.isFinite(offsetParam) ? Math.max(0, offsetParam) : 0;
    const workflowId = url.searchParams.get('workflowId') || undefined;
    const q = url.searchParams.get('q') || undefined;
    const status = url.searchParams.get('status') || undefined;
    const archivedParam = url.searchParams.get('archived');
    const archived =
      archivedParam === 'only' || archivedParam === 'all' || archivedParam === 'exclude'
        ? archivedParam
        : 'exclude';
    const includeDryRunParam = url.searchParams.get('includeDryRun');
    const includeDryRun =
      includeDryRunParam === null
        ? true
        : includeDryRunParam !== '0' && includeDryRunParam !== 'false';
    json(200, ctx.repo.listRunsPaged({ workflowId, q, status, includeDryRun, archived, limit, offset }));
  });

  router.post('/api/runs/:id/archive', async ({ params, readJson, json }) => {
    const body = (await readJson().catch(() => ({}))) as Record<string, unknown>;
    const archived = body.archived !== false;
    const existing = ctx.repo.getRun(params.id);
    if (!existing) {
      throw new AppError('NOT_FOUND', `运行记录 ${params.id} 不存在`, 404);
    }
    if (archived && ['queued', 'running', 'verifying', 'waiting_approval', 'waiting_input'].includes(existing.status)) {
      throw new AppError('CONFLICT', `当前状态（${existing.status}）的任务尚未结束，无法归档`, 409);
    }
    const updated = ctx.repo.setRunArchived(params.id, archived);
    json(200, updated);
  });

  router.post('/api/missions/archive-completed', async ({ readJson, json }) => {
    const body = (await readJson().catch(() => ({}))) as Record<string, unknown>;
    const allowed = new Set(['passed', 'failed', 'degraded', 'aborted']);
    const rawStatuses = Array.isArray(body.statuses) ? body.statuses.map(String) : ['passed'];
    const statuses = rawStatuses.filter((s) => allowed.has(s)) as Array<'passed' | 'failed' | 'degraded' | 'aborted'>;
    if (statuses.length === 0) {
      throw new AppError('VALIDATION_ERROR', '没有有效的可归档状态', 400);
    }
    const archivedCount = ctx.repo.archiveRunsByStatus(statuses);
    json(200, { ok: true, archivedCount });
  });

  router.post('/api/runs/:id/retry', ({ params, json }) => {
    const existing = ctx.repo.getRun(params.id);
    if (!existing) {
      throw new AppError('NOT_FOUND', `运行记录 ${params.id} 不存在`, 404);
    }
    if (['queued', 'running', 'verifying', 'waiting_approval', 'waiting_input'].includes(existing.status)) {
      throw new AppError('CONFLICT', `当前状态（${existing.status}）的任务仍在活跃中，无法重复入队`, 409);
    }
    const newRun = ctx.taskQueue.enqueue({
      workflowId: existing.workflowId,
      requirement: existing.requirement,
      targetRepo: existing.targetRepo,
      executionMode: existing.executionMode,
      promptMode: existing.promptMode,
      verification: existing.verification,
      priority: existing.priority,
    });
    json(202, newRun);
  });

  // Per-project verification harness profile
  router.get('/api/projects/verification-profile', ({ url, json }) => {
    const projectRepo = url.searchParams.get('projectRepo') || '';
    if (!projectRepo.trim()) {
      json(200, ctx.repo.listProjectVerificationProfiles());
      return;
    }
    const profile = ctx.repo.getProjectVerificationProfile(projectRepo);
    json(200, profile || null);
  });

  router.put('/api/projects/verification-profile', async ({ readJson, json }) => {
    const body = await readJson();
    const projectRepo = String(body.projectRepo || '').trim();
    if (!projectRepo) {
      throw new AppError('VALIDATION_ERROR', '请指定项目目录 projectRepo', 400);
    }
    const normalized = normalizeVerificationConfig(body.verification as Partial<VerificationConfig>) || {
      enabled: false,
      commands: [],
      runHardGates: false,
      maxAutoFixRounds: 3,
      commandTimeoutSec: 120,
    };
    const saved = ctx.repo.saveProjectVerificationProfile({
      projectRepo,
      verification: normalized,
      defaultPromptMode: (body.defaultPromptMode === 'structured' ? 'structured' : 'native') as PromptMode,
      updatedAt: new Date().toISOString(),
    });
    json(200, saved);
  });

  router.get('/api/harness/error-stats', ({ url, json }) => {
    const projectRepo = url.searchParams.get('projectRepo') || undefined;
    const limit = Number(url.searchParams.get('limit') || 50);
    json(200, ctx.repo.listHarnessErrorStats(projectRepo, limit));
  });
}
