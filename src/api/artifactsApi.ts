import type { SpecialistArtifactRecord } from '../../shared/types';
import { requestJson } from './http';

export const artifactsApi = {
  list: (params?: {
    specialistId?: string;
    moduleKey?: string;
    source?: SpecialistArtifactRecord['source'];
    humanEdited?: boolean;
    q?: string;
    limit?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params?.specialistId) qs.set('specialistId', params.specialistId);
    if (params?.moduleKey) qs.set('moduleKey', params.moduleKey);
    if (params?.source) qs.set('source', params.source);
    if (params?.humanEdited !== undefined) qs.set('humanEdited', String(params.humanEdited));
    if (params?.q) qs.set('q', params.q);
    if (params?.limit) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson<SpecialistArtifactRecord[]>(`/api/artifacts${suffix}`);
  },
  countsBySpecialist: () => requestJson<Record<string, number>>('/api/artifacts/counts'),
  get: (id: string) =>
    requestJson<SpecialistArtifactRecord>(`/api/artifacts/${encodeURIComponent(id)}`),
};
