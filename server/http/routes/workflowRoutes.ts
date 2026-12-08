import fs from 'node:fs';
import path from 'node:path';
import type { DagWorkflow } from '../../../shared/types.js';
import {
  abortActiveRun,
  refineNodeSummaryWithAi,
  resolveRunCheckpoint,
  saveHumanRefinedNodeArtifact,
  startDagWorkflow,
} from '../../domains/workflowService.js';
import { AppError } from '../../storage/repository.js';
import type { AppContext } from '../context.js';
import type { HttpRouter } from '../router.js';

export function registerWorkflowRoutes(router: HttpRouter, ctx: AppContext): void {
  router.get('/api/workflows', ({ json }) => {
    json(200, ctx.repo.listWorkflows());
  });

  router.post('/api/workflows', async ({ readJson, json }) => {
    const body = await readJson();
    const id = String(body.id || `wf-${Date.now().toString(36)}`);
    const created = ctx.repo.upsertWorkflow({
      id,
      name: String(body.name || '自定义专家编排图').trim(),
      description: String(body.description || '').trim(),
      requireHiredOnly: Boolean(body.requireHiredOnly),
      entryMode: body.entryMode === 'direct_role' ? 'direct_role' : 'requirement_composer',
      nodes: Array.isArray(body.nodes) ? body.nodes : [],
      edges: Array.isArray(body.edges) ? body.edges : [],
      updatedAt: new Date().toISOString(),
    });
    json(201, created);
  });

  router.put('/api/workflows/:id', async ({ params, readJson, json }) => {
    const body = await readJson();
    const updated = ctx.repo.upsertWorkflow({
      ...(body as DagWorkflow),
      id: params.id,
      updatedAt: new Date().toISOString(),
    });
    json(200, updated);
  });

  router.delete('/api/workflows/:id', ({ params, json }) => {
    const ok = ctx.repo.deleteWorkflow(params.id);
    if (!ok) throw new AppError('NOT_FOUND', `未找到编排图 ${params.id}`, 404);
    json(200, { ok: true, id: params.id });
  });

  router.get('/api/runs', ({ json }) => {
    json(200, ctx.repo.listRuns(40));
  });

  router.get('/api/workflows/:id/nodes/:nodeId/history', ({ params, url, json }) => {
    const limitParam = Number(url.searchParams.get('limit') || 50);
    const limit = Number.isFinite(limitParam) ? Math.max(1, Math.min(200, limitParam)) : 50;
    const includeDryRunParam = url.searchParams.get('includeDryRun');
    const includeDryRun = includeDryRunParam === null ? true : includeDryRunParam !== '0' && includeDryRunParam !== 'false';
    const specialistId = url.searchParams.get('specialistId') || undefined;
    const items = ctx.repo.listNodeExecutionHistory({
      workflowId: params.id,
      nodeId: params.nodeId,
      specialistId,
      includeDryRun,
      limit,
    });
    json(200, items);
  });

  router.post('/api/runs', async ({ readJson, json }) => {
    const body = await readJson();
    const targetRepo = typeof body.targetRepo === 'string' ? body.targetRepo.trim() : '';
    if (targetRepo) ctx.repo.touchRecentDirectory(targetRepo);
    const prep = startDagWorkflow(
      ctx.repo,
      ctx.engines,
      ctx.vault,
      {
        workflowId: String(body.workflowId || ''),
        requirement: String(body.requirement || '执行当前编排验证'),
        targetRepo,
        mode: body.mode || 'full',
        entryNodeId: body.entryNodeId,
        executionMode: body.executionMode || 'live',
        bypassApprovals: Boolean(body.bypassApprovals),
        seedFromRunId: body.seedFromRunId ? String(body.seedFromRunId) : undefined,
      },
      (event, payload) => ctx.sse.broadcast(event, payload),
    );
    if (!prep.ok || !prep.run) {
      throw new AppError('VALIDATION_ERROR', prep.error || '无法启动运行', 400);
    }
    json(202, prep.run);
  });

  router.post('/api/runs/:id/checkpoint', async ({ params, readJson, json }) => {
    const body = await readJson();
    const action = body.action as 'approve' | 'revise' | 'abort' | 'provide_resources';
    if (!['approve', 'revise', 'abort', 'provide_resources'].includes(action)) {
      throw new AppError(
        'VALIDATION_ERROR',
        '无效把关动作（仅支持 approve / revise / abort / provide_resources）',
        400,
      );
    }
    const res = resolveRunCheckpoint(params.id, {
      action,
      nodeId: body.nodeId ? String(body.nodeId) : undefined,
      rejectTargetNodeId: body.rejectTargetNodeId ? String(body.rejectTargetNodeId) : undefined,
      feedback: body.feedback ? String(body.feedback) : undefined,
      finalContent: body.finalContent !== undefined ? String(body.finalContent) : undefined,
      finalHandoff: body.finalHandoff !== undefined ? String(body.finalHandoff) : undefined,
      humanEditNote: body.humanEditNote ? String(body.humanEditNote) : undefined,
      resourceResponse: body.resourceResponse as Record<string, unknown> | undefined,
      useDefaultAssumptions: Boolean(body.useDefaultAssumptions),
    });
    if (!res.ok) throw new AppError('CONFLICT', res.error || '无法提交把关决策', 409);
    json(200, { ok: true });
  });

  router.post('/api/runs/:id/abort', ({ params, json }) => {
    const ok = abortActiveRun(params.id);
    json(200, { ok });
  });

  // v3.1: Human artifact refinement & AI summary helper
  router.put('/api/runs/:id/nodes/:nodeId/artifact', async ({ params, readJson, json }) => {
    const body = await readJson();
    const res = saveHumanRefinedNodeArtifact(ctx.repo, ctx.vault, {
      runId: params.id,
      nodeId: params.nodeId,
      finalContent: String(body.finalContent || ''),
      finalHandoff: body.finalHandoff !== undefined ? String(body.finalHandoff) : undefined,
      humanEditNote: body.humanEditNote ? String(body.humanEditNote) : undefined,
      emit: (ev, data) => ctx.sse.broadcast(ev, data),
    });
    json(200, res);
  });

  router.post('/api/runs/:id/nodes/:nodeId/refine-summary', async ({ params, readJson, json }) => {
    const body = await readJson();
    const res = await refineNodeSummaryWithAi(ctx.repo, ctx.engines, {
      runId: params.id,
      nodeId: params.nodeId,
      note: String(body.note || ''),
      dryRun: Boolean(body.dryRun),
    });
    json(200, res);
  });

  router.get('/api/runs/:id/artifact', ({ params, url, json }) => {
    const run = ctx.repo.getRun(params.id);
    if (!run) throw new AppError('NOT_FOUND', `未找到运行记录 ${params.id}`, 404);
    const nodeId = url.searchParams.get('nodeId') || '';
    const nodeRec = run.nodes[nodeId];
    if (!nodeRec) throw new AppError('NOT_FOUND', '未找到节点执行记录', 404);

    let content = nodeRec.outputPreview || '';
    if (nodeRec.artifactPath && fs.existsSync(nodeRec.artifactPath)) {
      const resolved = path.resolve(nodeRec.artifactPath);
      if (!resolved.startsWith(path.resolve(run.artifactsDir))) {
        throw new AppError('PROTECTED_RESOURCE', '禁止越权读取目录外文件', 403);
      }
      content = fs.readFileSync(resolved, 'utf-8');
    }

    const rawPath = path.join(run.artifactsDir, `${nodeId}.raw.md`);
    const rawContent = fs.existsSync(rawPath) ? fs.readFileSync(rawPath, 'utf-8') : nodeRec.rawOutput || content;

    json(200, {
      nodeId,
      content,
      rawContent,
      handoff: nodeRec.finalHandoff || '',
      humanEdited: Boolean(nodeRec.humanEdited),
      humanEditNote: nodeRec.humanEditNote || '',
      artifactId: nodeRec.artifactId || null,
    });
  });
}
