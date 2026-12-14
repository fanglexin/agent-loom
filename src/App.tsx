import { ConfigProvider, theme } from 'ant-design-vue';
import { computed, defineComponent, onMounted, ref } from 'vue';
import {
  Bot,
  ClipboardCheck,
  GitBranch,
  Layers,
  MessageSquare,
  Palette,
  Plug,
  RefreshCw,
  Settings,
  Sparkles,
  Users,
} from 'lucide-vue-next';
import { antLocale, t } from './i18n';
import { BrandLogo } from './components/BrandLogo';
import { ConsultDrawer } from './components/consult/ConsultDrawer';
import { EngineDeviceDrawer } from './components/engine/EngineDeviceDrawer';
import { CorrectionRefineBar } from './components/learning/CorrectionRefineBar';
import { SettingsModal } from './components/settings/SettingsModal';
import { ScheduleDrawer } from './components/workflow/ScheduleDrawer';
import { useAppearancePrefs } from './composables/useAppearancePrefs';
import { useGuildStore } from './composables/useGuildStore';
import { AgentHubView } from './views/AgentHubView';
import { BotsView } from './views/BotsView';
import { InterviewView } from './views/InterviewView';
import { LearningView } from './views/LearningView';
import { MissionControlView } from './views/MissionControlView';
import { RoleLibraryView } from './views/RoleLibraryView';
import { WorkflowHubView } from './views/WorkflowHubView';

const FONT_FAMILY =
  "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI', 'PingFang SC', 'HarmonyOS Sans SC', system-ui, sans-serif";

type TabKey = 'mission' | 'workflow' | 'roles' | 'interview' | 'learning' | 'bots' | 'agents';

function getTabMeta(tab: TabKey): { group: string; label: string } {
  switch (tab) {
    case 'mission':
      return { group: t('nav.group.workspace'), label: t('nav.mission') };
    case 'workflow':
      return { group: t('nav.group.workspace'), label: t('nav.workflow') };
    case 'roles':
      return { group: t('nav.group.workspace'), label: t('nav.roles') };
    case 'interview':
      return { group: t('nav.group.workspace'), label: t('nav.interview') };
    case 'learning':
      return { group: t('nav.group.workspace'), label: t('nav.learning') };
    case 'bots':
      return { group: t('nav.group.workspace'), label: t('nav.bots') };
    case 'agents':
      return { group: t('nav.group.system'), label: t('nav.agents') };
    default:
      return { group: t('nav.group.workspace'), label: t('app.brandTitle') };
  }
}

export default defineComponent({
  name: 'App',
  setup() {
    const store = useGuildStore();
    const { prefs, resolvedTheme, updateAppearancePrefs, cycleStylePreset } = useAppearancePrefs();
    const refreshing = ref(false);
    const settingsOpen = ref(false);

    const antTheme = computed(() => {
      const isDark = resolvedTheme.value === 'dark';
      const isWarm = resolvedTheme.value === 'warm';
      const borderRadius = prefs.radiusStyle === 'sharp' ? 4 : prefs.radiusStyle === 'soft' ? 10 : 7;
      return {
        algorithm: isDark ? theme.darkAlgorithm : theme.defaultAlgorithm,
        token: {
          colorPrimary: isDark ? '#60a5fa' : isWarm ? '#3b2f24' : '#18181b',
          colorInfo: isDark ? '#60a5fa' : isWarm ? '#b45309' : '#2563eb',
          colorSuccess: isDark ? '#34d399' : '#059669',
          colorWarning: isDark ? '#fbbf24' : '#b45309',
          colorError: isDark ? '#f87171' : '#dc2626',
          colorBgLayout: isDark ? '#0b0d11' : isWarm ? '#f5f1e8' : '#fafafa',
          colorBgContainer: isDark ? '#13161c' : isWarm ? '#fdfaf3' : '#ffffff',
          colorTextBase: isDark ? '#f4f4f5' : isWarm ? '#2c241b' : '#09090b',
          borderRadius,
          fontFamily: FONT_FAMILY,
        },
      };
    });

    function handleCycleStyle(): void {
      const next = cycleStylePreset();
      store.showToast(
        t('settings.styleSwitchedToast', { name: t(`settings.preset.${next.id}.name`) }),
        2200,
        true,
      );
    }

    onMounted(() => {
      void store.bootstrapGuild();
    });

    const primaryEngineLabel = computed(() => {
      const pid = store.primaryEngineId.value;
      if (!pid) return t('footer.noPrimaryEngine');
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
        store.showToast(t('header.refreshedToast'));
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
      const curMeta = getTabMeta(curTab);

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
          label: t('nav.mission'),
          title: t('nav.mission.title'),
          icon: () => <Layers size={15} class="wh-side-item-icon" />,
          badge: queueActive > 0 ? `${store.missionQueue.value.runningCount}/${store.missionQueue.value.queuedCount}` : undefined,
          badgeTone: 'info',
        },
        {
          key: 'workflow',
          label: t('nav.workflow'),
          title: t('nav.workflow.title'),
          icon: () => <GitBranch size={15} class="wh-side-item-icon" />,
          badge: actionCount > 0 ? t('nav.pendingBadge', { count: actionCount }) : store.workflows.value.length > 0 ? String(store.workflows.value.length) : undefined,
          badgeTone: actionCount > 0 ? 'warn' : 'default',
        },
        {
          key: 'roles',
          label: t('nav.roles'),
          title: t('nav.roles.title'),
          icon: () => <Users size={15} class="wh-side-item-icon" />,
          badge: String(store.specialists.value.length),
        },
        {
          key: 'interview',
          label: t('nav.interview'),
          title: t('nav.interview.title'),
          icon: () => <ClipboardCheck size={15} class="wh-side-item-icon" />,
        },
        {
          key: 'learning',
          label: t('nav.learning'),
          title: t('nav.learning.title'),
          icon: () => <Sparkles size={15} class="wh-side-item-icon" />,
          badge: evolutionBadge > 0 ? String(evolutionBadge) : undefined,
          badgeTone: 'warn',
        },
        {
          key: 'bots',
          label: t('nav.bots'),
          title: t('nav.bots.title'),
          icon: () => <Bot size={15} class="wh-side-item-icon" />,
        },
      ];

      const isTopbar = prefs.navLayout === 'topbar';
      const currentStyleName =
        prefs.presetId === 'custom'
          ? t('settings.preset.customBadge')
          : prefs.presetId === 'system'
            ? t('settings.theme.system')
            : t(`settings.preset.${prefs.presetId}.name`);

      return (
        <ConfigProvider locale={antLocale.value} theme={antTheme.value}>
          <div class={`wh-shell ${isTopbar ? 'is-topbar' : 'is-sidebar'}`}>
            {!isTopbar && (
              <aside class="wh-sidebar" aria-label={t('nav.sidebarAria')}>
                <div class="wh-side-top">
                  <button
                    type="button"
                    class="wh-brand-btn"
                    title={t('app.brandTitle')}
                    onClick={() => selectTab('workflow')}
                  >
                    <BrandLogo size={22} />
                    <span class="wh-brand-name">AgentLoom</span>
                  </button>
                </div>

                <nav class="wh-side-scroll" aria-label={t('nav.mainAria')}>
                  <div class="wh-side-group">{t('nav.group.workspace')}</div>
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

                  <div class="wh-side-group">{t('nav.group.system')}</div>
                  <button
                    type="button"
                    class={`wh-side-item ${curTab === 'agents' ? 'is-active' : ''}`}
                    title={t('nav.agents.title')}
                    onClick={() => selectTab('agents')}
                  >
                    <Plug size={15} class="wh-side-item-icon" />
                    <span class="wh-side-item-label">{t('nav.agents')}</span>
                    <span class={`wh-side-count ${readyCount > 0 ? '' : 'is-warn'}`}>{readyCount}</span>
                  </button>
                </nav>

                <div class="wh-side-foot">
                  <button
                    type="button"
                    class={`wh-side-gw ${readyCount > 0 ? '' : 'is-off'}`}
                    title={t('footer.primaryEngineTitle', { name: primaryEngineLabel.value })}
                    onClick={() => selectTab('agents')}
                  >
                    <span class="wh-side-gw-dot" />
                    <span class="wh-side-gw-text">
                      {readyCount > 0
                        ? t('footer.readyCount', { name: primaryEngineLabel.value, count: readyCount })
                        : t('footer.noReadyEngine')}
                    </span>
                  </button>
                </div>

                <div
                  class="wh-side-edge"
                  role="separator"
                  aria-orientation="vertical"
                  title={t('nav.resizeTitle')}
                  onPointerdown={startSidebarResize}
                />
              </aside>
            )}

            <div class="wh-main-col">
              <header class="wh-header">
                {isTopbar ? (
                  <>
                    <div class="wh-topbar-brand">
                      <button
                        type="button"
                        class="wh-brand-btn"
                        title={t('app.brandTitle')}
                        onClick={() => selectTab('workflow')}
                      >
                        <BrandLogo size={20} />
                        <span class="wh-brand-name">AgentLoom</span>
                      </button>
                    </div>
                    <nav class="wh-topbar-nav" aria-label={t('nav.mainAria')}>
                      {navItems.map((item) => (
                        <button
                          key={item.key}
                          type="button"
                          class={`wh-topbar-item ${curTab === item.key ? 'is-active' : ''}`}
                          title={item.title}
                          onClick={() => selectTab(item.key)}
                        >
                          {item.icon()}
                          <span>{item.label}</span>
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
                      <button
                        type="button"
                        class={`wh-topbar-item ${curTab === 'agents' ? 'is-active' : ''}`}
                        title={t('nav.agents.title')}
                        onClick={() => selectTab('agents')}
                      >
                        <Plug size={15} class="wh-side-item-icon" />
                        <span>{t('nav.agents')}</span>
                        <span class={`wh-side-count ${readyCount > 0 ? '' : 'is-warn'}`}>{readyCount}</span>
                      </button>
                    </nav>
                  </>
                ) : (
                  <div class="wh-header-left">
                    <div class="wh-crumb" aria-label={t('nav.breadcrumbAria')}>
                      <span class="wh-crumb-parent">{curMeta.group}</span>
                      <i class="wh-crumb-sep">/</i>
                      <span class="wh-crumb-cur">{curMeta.label}</span>
                    </div>
                  </div>
                )}

                <div class="wh-header-actions">
                  <button
                    type="button"
                    class="wh-pill-btn"
                    title={t('header.consult.title')}
                    onClick={() => store.openConsultDrawer()}
                  >
                    <MessageSquare size={13} />
                    <span>{t('header.consult')}</span>
                  </button>
                  <button
                    type="button"
                    class="wh-icon-btn"
                    title={t('header.quickStyle.title', { name: currentStyleName })}
                    aria-label={t('header.quickStyle.title', { name: currentStyleName })}
                    onClick={handleCycleStyle}
                  >
                    <Palette size={14} />
                  </button>
                  <button
                    type="button"
                    class="wh-icon-btn"
                    title={t('settings.title')}
                    aria-label={t('settings.title')}
                    onClick={() => { settingsOpen.value = true; }}
                  >
                    <Settings size={14} />
                  </button>
                  <button
                    type="button"
                    class="wh-icon-btn"
                    title={t('header.refresh.title')}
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
                {curTab === 'bots' && <BotsView />}
                {curTab === 'agents' && <AgentHubView />}
              </main>
            </div>

            <ConsultDrawer />
            <ScheduleDrawer />
            <EngineDeviceDrawer />
            <CorrectionRefineBar />
            <SettingsModal
              open={settingsOpen.value}
              onClose={() => { settingsOpen.value = false; }}
            />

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
