import {
  cancelActiveDirectoryPicker,
  pickDirectoryNative,
} from '../../domains/fsService.js';
import { AppError } from '../../storage/repository.js';
import type { AppContext } from '../context.js';
import type { HttpRouter } from '../router.js';

export function registerScheduleAndFsRoutes(router: HttpRouter, ctx: AppContext): void {
  // ---- Local Filesystem Native Directory Picker ----
  router.get('/api/fs/recent', ({ json }) => {
    const recent = ctx.repo.listRecentDirectories(10);
    if (!recent.includes(ctx.repo.paths.projectRoot)) {
      recent.push(ctx.repo.paths.projectRoot);
    }
    json(200, recent);
  });

  router.post('/api/fs/recent', async ({ readJson, json }) => {
    const body = await readJson();
    const dirPath = String(body.path || '').trim();
    if (dirPath) {
      ctx.repo.touchRecentDirectory(dirPath);
    }
    json(200, { ok: true });
  });

  router.post('/api/fs/pick-directory', async ({ readJson, json }) => {
    const body = await readJson();
    const res = await pickDirectoryNative(body.initialPath ? String(body.initialPath) : undefined);
    if (!res.cancelled && res.path) {
      ctx.repo.touchRecentDirectory(res.path);
    }
    json(200, res);
  });

  router.post('/api/fs/pick-directory/cancel', ({ json }) => {
    const cancelled = cancelActiveDirectoryPicker();
    json(200, { ok: true, cancelled });
  });

  // ---- Recurring Workflow Schedules (Daily / Weekly / Interval) ----
  router.get('/api/schedules', ({ json }) => {
    json(200, ctx.repo.listSchedules());
  });

  router.post('/api/schedules', async ({ readJson, json }) => {
    const body = await readJson();
    const created = ctx.scheduler.createOrUpdate(body as any);
    json(201, created);
  });

  router.patch('/api/schedules/:id', async ({ params, readJson, json }) => {
    const existing = ctx.repo.getSchedule(params.id);
    if (!existing) throw new AppError('NOT_FOUND', `未找到定时任务 ${params.id}`, 404);
    const body = await readJson();
    const updated = ctx.scheduler.createOrUpdate({
      ...existing,
      ...(body as any),
      id: params.id,
    });
    json(200, updated);
  });

  router.delete('/api/schedules/:id', ({ params, json }) => {
    const ok = ctx.repo.deleteSchedule(params.id);
    if (!ok) throw new AppError('NOT_FOUND', `未找到定时任务 ${params.id}`, 404);
    json(200, { ok: true, id: params.id });
  });

  router.post('/api/schedules/:id/trigger', async ({ params, readJson, json }) => {
    const body = await readJson();
    const res = ctx.scheduler.triggerSchedule(params.id, {
      executionMode: body.dryRun ? 'dry_run' : 'live',
    });
    if (!res.ok) throw new AppError('VALIDATION_ERROR', res.error || '触发定时任务失败', 400);
    json(202, res);
  });
}
