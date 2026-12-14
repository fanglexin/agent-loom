export type BuiltinEngineType = 'antigravity' | 'codex' | 'ocr' | 'deterministic';
export const PRIMARY_ENGINE_REF = 'primary' as const;
export type EngineType = BuiltinEngineType | typeof PRIMARY_ENGINE_REF | (string & {});

export type EngineAdapterKind =
  | 'antigravity'
  | 'codex'
  | 'ocr'
  | 'deterministic'
  | 'openai-compatible'
  | 'anthropic'
  | 'claude-code'
  | 'gemini-cli'
  | 'pi-cli'
  | 'custom-cli';

export type HireStatus = 'candidate' | 'probation' | 'hired' | 'rejected';

export type SandboxMode = 'read-only' | 'workspace-write';

export type PromptMode = 'native' | 'structured';

export interface VerificationConfig {
  enabled: boolean;
  /** Sequential verification commands executed in working directory (e.g. ["pnpm typecheck", "pnpm test"]) */
  commands: string[];
  /** Whether to also run enabled hard_gates regex scan */
  runHardGates?: boolean;
  /** Max auto-fix rounds when verification fails (default 3, 0 disables auto-fix) */
  maxAutoFixRounds: number;
  /** Timeout per command in seconds (default 120) */
  commandTimeoutSec?: number;
}

export interface VerificationCommandResult {
  command: string;
  exitCode: number;
  durationMs: number;
  stdoutTail: string;
  stderrTail: string;
  passed: boolean;
}

export interface VerificationRoundResult {
  round: number;
  passed: boolean;
  commands: VerificationCommandResult[];
  hardGateViolations: HardGateViolation[];
  summary: string;
  at: string;
}

export interface HarnessErrorStat {
  fingerprint: string;
  projectRepo: string;
  command: string;
  errorCode: string;
  sampleError: string;
  hitCount: number;
  lastFixSummary: string;
  correctionId?: string;
  lessonId?: string;
  dismissed: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectVerificationProfile {
  projectRepo: string;
  verification: VerificationConfig;
  defaultPromptMode?: PromptMode;
  updatedAt: string;
}

export type AppErrorCode =
  | 'VALIDATION_ERROR'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'PROTECTED_RESOURCE'
  | 'ENGINE_UNAVAILABLE'
  | 'INTERNAL_ERROR';

export interface OutputContract {
  audience: 'user' | 'next_specialist' | 'both';
  userGoal: string;
  nextSpecialistGoal: string;
  requiredSections: string[];
  qualityChecklist: string[];
}

export interface ResourceHint {
  key: string;
  label: string;
  type: 'text' | 'textarea' | 'url' | 'file_or_url' | 'select' | 'boolean';
  whenNeeded: string;
}

export interface ResourceRequestItem {
  key: string;
  label: string;
  type: 'text' | 'textarea' | 'url' | 'file_or_url' | 'select' | 'boolean';
  required: boolean;
  hint?: string;
  options?: string[];
}

export interface ResourceRequestPayload {
  reason: string;
  canProceedWithAssumptions: boolean;
  defaultAssumption?: string;
  items: ResourceRequestItem[];
}

export interface PeerRejectPayload {
  targetNodeId?: string;
  severity: 'blocking' | 'high';
  reason: string;
  requiredFixes: string[];
  acceptanceCriteria?: string[];
}

export interface PeerRejectLogEntry {
  round: number;
  fromNodeId: string;
  fromSpecialistId: string;
  fromLabel: string;
  targetNodeId: string;
  reason: string;
  requiredFixes: string[];
  acceptanceCriteria?: string[];
  at: string;
}

export interface InterviewCase {
  id: string;
  title: string;
  difficulty: 'senior' | 'staff' | 'principal';
  prompt: string;
  rubric: string[];
}

export interface InterviewerEvaluation {
  interviewerId: string;
  suggestedScore: number;
  recommendation: 'hire' | 'probation' | 'reject_and_upgrade';
  summary: string;
  strengths: string[];
  flaws: string[];
  followUpQuestions: string[];
  upgradeAdvice: string;
  evaluatedAt: string;
}

export interface TraceEvent {
  at: string;
  elapsedMs: number;
  kind: 'init' | 'thinking' | 'tool_call' | 'response' | 'status' | 'error' | 'result';
  summary: string;
  detail?: string;
}

export interface TokenUsage {
  inputTokens?: number;
  outputTokens?: number;
  thinkingTokens?: number;
  totalTokens?: number;
}

export interface InterviewAttempt {
  id: string;
  specialistId: string;
  candidateVersion: number;
  engine: EngineType;
  model: string;
  caseTitle: string;
  prompt: string;
  fullPrompt?: string;
  injectedLessonIds?: string[];
  thinking: string;
  response: string;
  traceEvents: TraceEvent[];
  usage?: TokenUsage;
  durationMs: number;
  exitCode: number;
  score: number | null;
  verdict: 'pending' | 'pass' | 'fail';
  reviewerNotes: string;
  interviewerEval?: InterviewerEvaluation;
  createdAt: string;
}

export interface InstalledSkillInfo {
  name: string;
  description: string;
  path: string;
  source: 'gemini' | 'agents' | 'plugin';
}

export interface UpgradeLogEntry {
  fromVersion: number;
  toVersion: number;
  reason: string;
  changes: string;
  at: string;
}

export interface SpecialistProfile {
  id: string;
  personaName?: string;
  name: string;
  roleTitle: string;
  tagline: string;
  specialtyTags?: string[];
  color: string;
  engine: EngineType;
  /** False for newly AGY-generated roles until user selects a mounted engine */
  engineConfigured?: boolean;
  boundSkills?: string[];
  model: string;
  effort: 'low' | 'medium' | 'high';
  sandbox: SandboxMode;
  /** 'native' (default for new roles) uses lean high-signal prompt; 'structured' uses full contract + XML protocol */
  promptMode?: PromptMode;
  /** Optional default working directory for this specialist (inherited by consult & workflow nodes) */
  defaultWorkingDir?: string;
  version: number;
  hireStatus: HireStatus;
  lockedEngine?: boolean;
  isMetaInterviewer?: boolean;
  benchmarkPolicy?: string;
  outputContract?: OutputContract;
  resourceHints?: ResourceHint[];
  allowedCapabilities: string[];
  forbiddenCapabilities: string[];
  inputArtifacts: string[];
  outputArtifacts: string[];
  systemPrompt: string;
  interviewCases: InterviewCase[];
  interviewHistory: InterviewAttempt[];
  upgradeLog: UpgradeLogEntry[];
}

export type LessonTier = 'draft' | 'soft' | 'promoted_hard_gate' | 'archived';

export interface LessonRecord {
  id: string;
  fingerprint: string;
  specialistId: string;
  moduleKey?: string;
  title: string;
  trigger: string;
  rootCause: string;
  rule: string;
  evidence: string;
  boundary: string;
  tags: string[];
  severity: 'critical' | 'high' | 'medium' | 'low';
  tier: LessonTier;
  reinforcements: number;
  preventedCount: number;
  hardGateId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface HardGateRule {
  id: string;
  lessonId: string;
  specialistId: string;
  name: string;
  description: string;
  fileGlob: string;
  kind: 'forbid_regex' | 'require_regex';
  pattern: string;
  severity: 'blocking' | 'high';
  enabled: boolean;
  hitCount: number;
  createdAt: string;
}

export interface HardGateViolation {
  ruleId: string;
  ruleName: string;
  severity: 'blocking' | 'high';
  file: string;
  line: number;
  message: string;
}

export type CorrectionSource =
  | 'dag_revise'
  | 'dag_approve_note'
  | 'dag_node_feedback'
  | 'dag_human_edit'
  | 'peer_reject'
  | 'consult_feedback'
  | 'interview_reject'
  | 'interview_synthesize'
  | 'harness_autofix'
  | 'manual';

export interface CorrectionInboxItem {
  id: string;
  specialistId: string;
  moduleKey?: string;
  source: CorrectionSource;
  sourceRefId: string;
  rawFeedback: string;
  contextExcerpt: string;
  status: 'pending' | 'refined' | 'dismissed';
  lessonId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface DagNodeConfig {
  id: string;
  specialistId: string;
  label: string;
  /** Responsible module key so replacing specialist A -> A1 inherits historical deliverables & lessons */
  moduleKey?: string;
  inheritModuleContext?: boolean;
  maxRejectLoops?: number;
  position: { x: number; y: number };
  enabled: boolean;
  requireApproval?: boolean;
  optional?: boolean;
  timeoutSec?: number;
  customInstruction?: string;
  /** 'inherit_upstream' (default) inherits upstream node -> run targetRepo -> specialist defaultWorkingDir; 'custom' uses node workingDir */
  workingDirMode?: 'inherit_upstream' | 'custom';
  workingDir?: string;
  /** Fan-in strategy when node has >=2 incoming sequence edges */
  joinStrategy?: 'wait_all' | 'allow_partial';
  /** Auto-inject multi-candidate comparison/evaluation instructions when in-degree >= 2 (default true) */
  joinEvaluationPrompt?: boolean;
  /** Optional per-node prompt mode override */
  promptMode?: PromptMode;
  /** Optional deterministic verification harness config */
  verification?: VerificationConfig;
}

export interface DagEdgeConfig {
  id: string;
  source: string;
  target: string;
  label?: string;
  kind?: 'sequence' | 'loop_on_fail';
  /** Optional condition description for loop_on_fail edges (injected into reviewer's <peer_reject> instructions) */
  condition?: string;
}

export type WorkflowEntryMode = 'requirement_composer' | 'direct_role';

export interface DagWorkflow {
  id: string;
  name: string;
  description: string;
  requireHiredOnly: boolean;
  /** 'requirement_composer' (default) shows Start Composer node; 'direct_role' starts directly from root role node(s) */
  entryMode?: WorkflowEntryMode;
  promptMode?: PromptMode;
  verification?: VerificationConfig;
  nodes: DagNodeConfig[];
  edges: DagEdgeConfig[];
  updatedAt: string;
}

export type NodeRunStatus =
  | 'pending'
  | 'running'
  | 'verifying'
  | 'awaiting_input'
  | 'awaiting_approval'
  | 'rejected_by_peer'
  | 'passed'
  | 'failed'
  | 'degraded'
  | 'skipped'
  | 'aborted';

export interface NodeRunRecord {
  nodeId: string;
  specialistId: string;
  moduleKey?: string;
  label: string;
  engine: EngineType;
  status: NodeRunStatus;
  requireApproval?: boolean;
  revisionCount?: number;
  humanFeedback?: string;
  rawOutput?: string;
  finalHandoff?: string;
  humanEdited?: boolean;
  humanEditNote?: string;
  pendingResourceRequest?: ResourceRequestPayload | null;
  peerRejectHistory?: PeerRejectLogEntry[];
  artifactId?: string;
  startedAt?: string;
  finishedAt?: string;
  durationMs?: number;
  exitCode?: number;
  injectedLessonIds: string[];
  outputPreview: string;
  artifactPath?: string;
  resolvedWorkingDir?: string;
  verificationRounds?: VerificationRoundResult[];
  verificationPassed?: boolean;
  error?: string;
}

export interface WorkflowRunRecord {
  id: string;
  workflowId: string;
  workflowName: string;
  requirement: string;
  targetRepo: string;
  mode: 'full' | 'single_node' | 'from_node';
  entryNodeId?: string;
  executionMode: 'live' | 'dry_run';
  status: 'queued' | 'running' | 'verifying' | 'waiting_input' | 'waiting_approval' | 'passed' | 'failed' | 'degraded' | 'aborted';
  pendingApprovalNodeId?: string;
  startedAt: string;
  finishedAt?: string;
  artifactsDir: string;
  nodes: Record<string, NodeRunRecord>;
  lessonsLearned: number;
  priority?: number;
  promptMode?: PromptMode;
  verification?: VerificationConfig;
  parentBatchId?: string;
  queueReason?: string;
  archivedAt?: string;
}

export interface PagedRunsResult {
  items: WorkflowRunRecord[];
  total: number;
  limit: number;
  offset: number;
}

export interface EngineSlotStatus {
  engine: EngineType;
  displayName: string;
  active: number;
  maxConcurrency: number;
}

export interface MissionQueueSnapshot {
  paused: boolean;
  queuedCount: number;
  runningCount: number;
  engineSlots: EngineSlotStatus[];
  lockedDirectories: Array<{ dir: string; runId: string }>;
}

export interface NodeExecutionHistoryItem {
  runId: string;
  workflowId: string;
  workflowName: string;
  requirement: string;
  targetRepo: string;
  mode: WorkflowRunRecord['mode'];
  executionMode: WorkflowRunRecord['executionMode'];
  runStatus: WorkflowRunRecord['status'];
  runStartedAt: string;
  runFinishedAt?: string;
  node: NodeRunRecord;
}

export interface SpecialistArtifactRecord {
  id: string;
  specialistId: string;
  specialistVersion: number;
  engine: EngineType;
  moduleKey?: string;
  source: 'workflow_node' | 'consult' | 'interview';
  sourceRefId: string;
  workflowId?: string;
  projectRepo?: string;
  title: string;
  requirementExcerpt: string;
  rawContent: string;
  finalContent: string;
  handoffSummary: string;
  humanEdited: boolean;
  humanEditNote: string;
  peerRejectCount: number;
  tags: string[];
  filePath: string;
  sha256: string;
  lessonExtractedIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface ConsultSession {
  id: string;
  specialistId: string;
  title: string;
  targetRepo?: string;
  sandbox: SandboxMode;
  moduleKey?: string;
  createdAt: string;
  updatedAt: string;
  messages?: ConsultMessage[];
}

export interface ConsultMessage {
  id: string;
  sessionId: string;
  role: 'user' | 'assistant' | 'resource_submission';
  content: string;
  thinking: string;
  handoff: string;
  resourceRequest?: ResourceRequestPayload | null;
  resourceResponse?: Record<string, unknown> | null;
  engine?: EngineType;
  durationMs?: number;
  artifactId?: string;
  createdAt: string;
}

export interface GeneratedRoleDraft {
  personaName: string;
  name: string;
  roleTitle: string;
  tagline: string;
  specialtyTags: string[];
  color: string;
  boundSkills: string[];
  allowedCapabilities: string[];
  forbiddenCapabilities: string[];
  benchmarkPolicy: string;
  outputContract: OutputContract;
  resourceHints: ResourceHint[];
  systemPrompt: string;
  interviewCases: InterviewCase[];
}

export interface SynthesizePreview {
  sourceAttemptIds: string[];
  sourceSpecialistIds: string[];
  summary: string;
  keptStrengths: string[];
  fixedWeaknesses: string[];
  recommendedPersonaName: string;
  recommendedName: string;
  recommendedEngine: EngineType;
  recommendedSpecialtyTags: string[];
  recommendedOutputContract: OutputContract;
  previousSystemPrompt: string;
  nextSystemPrompt: string;
  suggestedDraftLesson?: {
    title: string;
    trigger: string;
    rootCause: string;
    rule: string;
    boundary: string;
  };
}

export interface DeviceEngineConfig {
  engine: EngineType;
  displayName: string;
  adapterKind?: EngineAdapterKind;
  providerPreset?: string;
  binaryOverride?: string;
  baseUrl?: string;
  apiKey?: string;
  hasApiKey?: boolean;
  apiKeyMasked?: string;
  customArgs?: string;
  availableModels?: string[];
  /** Optional allowlist of models pinned/visible in selectors (empty = show all) */
  enabledModels?: string[];
  defaultModel: string;
  defaultTimeoutSec: number;
  maxConcurrency: number;
  supportsStreaming: boolean;
  enabled?: boolean;
  source?: 'builtin' | 'api' | 'discovered' | 'custom';
  notes?: string;
  updatedAt: string;
}

export interface EngineHealthInfo {
  engine: EngineType;
  displayName: string;
  adapterKind: EngineAdapterKind;
  source: 'builtin' | 'api' | 'discovered' | 'custom';
  available: boolean;
  isPrimary?: boolean;
  capabilities?: {
    workspaceWrite: boolean;
  };
  binary: string | null;
  version: string | null;
  supportsStreaming: boolean;
  statusDetail?: string;
  config: DeviceEngineConfig;
}

export interface LocalDiscoveryItem {
  id: string;
  engineId: string;
  adapterKind: EngineAdapterKind;
  displayName: string;
  category: 'cli' | 'local-service' | 'env-api';
  status: 'ready' | 'needs_auth' | 'not_installed';
  binary: string | null;
  version: string | null;
  baseUrl?: string;
  customArgs?: string;
  defaultModel?: string;
  providerPreset?: string;
  envKeyName?: string;
  notes?: string;
  detectedModels?: string[];
  authHint?: string;
  setupCommand?: string;
  installUrl?: string;
  onboarded: boolean;
}

export interface EngineTestResult {
  ok: boolean;
  engine: EngineType;
  latencyMs: number;
  firstTokenMs?: number;
  supportsThinking?: boolean;
  replyPreview?: string;
  error?: string;
}

export interface ToolchainStatus {
  primaryEngineId: EngineType | null;
  primaryEngineFallback?: boolean;
  antigravity: { available: boolean; binary: string | null; version: string | null };
  codex: { available: boolean; binary: string | null; version: string | null };
  ocr: { available: boolean; binary: string | null; version: string | null };
  git: { available: boolean; version: string | null };
  node: { available: boolean; version: string | null };
  engines: EngineHealthInfo[];
  capabilityGaps: Array<{ area: string; impact: 'high' | 'medium' | 'low'; detail: string; ask: string }>;
}

// ---- Two-Step One-Sentence Workflow Composer Types ----

export interface WorkflowRoleMatch {
  specialistId: string;
  assignedDuty: string;
  matchReason: string;
  selected?: boolean;
}

export interface ProposedWorkflowRole {
  tempId: string;
  reason: string;
  draft: GeneratedRoleDraft;
  /** 'primary' (default: follow primary agent) or explicit EngineType */
  engine: EngineType;
  /** 'hired' = 一键上岗, 'candidate' = 待面试上岗（流程中仍可试跑） */
  hireMode: 'hired' | 'candidate';
  selected?: boolean;
  /** Optional: user replaces this proposed role with an existing specialistId */
  replaceWithSpecialistId?: string;
}

export interface WorkflowRolePlan {
  taskSummary: string;
  usedEngine: EngineType;
  usedFallback?: boolean;
  matchedRoles: WorkflowRoleMatch[];
  proposedNewRoles: ProposedWorkflowRole[];
}

export interface WorkflowConfirmedRoleRef {
  /** Existing specialistId OR proposed tempId */
  refId: string;
  isNew: boolean;
  name: string;
  personaName?: string;
  roleTitle: string;
  assignedDuty: string;
  engine: EngineType;
  hireMode?: 'hired' | 'candidate';
}

export interface WorkflowDagNodeDraft {
  id: string;
  roleRefId: string;
  isNewRole: boolean;
  label: string;
  moduleKey?: string;
  customInstruction?: string;
  requireApproval?: boolean;
  position: { x: number; y: number };
}

export interface WorkflowDagEdgeDraft {
  id: string;
  source: string;
  target: string;
  label?: string;
  kind: 'sequence' | 'loop_on_fail';
  condition?: string;
}

export interface WorkflowDagPlan {
  name: string;
  description: string;
  entryMode: WorkflowEntryMode;
  usedEngine: EngineType;
  usedFallback?: boolean;
  nodes: WorkflowDagNodeDraft[];
  edges: WorkflowDagEdgeDraft[];
}

export interface WorkflowCommitInput {
  name: string;
  description: string;
  entryMode?: WorkflowEntryMode;
  newRoles: Array<{
    tempId: string;
    draft: GeneratedRoleDraft;
    engine: EngineType;
    hireMode: 'hired' | 'candidate';
  }>;
  nodes: WorkflowDagNodeDraft[];
  edges: WorkflowDagEdgeDraft[];
}

export interface ArchiveManifest {
  runId: string;
  workflowId: string;
  workflowName: string;
  projectSlug: string;
  requirement: string;
  status: WorkflowRunRecord['status'];
  archivedAt: string;
  files: Array<{
    relativePath: string;
    sizeBytes: number;
    sha256: string;
  }>;
}

export type ScheduleFrequency = 'daily' | 'weekly' | 'interval';

export interface WorkflowSchedule {
  id: string;
  name: string;
  workflowId: string;
  requirement: string;
  targetRepo: string;
  frequency: ScheduleFrequency;
  /** "HH:mm" in local time (used for daily & weekly) */
  timeOfDay: string;
  /** 0=Sun, 1=Mon, ..., 6=Sat (used for weekly) */
  daysOfWeek: number[];
  /** Used when frequency === 'interval' (min 15 minutes) */
  intervalMinutes: number;
  /** Default false so scheduled runs pause safely at key approval checkpoints */
  bypassApprovals: boolean;
  enabled: boolean;
  lastRunAt?: string;
  lastRunId?: string;
  nextRunAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface StorageInfo {
  dataDir: string;
  dbPath: string;
  archivesDir: string;
  backupsDir: string;
  migratedFromLegacy: boolean;
  counts: {
    specialists: number;
    interviewAttempts: number;
    workflows: number;
    workflowRuns: number;
    lessons: number;
    draftLessons: number;
    hardGates: number;
    pendingCorrections: number;
    artifacts: number;
    consultSessions: number;
    schedules: number;
  };
}

// ---- Feishu / IM Bot Gateway (v3.7) ----

export type BotPlatform = 'feishu' | 'wecom' | 'weixin';

export type BotChannelStatus = 'disconnected' | 'connecting' | 'connected' | 'error';

export type BotRoomMode = 'mention' | 'discuss';

export interface BotChannelConfig {
  id: string;
  platform: BotPlatform;
  name: string;
  appId: string;
  /** Masked secret when returned to frontend; raw secret stored in DB */
  appSecret?: string;
  hasAppSecret?: boolean;
  appSecretMasked?: string;
  enabled: boolean;
  status: BotChannelStatus;
  lastError?: string;
  defaultSpecialistId?: string;
  specialistIds?: string[];
  createdAt: string;
  updatedAt: string;
}

export interface BotRoomConfig {
  id: string;
  channelId: string;
  chatId: string;
  chatType: 'group' | 'p2p';
  title: string;
  mode: BotRoomMode;
  specialistIds: string[];
  defaultSpecialistId?: string;
  maxDiscussRounds: number;
  targetRepo?: string;
  sandbox?: SandboxMode;
  adminOpenIds: string[];
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface BotMessageRecord {
  id: string;
  roomId: string;
  platformMsgId: string;
  rootId?: string;
  parentId?: string;
  senderType: 'user' | 'specialist' | 'system';
  senderId: string;
  senderName?: string;
  specialistId?: string;
  content: string;
  engine?: EngineType;
  durationMs?: number;
  status: 'pending' | 'done' | 'error' | 'cancelled';
  errorMessage?: string;
  createdAt: string;
}

// ---- Workbench Common Preferences (app_settings) ----

export interface WorkbenchPreferences {
  defaultRepo: string;
  defaultSandbox: SandboxMode;
  defaultEffort: 'high' | 'medium' | 'low';
  defaultTimeoutSec: number;
  defaultRequireReview: boolean;
  autoExpandThinking: boolean;
  enableToastNotifications: boolean;
  updatedAt?: string;
}


