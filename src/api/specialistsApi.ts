import type {
  CorrectionInboxItem,
  DagWorkflow,
  EngineType,
  GeneratedRoleDraft,
  InterviewAttempt,
  InterviewCase,
  InterviewerEvaluation,
  LessonRecord,
  OutputContract,
  SpecialistProfile,
  SynthesizePreview,
} from '../../shared/types';
import { requestJson } from './http';

export const specialistsApi = {
  list: () => requestJson<SpecialistProfile[]>('/api/specialists'),
  generateRole: (
    idea: string,
    opts: { dryRun?: boolean; engine?: EngineType } = {},
    signal?: AbortSignal,
  ) =>
    requestJson<{ ok: boolean; draft: GeneratedRoleDraft; usedEngine?: EngineType; usedFallback?: boolean }>(
      '/api/specialists/generate',
      {
        method: 'POST',
        body: JSON.stringify({ idea, dryRun: Boolean(opts.dryRun), engine: opts.engine }),
        signal,
      },
    ),
  generateWithAgy: (idea: string, dryRun = false, signal?: AbortSignal) =>
    requestJson<{ ok: boolean; draft: GeneratedRoleDraft; usedEngine?: EngineType; usedFallback?: boolean }>(
      '/api/specialists/generate',
      { method: 'POST', body: JSON.stringify({ idea, dryRun }), signal },
    ),
  synthesizePreview: (
    payload: { sourceAttemptIds: string[]; instruction: string; dryRun?: boolean },
    signal?: AbortSignal,
  ) =>
    requestJson<SynthesizePreview>('/api/specialists/synthesize/preview', {
      method: 'POST',
      body: JSON.stringify(payload),
      signal,
    }),
  synthesizeCommit: (payload: {
    mode: 'upgrade_in_place' | 'create_new';
    targetSpecialistId: string;
    sourceAttemptIds: string[];
    personaName: string;
    name: string;
    engine: EngineType;
    specialtyTags: string[];
    systemPrompt: string;
    outputContract?: OutputContract;
    summary: string;
    addToWorkflow?: {
      workflowId: string;
      afterNodeId?: string;
      nodeLabel?: string;
      moduleKey?: string;
      requireApproval?: boolean;
    };
    saveDraftLesson?: {
      title: string;
      trigger: string;
      rootCause: string;
      rule: string;
      boundary: string;
    };
  }) =>
    requestJson<{ specialist: SpecialistProfile; workflow?: DagWorkflow; draftLesson?: LessonRecord }>(
      '/api/specialists/synthesize/commit',
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  create: (payload: Partial<SpecialistProfile> & { interviewPrompt?: string }) =>
    requestJson<SpecialistProfile>('/api/specialists', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  update: (id: string, patch: Partial<SpecialistProfile>) =>
    requestJson<SpecialistProfile>(`/api/specialists/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  directHire: (id: string, payload: { engine?: EngineType; model?: string; note?: string } = {}) =>
    requestJson<{ ok: boolean; specialist?: SpecialistProfile }>(
      `/api/specialists/${encodeURIComponent(id)}/direct-hire`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  clone: (
    id: string,
    overrides: {
      personaName?: string;
      name?: string;
      engine?: EngineType;
      specialtyTags?: string[];
      tagline?: string;
    },
  ) =>
    requestJson<SpecialistProfile>(`/api/specialists/${encodeURIComponent(id)}/clone`, {
      method: 'POST',
      body: JSON.stringify(overrides),
    }),
  remove: (id: string) =>
    requestJson<{ ok: boolean; removedId?: string; removedNodes: number }>(
      `/api/specialists/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
    ),
  runInterview: (
    id: string,
    payload: {
      caseId?: string;
      customPrompt?: string;
      overrideEngine?: EngineType;
      overrideModel?: string;
      cwd?: string;
      dryRun?: boolean;
    },
  ) =>
    requestJson<{ ok: boolean; attempt?: InterviewAttempt; specialist?: SpecialistProfile }>(
      `/api/specialists/${encodeURIComponent(id)}/interview`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  runPK: (
    id: string,
    payload: {
      caseId?: string;
      customPrompt?: string;
      engines?: EngineType[];
      engineA?: EngineType;
      engineB?: EngineType;
      cwd?: string;
      dryRun?: boolean;
    },
    signal?: AbortSignal,
  ) =>
    requestJson<{
      ok: boolean;
      attempts?: InterviewAttempt[];
      attemptA?: InterviewAttempt;
      attemptB?: InterviewAttempt;
      failures?: Array<{ engine: EngineType; error: string }>;
    }>(`/api/specialists/${encodeURIComponent(id)}/pk`, {
      method: 'POST',
      body: JSON.stringify(payload),
      signal,
    }),
  decide: (
    id: string,
    payload: {
      attemptId: string;
      decision: 'hire' | 'probation' | 'reject_and_upgrade';
      score: number;
      reviewerNotes: string;
      switchEngine?: EngineType;
      switchModel?: string;
      dryRun?: boolean;
    },
  ) =>
    requestJson<{
      ok: boolean;
      specialist?: SpecialistProfile;
      upgraded?: boolean;
      upgradeSummary?: string;
      correction?: CorrectionInboxItem;
    }>(`/api/specialists/${encodeURIComponent(id)}/decide`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  chiefGenerateCase: (
    id: string,
    payload: { focusTopic: string; difficulty: 'senior' | 'staff' | 'principal'; dryRun?: boolean },
    signal?: AbortSignal,
  ) =>
    requestJson<{ ok: boolean; interviewCase?: InterviewCase; specialist?: SpecialistProfile }>(
      `/api/specialists/${encodeURIComponent(id)}/chief-case`,
      { method: 'POST', body: JSON.stringify(payload), signal },
    ),
  chiefEvaluateAttempt: (
    id: string,
    payload: { attemptId: string; dryRun?: boolean },
    signal?: AbortSignal,
  ) =>
    requestJson<{ ok: boolean; evaluation?: InterviewerEvaluation; specialist?: SpecialistProfile }>(
      `/api/specialists/${encodeURIComponent(id)}/chief-eval`,
      { method: 'POST', body: JSON.stringify(payload), signal },
    ),
};
