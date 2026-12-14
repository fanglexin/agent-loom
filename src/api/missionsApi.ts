import type {
  HarnessErrorStat,
  MissionQueueSnapshot,
  PagedRunsResult,
  ProjectVerificationProfile,
  PromptMode,
  VerificationConfig,
  WorkflowRunRecord,
} from '../../shared/types';
import { requestJson } from './http';

export interface DispatchMissionPayload {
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
}

export interface DecomposedSubtaskDraft {
  title: string;
  requirement: string;
  specialistId?: string;
  targetRepo?: string;
}

export const missionsApi = {
  getQueue: () => requestJson<MissionQueueSnapshot>('/api/missions/queue'),
  pauseQueue: () => requestJson<MissionQueueSnapshot>('/api/missions/queue/pause', { method: 'POST' }),
  resumeQueue: () => requestJson<MissionQueueSnapshot>('/api/missions/queue/resume', { method: 'POST' }),
  dispatch: (payload: DispatchMissionPayload) =>
    requestJson<WorkflowRunRecord>('/api/missions/dispatch', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  dispatchBatch: (payload: {
    items: DispatchMissionPayload[];
    specialistId?: string;
    targetRepo?: string;
    executionMode?: 'live' | 'dry_run';
    promptMode?: PromptMode;
    verification?: Partial<VerificationConfig>;
    bypassApprovals?: boolean;
  }) =>
    requestJson<{ batchId: string; runs: WorkflowRunRecord[] }>('/api/missions/batch', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  decomposeGoal: (payload: { goal: string; targetRepo?: string; maxTasks?: number; dryRun?: boolean }) =>
    requestJson<{ subtasks: DecomposedSubtaskDraft[] }>('/api/missions/decompose', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  cancelQueued: (runId: string) =>
    requestJson<{ ok: boolean; id: string }>(`/api/runs/${runId}/cancel-queue`, { method: 'POST' }),
  prioritize: (runId: string) =>
    requestJson<{ ok: boolean; id: string }>(`/api/runs/${runId}/prioritize`, { method: 'POST' }),
  listRunsPaged: (opts?: {
    workflowId?: string;
    q?: string;
    status?: string;
    includeDryRun?: boolean;
    archived?: 'exclude' | 'only' | 'all';
    limit?: number;
    offset?: number;
  }) => {
    const qs = new URLSearchParams();
    if (opts?.workflowId) qs.set('workflowId', opts.workflowId);
    if (opts?.q?.trim()) qs.set('q', opts.q.trim());
    if (opts?.status && opts.status !== 'all') qs.set('status', opts.status);
    if (opts?.includeDryRun !== undefined) qs.set('includeDryRun', opts.includeDryRun ? '1' : '0');
    if (opts?.archived) qs.set('archived', opts.archived);
    if (opts?.limit) qs.set('limit', String(opts.limit));
    if (opts?.offset !== undefined) qs.set('offset', String(opts.offset));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson<PagedRunsResult>(`/api/missions/runs${suffix}`);
  },
  archiveRun: (runId: string, archived = true) =>
    requestJson<WorkflowRunRecord>(`/api/runs/${encodeURIComponent(runId)}/archive`, {
      method: 'POST',
      body: JSON.stringify({ archived }),
    }),
  archiveCompleted: (statuses?: Array<'passed' | 'failed' | 'degraded' | 'aborted'>) =>
    requestJson<{ ok: boolean; archivedCount: number }>('/api/missions/archive-completed', {
      method: 'POST',
      body: JSON.stringify({ statuses }),
    }),
  retryRun: (runId: string) =>
    requestJson<WorkflowRunRecord>(`/api/runs/${encodeURIComponent(runId)}/retry`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),
  getProjectVerificationProfile: (projectRepo: string) =>
    requestJson<ProjectVerificationProfile | null>(
      `/api/projects/verification-profile?projectRepo=${encodeURIComponent(projectRepo)}`,
    ),
  saveProjectVerificationProfile: (payload: {
    projectRepo: string;
    verification: Partial<VerificationConfig>;
    defaultPromptMode?: PromptMode;
  }) =>
    requestJson<ProjectVerificationProfile>('/api/projects/verification-profile', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  listHarnessErrorStats: (projectRepo?: string) =>
    requestJson<HarnessErrorStat[]>(
      projectRepo
        ? `/api/harness/error-stats?projectRepo=${encodeURIComponent(projectRepo)}`
        : '/api/harness/error-stats',
    ),
};
