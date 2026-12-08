import type { ScheduleFrequency, WorkflowRunRecord, WorkflowSchedule } from '../../shared/types';
import { requestJson } from './http';

export const fsApi = {
  recentDirs: () => requestJson<string[]>('/api/fs/recent'),
  recordRecentDir: (path: string) =>
    requestJson<{ ok: boolean }>('/api/fs/recent', {
      method: 'POST',
      body: JSON.stringify({ path }),
    }),
  pickDirectoryNative: (initialPath?: string) =>
    requestJson<{ cancelled: boolean; path?: string; error?: string }>('/api/fs/pick-directory', {
      method: 'POST',
      body: JSON.stringify({ initialPath }),
    }),
  cancelPickDirectory: () =>
    requestJson<{ ok: boolean; cancelled: boolean }>('/api/fs/pick-directory/cancel', {
      method: 'POST',
    }),
};

export const schedulesApi = {
  list: () => requestJson<WorkflowSchedule[]>('/api/schedules'),
  create: (payload: {
    name: string;
    workflowId: string;
    requirement: string;
    targetRepo: string;
    frequency: ScheduleFrequency;
    timeOfDay?: string;
    daysOfWeek?: number[];
    intervalMinutes?: number;
    bypassApprovals?: boolean;
    enabled?: boolean;
  }) =>
    requestJson<WorkflowSchedule>('/api/schedules', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  update: (id: string, patch: Partial<WorkflowSchedule>) =>
    requestJson<WorkflowSchedule>(`/api/schedules/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  remove: (id: string) =>
    requestJson<{ ok: boolean; id: string }>(`/api/schedules/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  triggerNow: (id: string, dryRun = false) =>
    requestJson<{ ok: boolean; schedule: WorkflowSchedule; run: WorkflowRunRecord }>(
      `/api/schedules/${encodeURIComponent(id)}/trigger`,
      { method: 'POST', body: JSON.stringify({ dryRun }) },
    ),
};
