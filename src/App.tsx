import { defineComponent, onMounted } from 'vue';
import {
  ClipboardCheck,
  GitBranch,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Plug,
  Sparkles,
  Users,
} from 'lucide-vue-next';
import { ConsultDrawer } from './components/consult/ConsultDrawer';
import { EngineDeviceDrawer } from './components/engine/EngineDeviceDrawer';
import { CorrectionRefineBar } from './components/learning/CorrectionRefineBar';
import { ScheduleDrawer } from './components/workflow/ScheduleDrawer';
import { useGuildStore } from './composables/useGuildStore';
import { AgentHubView } from './views/AgentHubView';
import { InterviewView } from './views/InterviewView';
import { LearningView } from './views/LearningView';
import { RoleLibraryView } from './views/RoleLibraryView';
import { WorkflowHubView } from './views/WorkflowHubView';

export default defineComponent({
  name: 'App',
  setup() {
    const store = useGuildStore();

    onMounted(() => {
      void store.bootstrapGuild();
    });

    return () => {
      const evolutionBadge = store.pendingCorrectionsCount.value + store.draftLessonsCount.value;
      const actionCount = store.actionRequiredRuns.value.length;
      const readyCount = store.readyEngineCount.value;
      const collapsed = store.sidebarCollapsed.value;

      return (
        <div class="app-shell">
          <aside class={`app-sidebar ${collapsed ? 'is-collapsed' : ''}`} aria-label="主侧边栏导航">
            <div class="sidebar-top">
              <div
                class="brand"
                style="cursor:pointer;"
                title="Agent Guild Studio"
                onClick={() => store.backToWorkflowList()}
              >
                <div class="brand-mark">AG</div>
                {!collapsed && (
                  <div style="min-width:0;">
                    <div class="brand-title">Agent Guild</div>
                    <div class="brand-sub">三省六部 · 智能体署衙</div>
                  </div>
                )}
              </div>
              <button
                type="button"
                class="sidebar-collapse-btn"
                title={collapsed ? '展开侧边栏' : '收起侧边栏'}
                onClick={() => (store.sidebarCollapsed.value = !collapsed)}
              >
                {collapsed ? <PanelLeftOpen size={15} /> : <PanelLeftClose size={15} />}
              </button>
            </div>

            <div class="sidebar-cta-wrap">
              <button
                type="button"
                class={`sidebar-cta-btn ${collapsed ? 'is-icon-only' : ''}`}
                title="随时滑出宽屏抽屉，直接向单个同僚传召问策"
                onClick={() => store.openConsultDrawer()}
              >
                <MessageSquare size={15} />
                {!collapsed && <span>传召问策</span>}
              </button>
            </div>

            <nav class="sidebar-nav" aria-label="主功能导航">
              {!collapsed && <div class="sidebar-group-label">工作台</div>}

              <button
                type="button"
                class={`sidebar-item ${store.activeTab.value === 'workflow' ? 'active' : ''}`}
                title="任务流程"
                onClick={() => store.backToWorkflowList()}
              >
                <GitBranch size={16} class="sidebar-item-icon" />
                {!collapsed && <span class="sidebar-item-label">任务流程</span>}
                {!collapsed &&
                  (actionCount > 0 ? (
                    <span class="nav-badge tabular" style="background:#fef3c7;color:#92400e;">
                      {actionCount} 待处理
                    </span>
                  ) : (
                    <span class="nav-badge tabular">{store.workflows.value.length}</span>
                  ))}
              </button>

              <button
                type="button"
                class={`sidebar-item ${store.activeTab.value === 'roles' ? 'active' : ''}`}
                title="百官名册（角色署衙）"
                onClick={() => (store.activeTab.value = 'roles')}
              >
                <Users size={16} class="sidebar-item-icon" />
                {!collapsed && <span class="sidebar-item-label">百官名册</span>}
                {!collapsed && <span class="nav-badge tabular">{store.specialists.value.length}</span>}
              </button>

              <button
                type="button"
                class={`sidebar-item ${store.activeTab.value === 'interview' ? 'active' : ''}`}
                title="考功试才（面试与同题 PK）"
                onClick={() => (store.activeTab.value = 'interview')}
              >
                <ClipboardCheck size={16} class="sidebar-item-icon" />
                {!collapsed && <span class="sidebar-item-label">考功试才</span>}
              </button>

              <button
                type="button"
                class={`sidebar-item ${store.activeTab.value === 'learning' ? 'active' : ''}`}
                title="史馆实录（自主进化与硬门禁）"
                onClick={() => (store.activeTab.value = 'learning')}
              >
                <Sparkles size={16} class="sidebar-item-icon" />
                {!collapsed && <span class="sidebar-item-label">史馆实录</span>}
                {!collapsed && evolutionBadge > 0 && (
                  <span class="nav-badge tabular">{evolutionBadge}</span>
                )}
              </button>
            </nav>

            <div class="sidebar-bottom">
              {!collapsed && <div class="sidebar-group-label">引擎与系统</div>}
              <button
                type="button"
                class={`sidebar-item ${store.activeTab.value === 'agents' ? 'active' : ''}`}
                title="接入 API + Key 或扫描本机已安装 Agent CLI"
                onClick={() => (store.activeTab.value = 'agents')}
              >
                <Plug size={16} class="sidebar-item-icon" />
                {!collapsed && <span class="sidebar-item-label">Agent 接入</span>}
                <span
                  class={`sidebar-engine-pill ${readyCount > 0 ? 'ok' : 'warn'}`}
                  title={`当前 ${readyCount} 个 AI 引擎就绪`}
                >
                  <span class={`tool-dot ${readyCount > 0 ? 'ok' : 'warn'}`} />
                  {!collapsed && <span class="tabular">{readyCount}</span>}
                </span>
              </button>
            </div>
          </aside>

          <main class="workspace-body">
            {store.activeTab.value === 'workflow' && <WorkflowHubView />}
            {store.activeTab.value === 'roles' && <RoleLibraryView />}
            {store.activeTab.value === 'interview' && <InterviewView />}
            {store.activeTab.value === 'learning' && <LearningView />}
            {store.activeTab.value === 'agents' && <AgentHubView />}
          </main>

          <ConsultDrawer />
          <ScheduleDrawer />
          <EngineDeviceDrawer />
          <CorrectionRefineBar />

          {store.toastMessage.value && (
            <div class="toast-banner" role="status">
              {store.toastMessage.value}
            </div>
          )}
        </div>
      );
    };
  },
});
