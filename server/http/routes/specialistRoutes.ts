import type { EngineType } from '../../../shared/types.js';
import {
  decideSpecialistInterviewSmart,
  evaluateAttemptWithChief,
  generateInterviewCaseWithChief,
  runHeadToHeadPK,
  runSpecialistInterview,
} from '../../domains/interviewService.js';
import { generateRoleDraft } from '../../domains/roleGeneratorService.js';
import {
  cloneSpecialistVariant,
  directHireSpecialist,
  recruitNewSpecialist,
  removeSpecialistRole,
  updateSpecialistProfile,
} from '../../domains/specialistService.js';
import {
  commitInterviewSynthesis,
  previewInterviewSynthesis,
} from '../../domains/synthesisService.js';
import { AppError } from '../../storage/repository.js';
import type { AppContext } from '../context.js';
import type { HttpRouter } from '../router.js';

export function registerSpecialistRoutes(router: HttpRouter, ctx: AppContext): void {
  router.get('/api/specialists', ({ json }) => {
    json(200, ctx.repo.listSpecialists());
  });

  // One-sentence quick role generator (uses Primary Agent or optional override engine)
  router.post('/api/specialists/generate', async ({ readJson, json }) => {
    const body = await readJson();
    const res = await generateRoleDraft(ctx.repo, ctx.engines, {
      idea: String(body.idea || ''),
      dryRun: Boolean(body.dryRun),
      engine: body.engine ? (String(body.engine) as EngineType) : undefined,
    });
    if (!res.ok) throw new AppError('VALIDATION_ERROR', res.error || '生成角色草案失败', 400);
    json(200, res);
  });

  // v3.1: Interview synthesis / fusion preview & commit
  router.post('/api/specialists/synthesize/preview', async ({ readJson, json }) => {
    const body = await readJson();
    const preview = await previewInterviewSynthesis(ctx.repo, ctx.engines, {
      sourceAttemptIds: Array.isArray(body.sourceAttemptIds) ? body.sourceAttemptIds.map(String) : [],
      instruction: String(body.instruction || ''),
      dryRun: Boolean(body.dryRun),
    });
    json(200, preview);
  });

  router.post('/api/specialists/synthesize/commit', async ({ readJson, json }) => {
    const body = await readJson();
    const result = commitInterviewSynthesis(ctx.repo, ctx.vault, body as any);
    json(201, result);
  });

  router.post('/api/specialists', async ({ readJson, json }) => {
    const body = await readJson();
    const res = recruitNewSpecialist(ctx.repo, body as any, ctx.vault);
    if (!res.ok) throw new AppError('VALIDATION_ERROR', res.error || '创建失败', 400);
    json(201, res.specialist);
  });

  router.patch('/api/specialists/:id', async ({ params, readJson, json }) => {
    const body = await readJson();
    const updated = updateSpecialistProfile(ctx.repo, params.id, body, ctx.vault);
    json(200, updated);
  });

  router.post('/api/specialists/:id/direct-hire', async ({ params, readJson, json }) => {
    const body = await readJson();
    const res = directHireSpecialist(
      ctx.repo,
      params.id,
      {
        engine: body.engine as EngineType | undefined,
        model: typeof body.model === 'string' ? body.model : undefined,
        note: typeof body.note === 'string' ? body.note : undefined,
      },
      ctx.vault,
    );
    if (!res.ok) throw new AppError('VALIDATION_ERROR', res.error || '直接录用失败', 400);
    json(200, res);
  });

  router.post('/api/specialists/:id/clone', async ({ params, readJson, json }) => {
    const body = await readJson();
    const res = cloneSpecialistVariant(ctx.repo, params.id, body as any, ctx.vault);
    if (!res.ok) throw new AppError('VALIDATION_ERROR', res.error || '克隆失败', 400);
    json(201, res.specialist);
  });

  router.delete('/api/specialists/:id', ({ params, json }) => {
    const res = removeSpecialistRole(ctx.repo, params.id);
    if (!res.ok) throw new AppError('PROTECTED_RESOURCE', res.error || '删除失败', 400);
    json(200, res);
  });

  router.post('/api/specialists/:id/interview', async ({ params, readJson, json }) => {
    const body = await readJson();
    const res = await runSpecialistInterview(
      ctx.repo,
      ctx.engines,
      params.id,
      {
        caseId: body.caseId,
        customPrompt: body.customPrompt,
        overrideEngine: body.overrideEngine as EngineType | undefined,
        overrideModel: body.overrideModel,
        cwd: body.cwd || ctx.repo.paths.projectRoot,
        dryRun: Boolean(body.dryRun),
        emit: (ev, data) => ctx.sse.broadcast(ev, data),
      },
      ctx.vault,
    );
    if (!res.ok) throw new AppError('VALIDATION_ERROR', res.error || '面试失败', 400);
    json(200, res);
  });

  router.post('/api/specialists/:id/pk', async ({ params, readJson, json }) => {
    const body = await readJson();
    const enginesList = Array.isArray(body.engines)
      ? (body.engines.map(String).filter(Boolean) as EngineType[])
      : undefined;
    const res = await runHeadToHeadPK(
      ctx.repo,
      ctx.engines,
      params.id,
      {
        caseId: body.caseId,
        customPrompt: body.customPrompt,
        engines: enginesList,
        engineA: body.engineA ? (String(body.engineA) as EngineType) : undefined,
        engineB: body.engineB ? (String(body.engineB) as EngineType) : undefined,
        cwd: body.cwd || ctx.repo.paths.projectRoot,
        dryRun: Boolean(body.dryRun),
        emit: (ev, data) => ctx.sse.broadcast(ev, data),
      },
      ctx.vault,
    );
    if (!res.ok) throw new AppError('VALIDATION_ERROR', res.error || 'PK 失败', 400);
    json(200, res);
  });

  router.post('/api/specialists/:id/decide', async ({ params, readJson, json }) => {
    const body = await readJson();
    const res = await decideSpecialistInterviewSmart(
      ctx.repo,
      ctx.engines,
      params.id,
      {
        attemptId: String(body.attemptId || ''),
        decision: body.decision,
        score: Number(body.score ?? 80),
        reviewerNotes: String(body.reviewerNotes || ''),
        switchEngine: body.switchEngine,
        switchModel: body.switchModel,
        dryRun: Boolean(body.dryRun),
        cwd: body.cwd || ctx.repo.paths.projectRoot,
      },
      ctx.vault,
    );
    if (!res.ok) throw new AppError('VALIDATION_ERROR', res.error || '裁决失败', 400);
    if (res.correction) {
      ctx.sse.broadcast('correction:created', res.correction);
    }
    json(200, res);
  });

  router.post('/api/specialists/:id/chief-case', async ({ params, readJson, json }) => {
    const body = await readJson();
    const res = await generateInterviewCaseWithChief(ctx.repo, ctx.engines, {
      specialistId: params.id,
      focusTopic: String(body.focusTopic || ''),
      difficulty: body.difficulty || 'staff',
      cwd: body.cwd || ctx.repo.paths.projectRoot,
      dryRun: Boolean(body.dryRun),
    });
    if (!res.ok) throw new AppError('VALIDATION_ERROR', res.error || '出题失败', 400);
    json(200, res);
  });

  router.post('/api/specialists/:id/chief-eval', async ({ params, readJson, json }) => {
    const body = await readJson();
    const res = await evaluateAttemptWithChief(
      ctx.repo,
      ctx.engines,
      {
        specialistId: params.id,
        attemptId: String(body.attemptId || ''),
        cwd: body.cwd || ctx.repo.paths.projectRoot,
        dryRun: Boolean(body.dryRun),
      },
      ctx.vault,
    );
    if (!res.ok) throw new AppError('VALIDATION_ERROR', res.error || '初评失败', 400);
    json(200, res);
  });
}
