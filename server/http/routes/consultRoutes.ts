import type { SandboxMode } from '../../../shared/types.js';
import { askConsultSpecialist, createConsultSession } from '../../domains/consultService.js';
import { AppError } from '../../storage/repository.js';
import type { AppContext } from '../context.js';
import type { HttpRouter } from '../router.js';

export function registerConsultAndArtifactRoutes(router: HttpRouter, ctx: AppContext): void {
  // ---- Direct Consult Multi-Turn Drawer ----
  router.get('/api/consult/sessions', ({ url, json }) => {
    const specialistId = url.searchParams.get('specialistId') || undefined;
    json(200, ctx.repo.listConsultSessions(specialistId));
  });

  router.post('/api/consult/sessions', async ({ readJson, json }) => {
    const body = await readJson();
    if (!body.specialistId) {
      throw new AppError('VALIDATION_ERROR', '请指定要提问的专家 specialistId', 400);
    }
    const created = createConsultSession(ctx.repo, {
      specialistId: String(body.specialistId),
      title: body.title ? String(body.title) : undefined,
      targetRepo: body.targetRepo ? String(body.targetRepo) : undefined,
      sandbox: (body.sandbox as SandboxMode | undefined) || 'read-only',
      moduleKey: body.moduleKey ? String(body.moduleKey) : undefined,
    });
    json(201, created);
  });

  router.get('/api/consult/sessions/:id', ({ params, json }) => {
    const session = ctx.repo.getConsultSession(params.id);
    if (!session) throw new AppError('NOT_FOUND', `未找到会话 ${params.id}`, 404);
    json(200, session);
  });

  router.patch('/api/consult/sessions/:id', async ({ params, readJson, json }) => {
    const body = await readJson();
    const updated = ctx.repo.updateConsultSession(params.id, {
      title: body.title !== undefined ? String(body.title) : undefined,
      targetRepo: body.targetRepo !== undefined ? String(body.targetRepo) : undefined,
      sandbox: body.sandbox as SandboxMode | undefined,
      moduleKey: body.moduleKey !== undefined ? String(body.moduleKey) : undefined,
    });
    if (!updated) throw new AppError('NOT_FOUND', `未找到会话 ${params.id}`, 404);
    json(200, updated);
  });

  router.delete('/api/consult/sessions/:id', ({ params, json }) => {
    const ok = ctx.repo.deleteConsultSession(params.id);
    if (!ok) throw new AppError('NOT_FOUND', `未找到会话 ${params.id}`, 404);
    json(200, { ok: true, id: params.id });
  });

  router.post('/api/consult/sessions/:id/messages', async ({ params, readJson, json }) => {
    const body = await readJson();
    const res = await askConsultSpecialist(ctx.repo, ctx.engines, ctx.vault, {
      sessionId: params.id,
      content: String(body.content || ''),
      role: 'user',
      dryRun: Boolean(body.dryRun),
      emit: (ev, data) => ctx.sse.broadcast(ev, data),
    });
    json(200, res);
  });

  router.post('/api/consult/sessions/:id/resources', async ({ params, readJson, json }) => {
    const body = await readJson();
    const useDefaults = Boolean(body.useDefaultAssumptions);
    const resourceResponse = (body.resourceResponse || {}) as Record<string, unknown>;
    const summaryText = useDefaults
      ? `用户选择按默认假设直接继续完成交付。${body.note ? `\n补充说明：${body.note}` : ''}`
      : `已补充外部资源：\n\`\`\`json\n${JSON.stringify(resourceResponse, null, 2)}\n\`\`\`${body.note ? `\n补充说明：${body.note}` : ''}`;

    const res = await askConsultSpecialist(ctx.repo, ctx.engines, ctx.vault, {
      sessionId: params.id,
      content: summaryText,
      role: 'resource_submission',
      resourceResponse,
      dryRun: Boolean(body.dryRun),
      emit: (ev, data) => ctx.sse.broadcast(ev, data),
    });
    json(200, res);
  });

  // ---- Permanent Specialist Final Deliverables Archive ----
  router.get('/api/artifacts', ({ url, json }) => {
    const specialistId = url.searchParams.get('specialistId') || undefined;
    const moduleKey = url.searchParams.get('moduleKey') || undefined;
    const source = url.searchParams.get('source') as any;
    const humanEditedParam = url.searchParams.get('humanEdited');
    const q = url.searchParams.get('q') || undefined;
    const limit = Number(url.searchParams.get('limit') || 50);
    json(
      200,
      ctx.repo.listArtifacts({
        specialistId,
        moduleKey,
        source: source || undefined,
        humanEdited: humanEditedParam === null ? undefined : humanEditedParam === 'true',
        q,
        limit,
      }),
    );
  });

  router.get('/api/artifacts/counts', ({ json }) => {
    json(200, ctx.repo.countArtifactsBySpecialist());
  });

  router.get('/api/artifacts/:id', ({ params, json }) => {
    const item = ctx.repo.getArtifact(params.id);
    if (!item) throw new AppError('NOT_FOUND', `未找到产物 ${params.id}`, 404);
    json(200, item);
  });
}
