import type { EngineType } from '../../../shared/types.js';
import { discoverInstalledSkills } from '../../domains/skillsCatalog.js';
import { AppError } from '../../storage/repository.js';
import type { AppContext } from '../context.js';
import type { HttpRouter } from '../router.js';

const VALID_ENGINES: EngineType[] = ['antigravity', 'codex', 'ocr', 'deterministic'];

export function registerSystemRoutes(router: HttpRouter, ctx: AppContext): void {
  router.get('/api/events', ({ req, res }) => {
    ctx.sse.subscribe(req, res);
  });

  router.get('/api/toolchain', async ({ json }) => {
    const configs = ctx.repo.listDeviceEngines();
    const status = await ctx.engines.probeToolchain(configs);
    json(200, status);
  });

  router.get('/api/storage', ({ json }) => {
    json(200, ctx.repo.getStorageInfo());
  });

  router.get('/api/skills', ({ json }) => {
    json(200, discoverInstalledSkills());
  });

  router.get('/api/engines', ({ json }) => {
    json(200, ctx.repo.listDeviceEngines());
  });

  router.patch('/api/engines/:engine', async ({ params, readJson, json }) => {
    const eng = params.engine as EngineType;
    if (!VALID_ENGINES.includes(eng)) {
      throw new AppError('VALIDATION_ERROR', `未知引擎标识：${params.engine}`, 400);
    }
    const existing = ctx.repo.getDeviceEngine(eng);
    if (!existing) {
      throw new AppError('NOT_FOUND', `未找到设备引擎配置：${eng}`, 404);
    }
    const body = await readJson();
    const updated = ctx.repo.upsertDeviceEngine({
      ...existing,
      displayName: body.displayName ? String(body.displayName).trim() : existing.displayName,
      binaryOverride:
        body.binaryOverride !== undefined ? String(body.binaryOverride).trim() || undefined : existing.binaryOverride,
      defaultModel: body.defaultModel ? String(body.defaultModel).trim() : existing.defaultModel,
      defaultTimeoutSec:
        body.defaultTimeoutSec !== undefined
          ? Math.max(15, Number(body.defaultTimeoutSec) || existing.defaultTimeoutSec)
          : existing.defaultTimeoutSec,
      maxConcurrency:
        body.maxConcurrency !== undefined
          ? Math.max(1, Math.min(8, Number(body.maxConcurrency) || existing.maxConcurrency))
          : existing.maxConcurrency,
      notes: body.notes !== undefined ? String(body.notes) : existing.notes,
    });
    json(200, updated);
  });
}
