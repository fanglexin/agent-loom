import http from 'node:http';
import path from 'node:path';
import { BotService } from './domains/botService.js';
import { WorkflowScheduler } from './domains/schedulerService.js';
import { TaskQueueService } from './domains/taskQueueService.js';
import { EngineRegistry } from './engines/registry.js';
import type { AppContext } from './http/context.js';
import { HttpRouter, sendJson } from './http/router.js';
import { registerBotRoutes } from './http/routes/botRoutes.js';
import { registerConsultAndArtifactRoutes } from './http/routes/consultRoutes.js';
import { registerMemoryRoutes } from './http/routes/memoryRoutes.js';
import { registerMissionRoutes } from './http/routes/missionRoutes.js';
import { registerScheduleAndFsRoutes } from './http/routes/scheduleRoutes.js';
import { registerSpecialistRoutes } from './http/routes/specialistRoutes.js';
import { registerSystemRoutes } from './http/routes/systemRoutes.js';
import { registerWorkflowRoutes } from './http/routes/workflowRoutes.js';
import { SseHub } from './http/sseHub.js';
import { serveStaticDist } from './http/staticFiles.js';
import { ArchiveVault } from './storage/archiveVault.js';
import { migrateLegacyJsonIfNeeded } from './storage/migrateFromJson.js';
import { SqliteGuildRepository } from './storage/sqliteRepository.js';

const PORT = Number(process.env.PORT || 4310);

export function createGuildServer(customDataDir?: string): {
  server: http.Server;
  ctx: AppContext;
} {
  const repo = new SqliteGuildRepository(customDataDir);
  const vault = new ArchiveVault(repo.paths.archivesDir);
  const migration = migrateLegacyJsonIfNeeded(repo, vault);
  if (!migration.skipped) {
    console.log(
      `[agentloom] Lossless SQLite migration complete: ${migration.specialistsImported} specialists, ${migration.attemptsImported} interview attempts, ${migration.workflowsImported} workflows, ${migration.lessonsImported} lessons, ${migration.hardGatesImported} hard gates.`,
    );
  }

  const engines = new EngineRegistry();
  const sse = new SseHub();
  const emitEvent = (ev: string, payload: unknown) => sse.broadcast(ev, payload);
  const scheduler = new WorkflowScheduler(repo, engines, vault, emitEvent);
  const taskQueue = new TaskQueueService(repo, engines, vault, emitEvent);
  const bots = new BotService(repo, engines, emitEvent);
  const ctx: AppContext = { repo, engines, vault, sse, scheduler, taskQueue, bots };

  const router = new HttpRouter();
  registerSystemRoutes(router, ctx);
  registerSpecialistRoutes(router, ctx);
  registerWorkflowRoutes(router, ctx);
  registerMemoryRoutes(router, ctx);
  registerConsultAndArtifactRoutes(router, ctx);
  registerScheduleAndFsRoutes(router, ctx);
  registerMissionRoutes(router, ctx);
  registerBotRoutes(router, ctx);

  const distDir = path.join(repo.paths.projectRoot, 'dist');

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
      });
      res.end();
      return;
    }

    if (url.pathname.startsWith('/api/')) {
      const handled = await router.dispatch(req, res, url);
      if (!handled) sendJson(res, 404, { error: `Unknown API route: ${req.method} ${url.pathname}` });
      return;
    }

    if (!serveStaticDist(distDir, url.pathname, res)) {
      sendJson(res, 404, { error: 'Frontend dist/ not built yet. Run `pnpm build` or `pnpm dev`.' });
    }
  });

  return { server, ctx };
}

const isDirectRun =
  process.env.AGENTLOOM_RUNNER === '1' ||
  process.env.WORTHYHALL_RUNNER === '1' ||
  process.env.AGENT_GUILD_RUNNER === '1' ||
  Boolean(
    process.argv[1] &&
      (path.resolve(process.argv[1]).toLowerCase().includes(path.join('server', 'index.ts').toLowerCase()) ||
        path.basename(process.argv[1]).toLowerCase() === 'runner.mjs'),
  );

if (isDirectRun) {
  const { server, ctx } = createGuildServer();
  ctx.scheduler.start(30_000);
  void ctx.bots.startAllEnabled();
  server.listen(PORT, '127.0.0.1', () => {
    console.log(`[agentloom] Runner & Studio v3.2 listening on http://127.0.0.1:${PORT}`);
    console.log(`[agentloom] Permanent SQLite DB: ${ctx.repo.paths.dbPath}`);
    console.log(`[agentloom] Permanent Archives:  ${ctx.repo.paths.archivesDir}`);
  });
}
