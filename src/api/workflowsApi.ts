import type {
  DagWorkflow,
  NodeExecutionHistoryItem,
  NodeRunRecord,
  SpecialistArtifactRecord,
  WorkflowRunRecord,
} from '../../shared/types';
import { requestJson } from './http';

export const workflowsApi = {
  list: () => requestJson<DagWorkflow[]>('/api/workflows'),
  create: (payload: Partial<DagWorkflow>) =>
    requestJson<DagWorkflow>('/api/workflows', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  save: (id: string, workflow: DagWorkflow) =>
    requestJson<DagWorkflow>(`/api/workflows/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(workflow),
    }),
  remove: (id: string) =>
    requestJson<{ ok: boolean; id: string }>(`/api/workflows/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  listRuns: () => requestJson<WorkflowRunRecord[]>('/api/runs'),
  listNodeHistory: (
    workflowId: string,
    nodeId: string,
    opts?: { limit?: number; includeDryRun?: boolean; specialistId?: string },
  ) => {
    const qs = new URLSearchParams();
    if (opts?.limit) qs.set('limit', String(opts.limit));
    if (opts?.includeDryRun !== undefined) qs.set('includeDryRun', opts.includeDryRun ? '1' : '0');
    if (opts?.specialistId) qs.set('specialistId', opts.specialistId);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson<NodeExecutionHistoryItem[]>(
      `/api/workflows/${encodeURIComponent(workflowId)}/nodes/${encodeURIComponent(nodeId)}/history${suffix}`,
    );
  },
  startRun: (payload: {
    workflowId: string;
    requirement: string;
    targetRepo: string;
    mode: 'full' | 'single_node' | 'from_node';
    entryNodeId?: string;
    executionMode: 'live' | 'dry_run';
    bypassApprovals?: boolean;
    seedFromRunId?: string;
  }) =>
    requestJson<WorkflowRunRecord>('/api/runs', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  submitCheckpoint: (
    runId: string,
    payload: {
      action: 'approve' | 'revise' | 'abort' | 'provide_resources';
      nodeId?: string;
      rejectTargetNodeId?: string;
      feedback?: string;
      finalContent?: string;
      finalHandoff?: string;
      humanEditNote?: string;
      resourceResponse?: Record<string, unknown>;
      useDefaultAssumptions?: boolean;
    },
  ) =>
    requestJson<{ ok: boolean }>(`/api/runs/${encodeURIComponent(runId)}/checkpoint`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  abortRun: (runId: string) =>
    requestJson<{ ok: boolean }>(`/api/runs/${encodeURIComponent(runId)}/abort`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),
  saveRefinedArtifact: (
    runId: string,
    nodeId: string,
    payload: { finalContent: string; finalHandoff?: string; humanEditNote?: string },
  ) =>
    requestJson<{ run: WorkflowRunRecord; node: NodeRunRecord; artifact?: SpecialistArtifactRecord }>(
      `/api/runs/${encodeURIComponent(runId)}/nodes/${encodeURIComponent(nodeId)}/artifact`,
      { method: 'PUT', body: JSON.stringify(payload) },
    ),
  refineSummaryWithAi: (
    runId: string,
    nodeId: string,
    note: string,
    dryRun = false,
    signal?: AbortSignal,
  ) =>
    requestJson<{ finalContent: string; finalHandoff: string }>(
      `/api/runs/${encodeURIComponent(runId)}/nodes/${encodeURIComponent(nodeId)}/refine-summary`,
      { method: 'POST', body: JSON.stringify({ note, dryRun }), signal },
    ),
  getArtifact: (runId: string, nodeId: string) =>
    requestJson<{
      nodeId: string;
      content: string;
      rawContent: string;
      handoff: string;
      humanEdited: boolean;
      humanEditNote: string;
      artifactId: string | null;
    }>(`/api/runs/${encodeURIComponent(runId)}/artifact?nodeId=${encodeURIComponent(nodeId)}`),
};
