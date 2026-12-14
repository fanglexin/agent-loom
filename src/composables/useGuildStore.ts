import { message } from 'ant-design-vue';
import { computed, reactive, ref } from 'vue';
import type {
  CorrectionInboxItem,
  DagWorkflow,
  HardGateRule,
  InstalledSkillInfo,
  LessonRecord,
  LocalDiscoveryItem,
  MissionQueueSnapshot,
  NodeRunRecord,
  SpecialistProfile,
  StorageInfo,
  ToolchainStatus,
  TraceEvent,
  WorkbenchPreferences,
  WorkflowRunRecord,
  WorkflowSchedule,
} from '../../shared/types';
import { artifactsApi } from '../api/artifactsApi';
import { memoryApi } from '../api/memoryApi';
import { missionsApi } from '../api/missionsApi';
import { schedulesApi } from '../api/scheduleApi';
import { specialistsApi } from '../api/specialistsApi';
import { systemApi } from '../api/systemApi';
import { workflowsApi } from '../api/workflowsApi';
import { resolveApiUrl } from '../utils/nativeBridge';
import { t, tx } from '../i18n';

export type GuildTab = 'mission' | 'workflow' | 'roles' | 'interview' | 'learning' | 'bots' | 'agents';

export interface LiveInterviewStreamState {
  active: boolean;
  attemptId: string;
  specialistId: string;
  specialistName: string;
  engine: string;
  caseTitle: string;
  injectedLessonIds: string[];
  thinking: string;
  response: string;
  traceEvents: TraceEvent[];
}

export interface NodeLiveStreamBuffer {
  thinking: string;
  response: string;
  traceEvents: TraceEvent[];
}

const activeTab = ref<GuildTab>('workflow');
const specialists = ref<SpecialistProfile[]>([]);
const workflows = ref<DagWorkflow[]>([]);
const runs = ref<WorkflowRunRecord[]>([]);
const lessons = ref<LessonRecord[]>([]);
const hardGates = ref<HardGateRule[]>([]);
const corrections = ref<CorrectionInboxItem[]>([]);
const installedSkills = ref<InstalledSkillInfo[]>([]);
const artifactCountsBySp = ref<Record<string, number>>({});
const schedules = ref<WorkflowSchedule[]>([]);
const missionQueue = ref<MissionQueueSnapshot>({
  paused: false,
  queuedCount: 0,
  runningCount: 0,
  engineSlots: [],
  lockedDirectories: [],
});
const toolchain = ref<ToolchainStatus | null>(null);
const localDiscovery = ref<LocalDiscoveryItem[]>([]);
const storageInfo = ref<StorageInfo | null>(null);
const sidebarCollapsed = ref<boolean>(false);

// Homepage starts on Workflow List View (workflowDetailOpen = false); clicking a card opens its detail!
const activeWorkflowId = ref<string>('');
const workflowDetailOpen = ref<boolean>(false);
const pendingRequirementDraft = ref<string>('');
const focusNodeIdRequest = ref<string>('');
const focusRunIdRequest = ref<string>('');
const workflowViewModeRequest = ref<'' | 'edit' | 'run'>('');

const selectedSpecialistId = ref<string>('chief-interviewer');
const engineDrawerOpen = ref<boolean>(false);
const scheduleDrawerOpen = ref<boolean>(false);

// Direct Consult Slide-Over Drawer state
const consultDrawerOpen = ref<boolean>(false);
const consultSpecialistId = ref<string>('');
const consultInitialRepo = ref<string>('');

const toastMessage = ref<string>('');
let toastTimer: ReturnType<typeof setTimeout> | null = null;

const workbenchPreferences = ref<WorkbenchPreferences>({
  defaultRepo: '',
  defaultSandbox: 'read-only',
  defaultEffort: 'high',
  defaultTimeoutSec: 300,
  defaultRequireReview: true,
  autoExpandThinking: false,
  enableToastNotifications: true,
});

const liveStream = reactive<LiveInterviewStreamState>({
  active: false,
  attemptId: '',
  specialistId: '',
  specialistName: '',
  engine: '',
  caseTitle: '',
  injectedLessonIds: [],
  thinking: '',
  response: '',
  traceEvents: [],
});

const nodeStreamMap = reactive<Record<string, NodeLiveStreamBuffer>>({});
const consultLiveStream = reactive<{
  sessionId: string;
  active: boolean;
  thinking: string;
  response: string;
  traceEvents: TraceEvent[];
}>({
  sessionId: '',
  active: false,
  thinking: '',
  response: '',
  traceEvents: [],
});

const latestReminder = ref<CorrectionInboxItem | null>(null);

export function showToast(msg: string, ms: number = 3200, force = false): void {
  toastMessage.value = '';
  if (toastTimer) clearTimeout(toastTimer);
  if (!force && !workbenchPreferences.value.enableToastNotifications) return;
  void message.info({ content: msg, duration: Math.max(1.5, ms / 1000) });
}

let eventSource: EventSource | null = null;

export function connectGuildEvents(): void {
  if (eventSource) return;
  eventSource = new EventSource(resolveApiUrl('/api/events'));

  const upsertRun = (run: WorkflowRunRecord) => {
    const idx = runs.value.findIndex((r) => r.id === run.id);
    if (idx === -1) {
      runs.value = [run, ...runs.value];
    } else {
      const next = [...runs.value];
      next[idx] = run;
      runs.value = next;
    }
  };

  eventSource.addEventListener('run:start', (e) => {
    const run = JSON.parse((e as MessageEvent).data) as WorkflowRunRecord;
    upsertRun(run);
  });

  eventSource.addEventListener('run:queued', (e) => {
    const run = JSON.parse((e as MessageEvent).data) as WorkflowRunRecord;
    upsertRun(run);
  });

  eventSource.addEventListener('queue:update', (e) => {
    const snap = JSON.parse((e as MessageEvent).data) as MissionQueueSnapshot;
    missionQueue.value = snap;
  });

  eventSource.addEventListener('node:update', (e) => {
    const { runId, node } = JSON.parse((e as MessageEvent).data) as {
      runId: string;
      node: NodeRunRecord;
    };
    const idx = runs.value.findIndex((r) => r.id === runId);
    if (idx !== -1) {
      const copy: WorkflowRunRecord = {
        ...runs.value[idx],
        nodes: { ...runs.value[idx].nodes, [node.nodeId]: node },
      };
      const next = [...runs.value];
      next[idx] = copy;
      runs.value = next;
    }
  });

  eventSource.addEventListener('node:stream', (e) => {
    const { runId, nodeId, channel, delta } = JSON.parse((e as MessageEvent).data) as {
      runId: string;
      nodeId: string;
      channel: 'thinking' | 'response';
      delta: string;
    };
    const key = `${runId}:${nodeId}`;
    if (!nodeStreamMap[key]) nodeStreamMap[key] = { thinking: '', response: '', traceEvents: [] };
    if (channel === 'thinking') nodeStreamMap[key].thinking += delta;
    else nodeStreamMap[key].response += delta;
  });

  eventSource.addEventListener('node:trace', (e) => {
    const { runId, nodeId, event } = JSON.parse((e as MessageEvent).data) as {
      runId: string;
      nodeId: string;
      event: TraceEvent;
    };
    if (!event) return;
    const key = `${runId}:${nodeId}`;
    if (!nodeStreamMap[key]) nodeStreamMap[key] = { thinking: '', response: '', traceEvents: [] };
    nodeStreamMap[key].traceEvents = [...nodeStreamMap[key].traceEvents, event];
  });

  eventSource.addEventListener('node:peer_rejected', (e) => {
    const { entry } = JSON.parse((e as MessageEvent).data) as { entry: { fromLabel: string; reason: string } };
    showToast(
      tx(
        `↩ 专家互审打回：「${entry.fromLabel}」打回上游返工（${entry.reason.slice(0, 40)}）`,
        `↩ Peer review rejected: "${entry.fromLabel}" sent work back upstream (${entry.reason.slice(0, 40)})`,
      ),
      4500,
    );
  });

  eventSource.addEventListener('run:waiting_approval', (e) => {
    const { run } = JSON.parse((e as MessageEvent).data) as { run: WorkflowRunRecord };
    upsertRun(run);
    const label = run.nodes[run.pendingApprovalNodeId || '']?.label || '';
    showToast(
      run.status === 'waiting_input'
        ? tx(`🙋 「${label}」需要你补充外部资源`, `🙋 "${label}" needs external resources from you`)
        : tx(`⚑ 关键节点「${label}」等待你的审校与放行`, `⚑ Checkpoint "${label}" is awaiting your approval`),
      4500,
    );
  });

  eventSource.addEventListener('run:done', (e) => {
    const run = JSON.parse((e as MessageEvent).data) as WorkflowRunRecord;
    upsertRun(run);
    void refreshStorage();
    void refreshArtifactCounts();
  });

  eventSource.addEventListener('schedule:triggered', (e) => {
    const { schedule } = JSON.parse((e as MessageEvent).data) as { schedule: WorkflowSchedule };
    void refreshSchedules();
    showToast(
      tx(
        `⏰ 定时任务「${schedule.name}」已自动触发执行`,
        `⏰ Scheduled task "${schedule.name}" triggered automatically`,
      ),
      4000,
    );
  });

  eventSource.addEventListener('correction:created', (e) => {
    const item = JSON.parse((e as MessageEvent).data) as CorrectionInboxItem;
    if (!corrections.value.some((c) => c.id === item.id)) {
      corrections.value = [item, ...corrections.value];
    }
    latestReminder.value = item;
  });

  eventSource.addEventListener('consult:start', (e) => {
    const d = JSON.parse((e as MessageEvent).data);
    consultLiveStream.sessionId = d.sessionId || '';
    consultLiveStream.active = true;
    consultLiveStream.thinking = '';
    consultLiveStream.response = '';
    consultLiveStream.traceEvents = [];
  });

  eventSource.addEventListener('consult:trace', (e) => {
    const d = JSON.parse((e as MessageEvent).data);
    if (d.event) consultLiveStream.traceEvents = [...consultLiveStream.traceEvents, d.event];
  });

  eventSource.addEventListener('consult:chunk', (e) => {
    const d = JSON.parse((e as MessageEvent).data);
    if (d.channel === 'thinking') consultLiveStream.thinking += String(d.delta || '');
    else consultLiveStream.response += String(d.delta || '');
  });

  eventSource.addEventListener('consult:done', () => {
    consultLiveStream.active = false;
    void refreshStorage();
    void refreshArtifactCounts();
  });

  eventSource.addEventListener('interview:start', (e) => {
    const d = JSON.parse((e as MessageEvent).data);
    liveStream.active = true;
    liveStream.attemptId = d.attemptId || '';
    liveStream.specialistId = d.specialistId || '';
    liveStream.specialistName = d.specialistName || '';
    liveStream.engine = d.engine || '';
    liveStream.caseTitle = d.caseTitle || '';
    liveStream.injectedLessonIds = d.injectedLessonIds || [];
    liveStream.thinking = '';
    liveStream.response = '';
    liveStream.traceEvents = [];
  });

  eventSource.addEventListener('interview:trace', (e) => {
    const d = JSON.parse((e as MessageEvent).data);
    if (d.event) liveStream.traceEvents = [...liveStream.traceEvents, d.event];
  });

  eventSource.addEventListener('interview:chunk', (e) => {
    const d = JSON.parse((e as MessageEvent).data);
    if (d.channel === 'thinking') liveStream.thinking += String(d.delta || '');
    else liveStream.response += String(d.delta || '');
  });

  eventSource.addEventListener('interview:done', () => {
    liveStream.active = false;
    void refreshSpecialists();
    void refreshStorage();
  });
}

export async function refreshSpecialists(): Promise<void> {
  specialists.value = await specialistsApi.list();
  if (
    specialists.value.length > 0 &&
    !specialists.value.some((s) => s.id === selectedSpecialistId.value)
  ) {
    selectedSpecialistId.value = specialists.value[0].id;
  }
}

export async function refreshWorkflows(): Promise<void> {
  workflows.value = await workflowsApi.list();
  if (
    workflows.value.length > 0 &&
    !workflows.value.some((w) => w.id === activeWorkflowId.value)
  ) {
    activeWorkflowId.value = workflows.value[0].id;
  }
}

export async function refreshRuns(): Promise<void> {
  runs.value = await workflowsApi.listRuns({ archived: 'exclude', limit: 200 });
}

export async function refreshMemory(): Promise<void> {
  const [ls, hg, cors] = await Promise.all([
    memoryApi.listLessons(),
    memoryApi.listHardGates(),
    memoryApi.listCorrections(),
  ]);
  lessons.value = ls;
  hardGates.value = hg;
  corrections.value = cors;
}

export async function refreshToolchain(): Promise<void> {
  toolchain.value = await systemApi.getToolchain();
}

export async function refreshLocalDiscovery(): Promise<void> {
  const res = await systemApi.discoverLocalTools();
  localDiscovery.value = res.items;
}

export async function refreshStorage(): Promise<void> {
  storageInfo.value = await systemApi.getStorageInfo();
}

export async function refreshSkills(): Promise<void> {
  installedSkills.value = await systemApi.getSkills();
}

export async function refreshArtifactCounts(): Promise<void> {
  artifactCountsBySp.value = await artifactsApi.countsBySpecialist();
}

export async function refreshSchedules(): Promise<void> {
  schedules.value = await schedulesApi.list();
}

export async function refreshMissionQueue(): Promise<void> {
  try {
    missionQueue.value = await missionsApi.getQueue();
  } catch {
    // ignore
  }
}

export async function refreshWorkbenchPreferences(): Promise<void> {
  try {
    workbenchPreferences.value = await systemApi.getWorkbenchPreferences();
  } catch {
    // keep defaults if endpoint unavailable
  }
}

export async function updateWorkbenchPreferences(patch: Partial<WorkbenchPreferences>): Promise<WorkbenchPreferences> {
  const saved = await systemApi.updateWorkbenchPreferences(patch);
  workbenchPreferences.value = saved;
  return saved;
}

export async function bootstrapGuild(): Promise<void> {
  await Promise.all([
    refreshSpecialists(),
    refreshWorkflows(),
    refreshRuns(),
    refreshMemory(),
    refreshToolchain(),
    refreshStorage(),
    refreshSkills(),
    refreshArtifactCounts(),
    refreshSchedules(),
    refreshMissionQueue(),
    refreshWorkbenchPreferences(),
  ]);
  connectGuildEvents();
}

export function useGuildStore() {
  const activeWorkflow = computed(
    () => workflows.value.find((w) => w.id === activeWorkflowId.value) || workflows.value[0] || null,
  );
  const selectedSpecialist = computed(
    () =>
      specialists.value.find((s) => s.id === selectedSpecialistId.value) ||
      specialists.value[0] ||
      null,
  );
  const actionRequiredRuns = computed(() =>
    runs.value.filter(
      (r) =>
        (r.status === 'waiting_approval' || r.status === 'waiting_input') &&
        r.pendingApprovalNodeId,
    ),
  );
  const pendingApprovalRun = computed(() => actionRequiredRuns.value[0] || null);
  const pendingCorrectionsCount = computed(
    () => corrections.value.filter((c) => c.status === 'pending').length,
  );
  const draftLessonsCount = computed(
    () => lessons.value.filter((l) => l.tier === 'draft').length,
  );
  const configurableEngines = computed(() =>
    (toolchain.value?.engines || []).filter((e) => e.engine !== 'deterministic'),
  );
  const availableAiEngines = computed(() =>
    configurableEngines.value.filter((e) => e.available),
  );
  const readyEngineCount = computed(() => availableAiEngines.value.length);
  const primaryEngineId = computed(() => toolchain.value?.primaryEngineId || null);
  const primaryEngine = computed(
    () =>
      configurableEngines.value.find((e) => e.engine === primaryEngineId.value) ||
      availableAiEngines.value[0] ||
      null,
  );

  function formatEngineLabel(engineId?: string | null): string {
    if (!engineId || engineId === 'primary') {
      return primaryEngine.value
        ? tx(`跟随主 Agent · ${primaryEngine.value.displayName}`, `Follow Primary · ${primaryEngine.value.displayName}`)
        : t('common.followPrimary');
    }
    const found = (toolchain.value?.engines || []).find((e) => e.engine === engineId);
    return found ? found.displayName : engineId;
  }

  async function setPrimaryEngine(engineId: string): Promise<void> {
    const res = await systemApi.setPrimaryEngine(engineId);
    toolchain.value = res.toolchain;
    const found = res.toolchain.engines.find((e) => e.engine === engineId);
    const name = found?.displayName || engineId;
    showToast(tx(`已将「${name}」设为全局主 Agent`, `Set "${name}" as the global Primary Agent`));
  }

  function openWorkflowDetail(
    workflowId: string,
    focusNodeId?: string,
    opts?: { runId?: string; mode?: 'edit' | 'run' },
  ): void {
    activeWorkflowId.value = workflowId;
    workflowDetailOpen.value = true;
    activeTab.value = 'workflow';
    focusNodeIdRequest.value = focusNodeId || '';
    focusRunIdRequest.value = opts?.runId || '';
    workflowViewModeRequest.value = opts?.mode || '';
  }

  function backToWorkflowList(): void {
    workflowDetailOpen.value = false;
    activeTab.value = 'workflow';
  }

  function openConsultDrawer(specialistId?: string, targetRepo?: string): void {
    if (specialistId) consultSpecialistId.value = specialistId;
    else if (!consultSpecialistId.value && specialists.value.length > 0) {
      consultSpecialistId.value =
        specialists.value.find((s) => !s.isMetaInterviewer)?.id || specialists.value[0].id;
    }
    consultInitialRepo.value = targetRepo ?? '';
    consultDrawerOpen.value = true;
  }

  function launchRequirementInWorkflow(requirementText: string, workflowId?: string): void {
    pendingRequirementDraft.value = requirementText;
    const targetWfId = workflowId || activeWorkflowId.value || workflows.value[0]?.id;
    if (targetWfId) {
      activeWorkflowId.value = targetWfId;
      workflowDetailOpen.value = true;
      focusNodeIdRequest.value = '__START__';
    }
    consultDrawerOpen.value = false;
    activeTab.value = 'workflow';
  }

  function goToInterview(specialistId: string): void {
    selectedSpecialistId.value = specialistId;
    activeTab.value = 'interview';
  }

  async function addSpecialistToActiveWorkflow(sp: SpecialistProfile): Promise<void> {
    const wf = activeWorkflow.value;
    if (!wf) {
      showToast(tx('请先在任务流程页创建一个流程', 'Please create a workflow in the Workflows tab first'));
      return;
    }
    const maxX = wf.nodes.reduce((m, n) => Math.max(m, n.position.x), 240);
    const nodeId = `node-${sp.id}-${Date.now().toString(36).slice(-3)}`;
    const nextWf: DagWorkflow = {
      ...wf,
      nodes: [
        ...wf.nodes,
        {
          id: nodeId,
          specialistId: sp.id,
          label: sp.personaName || sp.name,
          moduleKey: `${wf.id}:${nodeId}`,
          inheritModuleContext: true,
          maxRejectLoops: 2,
          position: { x: maxX + 270, y: 120 + (wf.nodes.length % 3) * 110 },
          enabled: true,
          requireApproval: false,
        },
      ],
    };
    const saved = await workflowsApi.save(wf.id, nextWf);
    workflows.value = workflows.value.map((w) => (w.id === saved.id ? saved : w));
    openWorkflowDetail(saved.id, nodeId);
    showToast(
      tx(
        `已将「${sp.personaName || sp.name}」加入流程「${wf.name}」`,
        `Added "${sp.personaName || sp.name}" to workflow "${wf.name}"`,
      ),
    );
  }

  return {
    activeTab,
    specialists,
    workflows,
    runs,
    lessons,
    hardGates,
    corrections,
    installedSkills,
    artifactCountsBySp,
    schedules,
    missionQueue,
    toolchain,
    localDiscovery,
    storageInfo,
    sidebarCollapsed,
    configurableEngines,
    availableAiEngines,
    readyEngineCount,
    primaryEngineId,
    primaryEngine,
    formatEngineLabel,
    setPrimaryEngine,
    activeWorkflowId,
    activeWorkflow,
    workflowDetailOpen,
    pendingRequirementDraft,
    focusNodeIdRequest,
    focusRunIdRequest,
    workflowViewModeRequest,
    selectedSpecialistId,
    selectedSpecialist,
    engineDrawerOpen,
    scheduleDrawerOpen,
    consultDrawerOpen,
    consultSpecialistId,
    consultInitialRepo,
    consultLiveStream,
    toastMessage,
    workbenchPreferences,
    liveStream,
    nodeStreamMap,
    latestReminder,
    actionRequiredRuns,
    pendingApprovalRun,
    pendingCorrectionsCount,
    draftLessonsCount,
    showToast,
    openWorkflowDetail,
    backToWorkflowList,
    openConsultDrawer,
    launchRequirementInWorkflow,
    goToInterview,
    addSpecialistToActiveWorkflow,
    refreshSpecialists,
    refreshWorkflows,
    refreshRuns,
    refreshMemory,
    refreshToolchain,
    refreshLocalDiscovery,
    refreshStorage,
    refreshSkills,
    refreshArtifactCounts,
    refreshSchedules,
    refreshMissionQueue,
    refreshWorkbenchPreferences,
    updateWorkbenchPreferences,
    bootstrapGuild,
  };
}
