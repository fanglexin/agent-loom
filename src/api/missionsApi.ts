import type {
  HarnessErrorStat,
  MissionQueueSnapshot,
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
