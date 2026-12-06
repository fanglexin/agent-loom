import { defineComponent, onMounted } from 'vue';
import { Button } from 'ant-design-vue';
import { ConsultDrawer } from './components/consult/ConsultDrawer';
import { EngineDeviceDrawer } from './components/engine/EngineDeviceDrawer';
import { CorrectionRefineBar } from './components/learning/CorrectionRefineBar';
import { ScheduleDrawer } from './components/workflow/ScheduleDrawer';
import { useGuildStore } from './composables/useGuildStore';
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
      const tc = store.toolchain.value;
      const evolutionBadge = store.pendingCorrectionsCount.value + store.draftLessonsCount.value;
      const actionCount = store.actionRequiredRuns.value.length;

      return (
        <div class="app-shell">
          <header class="topbar">
            <div
              class="brand"
              style="cursor:pointer;"
              onClick={() => store.backToWorkflowList()}
            >
              <div class="brand-mark">AG</div>
              <div style="min-width:0;">
                <div class="brand-title">Agent Guild Studio</div>
                <div class="brand-sub">任务流程 · 专家角色库 · 受控自主进化</div>
              </div>
            </div>

            <nav class="nav-tabs" aria-label="主功能导航">
              <Button type="text"
                class={`nav-tab ${store.activeTab.value === 'workflow' ? 'active' : ''}`}
                onClick={() => store.backToWorkflowList()}
              >
                任务流程
                {actionCount > 0 ? (
                  <span class="nav-badge tabular" style="background:#fef3c7;color:#92400e;">
                    {actionCount} 待处理
                  </span>
                ) : (
                  <span class="nav-badge tabular">{store.workflows.value.length}</span>
                )}
              </Button>
              <Button type="text"
                class={`nav-tab ${store.activeTab.value === 'roles' ? 'active' : ''}`}
                onClick={() => (store.activeTab.value = 'roles')}
              >
                专家角色库
                <span class="nav-badge tabular">{store.specialists.value.length}</span>
              </Button>
              <Button type="text"
                class={`nav-tab ${store.activeTab.value === 'interview' ? 'active' : ''}`}
                onClick={() => (store.activeTab.value = 'interview')}
              >
                专家面试台
              </Button>
              <Button type="text"
                class={`nav-tab ${store.activeTab.value === 'learning' ? 'active' : ''}`}
                onClick={() => (store.activeTab.value = 'learning')}
              >
                自主进化库
                {evolutionBadge > 0 && <span class="nav-badge tabular">{evolutionBadge}</span>}
              </Button>
            </nav>

            <div class="toolchain-strip">
              <button
                class="btn btn-sm btn-primary"
                title="随时滑出宽屏抽屉，直接找单个专家提问解决问题"
                onClick={() => store.openConsultDrawer()}
              >
                💬 问专家
              </button>
              <button
                class="tool-pill"
                title="查看或配置本地设备引擎与永久 SQLite/归档存储"
                onClick={() => (store.engineDrawerOpen.value = true)}
              >
                <span class={`tool-dot ${tc?.antigravity.available ? 'ok' : 'warn'}`} />
                AGY
              </button>
              <button
                class="tool-pill"
                title="查看或配置本地设备引擎与永久 SQLite/归档存储"
                onClick={() => (store.engineDrawerOpen.value = true)}
              >
                <span class={`tool-dot ${tc?.codex.available ? 'ok' : 'warn'}`} />
                Codex
              </button>
              <button
                class="tool-pill"
                title="查看或配置本地设备引擎与永久 SQLite/归档存储"
                onClick={() => (store.engineDrawerOpen.value = true)}
              >
                <span class={`tool-dot ${tc?.ocr.available ? 'ok' : 'warn'}`} />
                OCR
              </button>
            </div>
          </header>

          <main class="workspace-body">
            {store.activeTab.value === 'workflow' && <WorkflowHubView />}
            {store.activeTab.value === 'roles' && <RoleLibraryView />}
            {store.activeTab.value === 'interview' && <InterviewView />}
            {store.activeTab.value === 'learning' && <LearningView />}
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
