import { ConfigProvider } from 'ant-design-vue';
import zhCN from 'ant-design-vue/es/locale/zh_CN';
import { computed, defineComponent, onMounted, ref } from 'vue';
import {
  ClipboardCheck,
  GitBranch,
  Layers,
  MessageSquare,
  Plug,
  RefreshCw,
  Sparkles,
  Users,
} from 'lucide-vue-next';
import { BrandLogo } from './components/BrandLogo';
import { ConsultDrawer } from './components/consult/ConsultDrawer';
import { EngineDeviceDrawer } from './components/engine/EngineDeviceDrawer';
import { CorrectionRefineBar } from './components/learning/CorrectionRefineBar';
import { ScheduleDrawer } from './components/workflow/ScheduleDrawer';
import { useAppearancePrefs } from './composables/useAppearancePrefs';
import { useGuildStore } from './composables/useGuildStore';
import { AgentHubView } from './views/AgentHubView';
import { InterviewView } from './views/InterviewView';
import { LearningView } from './views/LearningView';
import { MissionControlView } from './views/MissionControlView';
import { RoleLibraryView } from './views/RoleLibraryView';
import { WorkflowHubView } from './views/WorkflowHubView';

const ANT_THEME = {
  token: {
    colorPrimary: '#18181b',
    colorInfo: '#2563eb',
    colorSuccess: '#059669',
    colorWarning: '#b45309',
    colorError: '#dc2626',
    colorBgLayout: '#fafafa',
    colorBgContainer: '#ffffff',
    colorTextBase: '#09090b',
    borderRadius: 7,
    fontFamily:
      "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI', 'PingFang SC', 'HarmonyOS Sans SC', system-ui, sans-serif",
  },
};

type TabKey = 'mission' | 'workflow' | 'roles' | 'interview' | 'learning' | 'agents';

const TAB_META: Record<TabKey, { group: string; label: string }> = {
  mission: { group: '工作台', label: '总控看板' },
  workflow: { group: '工作台', label: '任务流程' },
  roles: { group: '工作台', label: '百官名册' },
  interview: { group: '工作台', label: '考功试才' },
  learning: { group: '工作台', label: '史馆实录' },
  agents: { group: '引擎与系统', label: 'Agent 接入' },
};

export default defineComponent({
  name: 'App',
  setup() {
    const store = useGuildStore();
    const { prefs, updateAppearancePrefs } = useAppearancePrefs();
    const refreshing = ref(false);

    onMounted(() => {
      void store.bootstrapGuild();
    });

    const primaryEngineLabel = computed(() => {
      const pid = store.primaryEngineId.value;
      if (!pid) return '未配置主 Agent';
      const found = (store.toolchain.value?.engines || []).find((e) => e.engine === pid);
      return found ? found.displayName : pid;
    });

    function startSidebarResize(e: PointerEvent): void {
      e.preventDefault();
      const startX = e.clientX;
      const startW = prefs.sidebarWidth;
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';

      const onMove = (ev: PointerEvent) => {
        const next = Math.max(176, Math.min(296, Math.round(startW + (ev.clientX - startX))));
        updateAppearancePrefs({ sidebarWidth: next });
      };
      const onUp = () => {
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    }

    async function handleQuickRefresh(): Promise<void> {
      if (refreshing.value) return;
      refreshing.value = true;
      try {
        await Promise.all([store.refreshToolchain(), store.refreshLocalDiscovery()]);
        store.showToast('已刷新引擎状态与本机探索');
      } finally {
        refreshing.value = false;
      }
    }

    function selectTab(tab: TabKey): void {
      if (tab === 'workflow') {
        store.backToWorkflowList();
      } else {
        store.activeTab.value = tab;
      }
    }

    return () => {
      const evolutionBadge = store.pendingCorrectionsCount.value + store.draftLessonsCount.value;
      const actionCount = store.actionRequiredRuns.value.length;
      const readyCount = store.readyEngineCount.value;
      const queueActive = store.missionQueue.value.runningCount + store.missionQueue.value.queuedCount;
      const curTab = store.activeTab.value as TabKey;
      const curMeta = TAB_META[curTab] || { group: '工作台', label: 'WorthyHall' };

      const navItems: Array<{
        key: TabKey;
        label: string;
        title: string;
        icon: () => unknown;
        badge?: string;
        badgeTone?: 'warn' | 'info' | 'default';
      }> = [
        {
          key: 'mission',
          label: '总控看板',
          title: '总控看板（并发任务队列与自动验收）',
          icon: () => <Layers size={15} class="wh-side-item-icon" />,
          badge: queueActive > 0 ? `${store.missionQueue.value.runningCount}/${store.missionQueue.value.queuedCount}` : undefined,
          badgeTone: 'info',
        },
        {
          key: 'workflow',
          label: '任务流程',
          title: '任务流程（可视化多专家编排画布）',
          icon: () => <GitBranch size={15} class="wh-side-item-icon" />,
          badge: actionCount > 0 ? `${actionCount} 待处理` : store.workflows.value.length > 0 ? String(store.workflows.value.length) : undefined,
          badgeTone: actionCount > 0 ? 'warn' : 'default',
        },
        {
          key: 'roles',
          label: '百官名册',
          title: '百官名册（角色署衙）',
          icon: () => <Users size={15} class="wh-side-item-icon" />,
          badge: String(store.specialists.value.length),
        },
        {
          key: 'interview',
          label: '考功试才',
          title: '考功试才（面试与同题 PK）',
          icon: () => <ClipboardCheck size={15} class="wh-side-item-icon" />,
        },
        {
          key: 'learning',
          label: '史馆实录',
          title: '史馆实录（自主进化与硬门禁）',
          icon: () => <Sparkles size={15} class="wh-side-item-icon" />,
          badge: evolutionBadge > 0 ? String(evolutionBadge) : undefined,
          badgeTone: 'warn',
        },
      ];

      return (
        <ConfigProvider locale={zhCN} theme={ANT_THEME}>
          <div class="wh-shell is-sidebar">
            <aside class="wh-sidebar" aria-label="主侧边栏导航">
              <div class="wh-side-top">
                <button
                  type="button"
                  class="wh-brand-btn"
                  title="WorthyHall 集贤"
                  onClick={() => selectTab('workflow')}
                >
                  <BrandLogo size={22} />
                  <span class="wh-brand-name">WorthyHall</span>
                </button>
              </div>

              <nav class="wh-side-scroll" aria-label="主功能导航">
                <div class="wh-side-group">工作台</div>
                {navItems.map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    class={`wh-side-item ${curTab === item.key ? 'is-active' : ''}`}
                    title={item.title}
                    onClick={() => selectTab(item.key)}
                  >
                    {item.icon()}
                    <span class="wh-side-item-label">{item.label}</span>
                    {item.badge && (
                      <span
                        class={`wh-side-count ${
                          item.badgeTone === 'warn' ? 'is-warn' : item.badgeTone === 'info' ? 'is-info' : ''
                        }`}
                      >
                        {item.badge}
                      </span>
                    )}
                  </button>
                ))}

                <div class="wh-side-group">引擎与系统</div>
                <button
                  type="button"
                  class={`wh-side-item ${curTab === 'agents' ? 'is-active' : ''}`}
                  title="本地探索、API + Key 与自定义 CLI 接入"
                  onClick={() => selectTab('agents')}
                >
                  <Plug size={15} class="wh-side-item-icon" />
                  <span class="wh-side-item-label">Agent 接入</span>
                  <span class={`wh-side-count ${readyCount > 0 ? '' : 'is-warn'}`}>{readyCount}</span>
                </button>
              </nav>

              <div class="wh-side-foot">
                <button
                  type="button"
                  class={`wh-side-gw ${readyCount > 0 ? '' : 'is-off'}`}
                  title={`主 Agent：${primaryEngineLabel.value}（点击前往 Agent 接入）`}
                  onClick={() => selectTab('agents')}
                >
                  <span class="wh-side-gw-dot" />
                  <span class="wh-side-gw-text">
                    {readyCount > 0 ? `${primaryEngineLabel.value} · ${readyCount} 就绪` : '未接入可用引擎'}
                  </span>
                </button>
              </div>

              <div
                class="wh-side-edge"
                role="separator"
                aria-orientation="vertical"
                title="拖拽调整侧边栏宽度"
                onPointerdown={startSidebarResize}
              />
            </aside>

            <div class="wh-main-col">
              <header class="wh-header">
                <div class="wh-header-left">
                  <div class="wh-crumb" aria-label="当前位置">
                    <span class="wh-crumb-parent">{curMeta.group}</span>
                    <i class="wh-crumb-sep">/</i>
                    <span class="wh-crumb-cur">{curMeta.label}</span>
                  </div>
                </div>

                <div class="wh-header-actions">
                  <button
                    type="button"
                    class="wh-pill-btn"
                    title="随时滑出宽屏抽屉，直接向单个角色传召问策"
                    onClick={() => store.openConsultDrawer()}
                  >
                    <MessageSquare size={13} />
                    <span>传召问策</span>
                  </button>
                  <button
                    type="button"
                    class="wh-icon-btn"
                    title="刷新本机引擎与本地探索"
                    onClick={handleQuickRefresh}
                  >
                    <RefreshCw size={14} style={refreshing.value ? 'animation: spin 0.8s linear infinite;' : ''} />
                  </button>
                </div>
              </header>

              <main class="workspace-body">
                {curTab === 'mission' && <MissionControlView />}
                {curTab === 'workflow' && <WorkflowHubView />}
                {curTab === 'roles' && <RoleLibraryView />}
                {curTab === 'interview' && <InterviewView />}
                {curTab === 'learning' && <LearningView />}
                {curTab === 'agents' && <AgentHubView />}
              </main>
            </div>

            <ConsultDrawer />
            <ScheduleDrawer />
            <EngineDeviceDrawer />
            <CorrectionRefineBar />

            {store.toastMessage.value && (
              <div class="wh-toast-pill" role="status">
                <span class="wh-side-gw-dot" />
                <span>{store.toastMessage.value}</span>
              </div>
            )}
          </div>
        </ConfigProvider>
      );
    };
  },
});
