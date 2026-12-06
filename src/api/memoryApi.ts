import type {
  CorrectionInboxItem,
  CorrectionSource,
  HardGateRule,
  HardGateViolation,
  LessonRecord,
} from '../../shared/types';
import { requestJson } from './http';

export interface LessonDraftInput {
  specialistId: string;
  title: string;
  trigger: string;
  rootCause: string;
  rule: string;
  evidence: string;
  boundary: string;
  tags?: string[];
  severity?: 'critical' | 'high' | 'medium' | 'low';
  tier?: 'draft' | 'soft';
}

export const memoryApi = {
  listLessons: (params?: { q?: string; specialistId?: string; tier?: string }) => {
    const qs = new URLSearchParams();
    if (params?.q) qs.set('q', params.q);
    if (params?.specialistId) qs.set('specialistId', params.specialistId);
    if (params?.tier) qs.set('tier', params.tier);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson<LessonRecord[]>(`/api/lessons${suffix}`);
  },
  recordLesson: (payload: LessonDraftInput) =>
    requestJson<{ ok: boolean; action?: string; lesson?: LessonRecord }>('/api/lessons', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  setLessonTier: (id: string, tier: 'draft' | 'soft' | 'archived') =>
    requestJson<LessonRecord>(`/api/lessons/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ tier }),
    }),
  promoteLesson: (
    id: string,
    payload: {
      name?: string;
      fileGlob: string;
      kind: 'forbid_regex' | 'require_regex';
      pattern: string;
      severity?: 'blocking' | 'high';
    },
  ) =>
    requestJson<{ ok: boolean; gate?: HardGateRule; lesson?: LessonRecord }>(
      `/api/lessons/${encodeURIComponent(id)}/promote`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  listHardGates: () => requestJson<HardGateRule[]>('/api/hard-gates'),
  scanHardGates: (targetRepo: string) =>
    requestJson<{
      scannedFiles: number;
      rulesExecuted: number;
      passed: boolean;
      violations: HardGateViolation[];
    }>('/api/hard-gates/scan', {
      method: 'POST',
      body: JSON.stringify({ targetRepo }),
    }),
  listCorrections: (status?: CorrectionInboxItem['status']) =>
    requestJson<CorrectionInboxItem[]>(status ? `/api/corrections?status=${status}` : '/api/corrections'),
  createCorrection: (payload: {
    specialistId: string;
    source?: CorrectionSource;
    sourceRefId?: string;
    rawFeedback: string;
    contextExcerpt?: string;
  }) =>
    requestJson<CorrectionInboxItem>('/api/corrections', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getCorrectionDraft: (id: string) =>
    requestJson<{ ok: boolean; draftInput: LessonDraftInput; correction: CorrectionInboxItem }>(
      `/api/corrections/${encodeURIComponent(id)}/draft`,
    ),
  refineCorrection: (id: string, payload: LessonDraftInput) =>
    requestJson<{ ok: boolean; lesson: LessonRecord; correction: CorrectionInboxItem }>(
      `/api/corrections/${encodeURIComponent(id)}/refine`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  updateCorrection: (id: string, patch: { status?: CorrectionInboxItem['status']; rawFeedback?: string }) =>
    requestJson<CorrectionInboxItem>(`/api/corrections/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
};
