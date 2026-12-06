import type {
  ConsultMessage,
  ConsultSession,
  SandboxMode,
  SpecialistArtifactRecord,
} from '../../shared/types';
import { requestJson } from './http';

export const consultApi = {
  listSessions: (specialistId?: string) =>
    requestJson<ConsultSession[]>(
      specialistId
        ? `/api/consult/sessions?specialistId=${encodeURIComponent(specialistId)}`
        : '/api/consult/sessions',
    ),
  createSession: (payload: {
    specialistId: string;
    title?: string;
    targetRepo?: string;
    sandbox?: SandboxMode;
    moduleKey?: string;
  }) =>
    requestJson<ConsultSession>('/api/consult/sessions', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getSession: (id: string) =>
    requestJson<ConsultSession>(`/api/consult/sessions/${encodeURIComponent(id)}`),
  updateSession: (
    id: string,
    patch: { title?: string; targetRepo?: string; sandbox?: SandboxMode; moduleKey?: string },
  ) =>
    requestJson<ConsultSession>(`/api/consult/sessions/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  deleteSession: (id: string) =>
    requestJson<{ ok: boolean; id: string }>(`/api/consult/sessions/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  sendMessage: (sessionId: string, content: string, dryRun = false) =>
    requestJson<{
      session: ConsultSession;
      userMessage: ConsultMessage;
      assistantMessage: ConsultMessage;
      artifact?: SpecialistArtifactRecord;
    }>(`/api/consult/sessions/${encodeURIComponent(sessionId)}/messages`, {
      method: 'POST',
      body: JSON.stringify({ content, dryRun }),
    }),
  submitResources: (
    sessionId: string,
    payload: {
      resourceResponse?: Record<string, unknown>;
      useDefaultAssumptions?: boolean;
      note?: string;
      dryRun?: boolean;
    },
  ) =>
    requestJson<{
      session: ConsultSession;
      userMessage: ConsultMessage;
      assistantMessage: ConsultMessage;
      artifact?: SpecialistArtifactRecord;
    }>(`/api/consult/sessions/${encodeURIComponent(sessionId)}/resources`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
};
