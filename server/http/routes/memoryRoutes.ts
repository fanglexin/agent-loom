import type { LessonRecord } from '../../../shared/types.js';
import {
  buildDraftFromCorrection,
  enqueueCorrection,
  promoteLessonToHardGate,
  recordLesson,
  refineCorrectionToLesson,
  scanRepoWithHardGates,
  setLessonTier,
} from '../../domains/learningService.js';
import { AppError } from '../../storage/repository.js';
import type { AppContext } from '../context.js';
import type { HttpRouter } from '../router.js';

export function registerMemoryRoutes(router: HttpRouter, ctx: AppContext): void {
  router.get('/api/lessons', ({ url, json }) => {
    const q = url.searchParams.get('q') || '';
    const specialistId = url.searchParams.get('specialistId') || undefined;
    const moduleKey = url.searchParams.get('moduleKey') || undefined;
    const tier = url.searchParams.get('tier') as LessonRecord['tier'] | null;
    if (q.trim()) {
      const results = ctx.repo.searchLessons(q, specialistId, 50);
      json(
        200,
        results.filter((l) => {
          if (tier && l.tier !== tier) return false;
          if (moduleKey && l.moduleKey !== moduleKey) return false;
          return true;
        }),
      );
      return;
    }
    json(200, ctx.repo.listLessons({ specialistId, moduleKey, tier: tier || undefined }));
  });

  router.post('/api/lessons', async ({ readJson, json }) => {
    const body = await readJson();
    const res = recordLesson(ctx.repo, body as any, ctx.vault);
    if (!res.ok) throw new AppError('VALIDATION_ERROR', res.error || '收录失败', 400);
    json(201, res);
  });

  router.patch('/api/lessons/:id', async ({ params, readJson, json }) => {
    const body = await readJson();
    const tier = body.tier as 'draft' | 'soft' | 'archived';
    if (!['draft', 'soft', 'archived'].includes(tier)) {
      throw new AppError('VALIDATION_ERROR', '无效经验层级（draft / soft / archived）', 400);
    }
    const updated = setLessonTier(ctx.repo, params.id, tier, ctx.vault);
    if (!updated) throw new AppError('NOT_FOUND', `未找到经验 ${params.id}`, 404);
    json(200, updated);
  });

  router.post('/api/lessons/:id/promote', async ({ params, readJson, json }) => {
    const body = await readJson();
    const res = promoteLessonToHardGate(
      ctx.repo,
      params.id,
      {
        name: body.name,
        fileGlob: String(body.fileGlob || '**/*.{ts,tsx,js,css,html}'),
        kind: body.kind === 'require_regex' ? 'require_regex' : 'forbid_regex',
        pattern: String(body.pattern || ''),
        severity: body.severity === 'blocking' ? 'blocking' : 'high',
      },
      ctx.vault,
    );
    if (!res.ok) throw new AppError('VALIDATION_ERROR', res.error || '晋升失败', 400);
    json(200, res);
  });

  router.get('/api/hard-gates', ({ json }) => {
    json(200, ctx.repo.listHardGates());
  });

  router.post('/api/hard-gates/scan', async ({ readJson, json }) => {
    const body = await readJson();
    const repoPath = String(body.targetRepo || ctx.repo.paths.projectRoot);
    json(200, scanRepoWithHardGates(ctx.repo, repoPath));
  });

  router.get('/api/corrections', ({ url, json }) => {
    const status = url.searchParams.get('status') as 'pending' | 'refined' | 'dismissed' | null;
    json(200, ctx.repo.listCorrections(status || undefined));
  });

  router.post('/api/corrections', async ({ readJson, json }) => {
    const body = await readJson();
    if (!body.specialistId || !body.rawFeedback || String(body.rawFeedback).trim().length < 4) {
      throw new AppError('VALIDATION_ERROR', '请填写专家与至少 4 个字符的纠错内容', 400);
    }
    const item = enqueueCorrection(ctx.repo, {
      specialistId: String(body.specialistId),
      moduleKey: body.moduleKey ? String(body.moduleKey) : undefined,
      source: body.source || 'dag_node_feedback',
      sourceRefId: String(body.sourceRefId || 'manual'),
      rawFeedback: String(body.rawFeedback),
      contextExcerpt: body.contextExcerpt ? String(body.contextExcerpt) : '',
    });
    ctx.sse.broadcast('correction:created', item);
    json(201, item);
  });

  router.get('/api/corrections/:id/draft', ({ params, json }) => {
    const res = buildDraftFromCorrection(ctx.repo, params.id);
    if (!res.ok) throw new AppError('NOT_FOUND', res.error || '未找到纠错记录', 404);
    json(200, res);
  });

  router.post('/api/corrections/:id/refine', async ({ params, readJson, json }) => {
    const body = await readJson();
    const res = refineCorrectionToLesson(ctx.repo, params.id, body as any, ctx.vault);
    if (!res.ok) throw new AppError('VALIDATION_ERROR', res.error || '总结沉淀失败', 400);
    json(201, res);
  });

  router.patch('/api/corrections/:id', async ({ params, readJson, json }) => {
    const body = await readJson();
    const updated = ctx.repo.updateCorrection(params.id, {
      status: body.status,
      rawFeedback: body.rawFeedback,
    });
    if (!updated) throw new AppError('NOT_FOUND', `未找到纠错记录 ${params.id}`, 404);
    if (body.status === 'dismissed') {
      ctx.repo.markHarnessErrorDismissedByCorrection(params.id);
    }
    json(200, updated);
  });
}
