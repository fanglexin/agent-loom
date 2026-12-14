import type {
  AppErrorCode,
  BotChannelConfig,
  BotMessageRecord,
  BotRoomConfig,
  ConsultMessage,
  ConsultSession,
  CorrectionInboxItem,
  DagWorkflow,
  DeviceEngineConfig,
  EngineType,
  HardGateRule,
  HarnessErrorStat,
  InterviewAttempt,
  LessonRecord,
  NodeExecutionHistoryItem,
  ProjectVerificationProfile,
  SpecialistArtifactRecord,
  SpecialistProfile,
  StorageInfo,
  WorkflowRunRecord,
  WorkflowSchedule,
} from '../../shared/types.js';
import type { GuildPaths } from './paths.js';

export class AppError extends Error {
  constructor(
    public readonly code: AppErrorCode,
    message: string,
    public readonly statusCode: number = 400,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export interface ArtifactFilter {
  specialistId?: string;
  moduleKey?: string;
  source?: SpecialistArtifactRecord['source'];
  humanEdited?: boolean;
  q?: string;
  limit?: number;
}

export interface IGuildRepository {
  readonly paths: GuildPaths;
  close(): void;

  // Device-bound & user-configured engines (API + Local CLI)
  listDeviceEngines(): DeviceEngineConfig[];
  getDeviceEngine(engine: EngineType): DeviceEngineConfig | undefined;
  upsertDeviceEngine(config: DeviceEngineConfig): DeviceEngineConfig;
  deleteDeviceEngine(engine: EngineType): boolean;

  // Global app settings & Primary Agent
  getSetting(key: string): string | undefined;
  setSetting(key: string, value: string): void;
  deleteSetting(key: string): void;
  getPrimaryEngineId(): EngineType | null;
  setPrimaryEngineId(engine: EngineType | null): void;

  // Specialist roles (editable, cloneable, removable)
  listSpecialists(): SpecialistProfile[];
  getSpecialist(id: string): SpecialistProfile | undefined;
  createSpecialist(profile: SpecialistProfile): SpecialistProfile;
  updateSpecialist(id: string, patch: Partial<SpecialistProfile>): SpecialistProfile | undefined;
  deleteSpecialist(id: string): boolean;

  // Permanent interview attempts (no truncation)
  listInterviewAttempts(specialistId: string): InterviewAttempt[];
  getInterviewAttempt(attemptId: string): InterviewAttempt | undefined;
  addInterviewAttempt(attempt: InterviewAttempt): InterviewAttempt;
  updateInterviewAttempt(
    attemptId: string,
    patch: Partial<Pick<InterviewAttempt, 'score' | 'verdict' | 'reviewerNotes' | 'interviewerEval'>>,
  ): InterviewAttempt | undefined;

  // DAG workflows
  listWorkflows(): DagWorkflow[];
  getWorkflow(id: string): DagWorkflow | undefined;
  upsertWorkflow(workflow: DagWorkflow): DagWorkflow;
  deleteWorkflow(id: string): boolean;

  // Workflow runs & node executions
  listRuns(
    limitOrFilter?:
      | number
      | {
          workflowId?: string;
          q?: string;
          status?: string;
          includeDryRun?: boolean;
          archived?: 'exclude' | 'only' | 'all';
          limit?: number;
          offset?: number;
        },
  ): WorkflowRunRecord[];
  listRunsPaged(filter?: {
    workflowId?: string;
    q?: string;
    status?: string;
    includeDryRun?: boolean;
    archived?: 'exclude' | 'only' | 'all';
    limit?: number;
    offset?: number;
  }): { items: WorkflowRunRecord[]; total: number; limit: number; offset: number };
  getRun(runId: string): WorkflowRunRecord | undefined;
  saveRun(run: WorkflowRunRecord): WorkflowRunRecord;
  setRunArchived(runId: string, archived: boolean): WorkflowRunRecord | undefined;
  archiveRunsByStatus(statuses: WorkflowRunRecord['status'][]): number;
  listNodeExecutionHistory(filter: {
    workflowId: string;
    nodeId?: string;
    specialistId?: string;
    includeDryRun?: boolean;
    limit?: number;
  }): NodeExecutionHistoryItem[];

  // Lessons & FTS5 search (supports specialistId & moduleKey)
  listLessons(filter?: { specialistId?: string; moduleKey?: string; tier?: LessonRecord['tier'] }): LessonRecord[];
  getLesson(id: string): LessonRecord | undefined;
  findLessonByFingerprint(fingerprint: string): LessonRecord | undefined;
  upsertLesson(lesson: LessonRecord): LessonRecord;
  searchLessons(query: string, specialistId?: string, limit?: number): LessonRecord[];

  // L3 deterministic hard gates
  listHardGates(): HardGateRule[];
  upsertHardGate(gate: HardGateRule): HardGateRule;

  // Human correction inbox (3-stage evolution pipeline)
  listCorrections(status?: CorrectionInboxItem['status']): CorrectionInboxItem[];
  getCorrection(id: string): CorrectionInboxItem | undefined;
  createCorrection(item: CorrectionInboxItem): CorrectionInboxItem;
  updateCorrection(
    id: string,
    patch: Partial<Pick<CorrectionInboxItem, 'status' | 'lessonId' | 'rawFeedback'>>,
  ): CorrectionInboxItem | undefined;

  // v3.1: Direct Consult Multi-Turn Sessions
  listConsultSessions(specialistId?: string): ConsultSession[];
  getConsultSession(sessionId: string): ConsultSession | undefined;
  createConsultSession(session: ConsultSession): ConsultSession;
  updateConsultSession(
    sessionId: string,
    patch: Partial<Pick<ConsultSession, 'title' | 'targetRepo' | 'sandbox' | 'moduleKey'>>,
  ): ConsultSession | undefined;
  deleteConsultSession(sessionId: string): boolean;
  addConsultMessage(message: ConsultMessage): ConsultMessage;
  listConsultMessages(sessionId: string): ConsultMessage[];

  // v3.1: Permanent Specialist Final Deliverables Archive + FTS5
  listArtifacts(filter?: ArtifactFilter): SpecialistArtifactRecord[];
  getArtifact(id: string): SpecialistArtifactRecord | undefined;
  upsertArtifact(artifact: SpecialistArtifactRecord): SpecialistArtifactRecord;
  countArtifactsBySpecialist(): Record<string, number>;

  // v3.2: Recent Directories & Recurring Workflow Schedules
  listRecentDirectories(limit?: number): string[];
  touchRecentDirectory(dirPath: string): void;
  listSchedules(): WorkflowSchedule[];
  getSchedule(id: string): WorkflowSchedule | undefined;
  upsertSchedule(schedule: WorkflowSchedule): WorkflowSchedule;
  deleteSchedule(id: string): boolean;
  deleteSchedulesByWorkflow(workflowId: string): number;

  // v3.3: Harness high-signal error stats & per-project verification profiles
  getHarnessErrorStat(fingerprint: string): HarnessErrorStat | undefined;
  upsertHarnessErrorStat(stat: HarnessErrorStat): HarnessErrorStat;
  listHarnessErrorStats(projectRepo?: string, limit?: number): HarnessErrorStat[];
  markHarnessErrorDismissedByCorrection(correctionId: string): void;
  getProjectVerificationProfile(projectRepo: string): ProjectVerificationProfile | undefined;
  saveProjectVerificationProfile(profile: ProjectVerificationProfile): ProjectVerificationProfile;
  listProjectVerificationProfiles(): ProjectVerificationProfile[];

  // Migration marker & storage inspection
  hasMigration(id: string): boolean;
  recordMigration(id: string): void;
  getStorageInfo(): StorageInfo;

  // Feishu / IM Bot Gateway
  listBotChannels(): BotChannelConfig[];
  getBotChannel(id: string): BotChannelConfig | undefined;
  upsertBotChannel(channel: BotChannelConfig): BotChannelConfig;
  deleteBotChannel(id: string): boolean;

  listBotRooms(channelId?: string): BotRoomConfig[];
  getBotRoom(id: string): BotRoomConfig | undefined;
  getBotRoomByChat(channelId: string, chatId: string): BotRoomConfig | undefined;
  upsertBotRoom(room: BotRoomConfig): BotRoomConfig;
  deleteBotRoom(id: string): boolean;

  listBotMessages(roomId?: string, limit?: number): BotMessageRecord[];
  getBotMessageByPlatformId(platformMsgId: string): BotMessageRecord | undefined;
  upsertBotMessage(msg: BotMessageRecord): BotMessageRecord;
}
