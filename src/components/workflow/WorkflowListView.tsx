import { Button, Input, Modal, Select } from 'ant-design-vue';
import { computed, defineComponent, reactive, ref } from 'vue';
import type { DagWorkflow, WorkflowRunRecord } from '../../../shared/types';
import { workflowsApi } from '../../api/workflowsApi';
import { useGuildStore } from '../../composables/useGuildStore';
import { confirmAction } from '../../utils/confirm';
import { QuickGenerateWorkflowModal } from './QuickGenerateWorkflowModal';

type ListFilter = 'all' | 'action' | 'running' | 'idle';

interface WorkflowCardMeta {
  wf: DagWorkflow;
  latestRun: WorkflowRunRecord | null;
  activeRunsCount: number;
  kind: 'waiting_input' | 'waiting_approval' | 'arbitration' | 'running' | 'passed' | 'failed' | 'idle';
  badgeLabel: string;
  badgeClass: string;
  promptBanner: string;
  ctaLabel: string;
  focusNodeId?: string;
  focusRunId?: string;
  openMode: 'edit' | 'run';
}

export const WorkflowListView = defineComponent({
  name: 'WorkflowListView',
  setup() {
    const store = useGuildStore();
    const filter = ref<ListFilter>('all');
    const modalOpen = ref(false);
    const quickGenOpen = ref(false);
    const editingWfId = ref<string | null>(null);
    const saving = ref(false);
    const wfForm = reactive({
      name: '',
      description: '',
      entryMode: 'requirement_composer' as 'requirement_composer' | 'direct_role',
    });

    const spMap = computed(() => new Map(store.specialists.value.map((s) => [s.id, s])));

    const cards = computed<WorkflowCardMeta[]>(() => {
      return store.workflows.value.map((wf) => {
        const wfRuns = store.runs.value.filter((r) => r.workflowId === wf.id);
        const latestRun = wfRuns[0] || null;
        const waitingInputRun = wfRuns.find((r) => r.status === 'waiting_input' && r.pendingApprovalNodeId);
        const waitingApprovalRun = wfRuns.find((r) => r.status === 'waiting_approval' && r.pendingApprovalNodeId);
        const runningRuns = wfRuns.filter((r) => r.status === 'running');
        const activeRunsCount = wfRuns.filter(
          (r) => r.status === 'running' || r.status === 'waiting_approval' || r.status === 'waiting_input',
        ).length;
        const otherActiveSuffix = activeRunsCount > 1 ? ` · 另有 ${activeRunsCount - 1} 条进行中` : '';

        if (waitingInputRun && waitingInputRun.pendingApprovalNodeId) {
          const n = waitingInputRun.nodes[waitingInputRun.pendingApprovalNodeId];
          const itemCount = n?.pendingResourceRequest?.items?.length || 1;
          return {
            wf,
            latestRun: waitingInputRun,
            activeRunsCount,
            kind: 'waiting_input',
            badgeLabel: `🙋 待补充资源${otherActiveSuffix}`,
            badgeClass: 'pill-checkpoint',
            promptBanner: `「${n?.label || '专家'}」请求你补充 ${itemCount} 项外部资源：${n?.pendingResourceRequest?.reason || ''}`,
            ctaLabel: '去补充资源 →',
            focusNodeId: waitingInputRun.pendingApprovalNodeId,
            focusRunId: waitingInputRun.id,
            openMode: 'run',
          };
        }
        if (waitingApprovalRun && waitingApprovalRun.pendingApprovalNodeId) {
          const n = waitingApprovalRun.nodes[waitingApprovalRun.pendingApprovalNodeId];
          const isArb = Boolean(n?.humanFeedback?.includes('返工已达上限'));
          return {
            wf,
            latestRun: waitingApprovalRun,
            activeRunsCount,
            kind: isArb ? 'arbitration' : 'waiting_approval',
            badgeLabel: `${isArb ? '⚠️ 互审打回待仲裁' : '⚑ 待审校把关'}${otherActiveSuffix}`,
            badgeClass: isArb ? 'pill-rejected' : 'pill-checkpoint',
            promptBanner: isArb
              ? n?.humanFeedback || '专家互审达到返工上限，等待你拍板仲裁'
              : `「${n?.label || '关键节点'}」已产出结果，等你审校/调优定稿后流转下一步`,
            ctaLabel: isArb ? '去拍板仲裁 →' : '去审校把关 →',
            focusNodeId: waitingApprovalRun.pendingApprovalNodeId,
            focusRunId: waitingApprovalRun.id,
            openMode: 'run',
          };
        }
        if (runningRuns.length > 0) {
          const primaryRunning = runningRuns[0];
          const nodes = Object.values(primaryRunning.nodes);
          const runningNode = nodes.find((n) => n.status === 'running');
          const doneCount = nodes.filter((n) => n.status === 'passed' || n.status === 'degraded').length;
          return {
            wf,
            latestRun: primaryRunning,
            activeRunsCount,
            kind: 'running',
            badgeLabel:
              runningRuns.length > 1
                ? `● ${runningRuns.length} 条并行执行中`
                : `● 执行中 ${doneCount}/${nodes.length}`,
            badgeClass: 'pill-candidate',
            promptBanner: runningNode
              ? `当前正在执行「${runningNode.label}」（${runningNode.engine}）…`
              : '流程执行中…',
            ctaLabel: '进入运行工作台 →',
            focusNodeId: runningNode?.nodeId,
            focusRunId: primaryRunning.id,
            openMode: 'run',
          };
        }
        if (latestRun?.status === 'failed') {
          const failedNode = Object.values(latestRun.nodes).find((n) => n.status === 'failed');
          return {
            wf,
            latestRun,
            activeRunsCount: 0,
            kind: 'failed',
            badgeLabel: '上次执行失败',
            badgeClass: 'pill-rejected',
            promptBanner: failedNode
              ? `节点「${failedNode.label}」异常：${failedNode.error || '请查看产物与日志'}`
              : '上次运行失败，点击查看详情',
            ctaLabel: '排查或重跑 →',
            focusNodeId: failedNode?.nodeId || '__START__',
            focusRunId: latestRun.id,
            openMode: 'run',
          };
        }
        if (latestRun?.status === 'passed') {
          return {
            wf,
            latestRun,
            activeRunsCount: 0,
            kind: 'passed',
            badgeLabel: '✅ 上次已通过',
            badgeClass: 'pill-hired',
            promptBanner: `最近任务：${latestRun.requirement.slice(0, 72)}`,
            ctaLabel: '进入运行 / 发新需求 →',
            focusNodeId: '__START__',
            focusRunId: latestRun.id,
            openMode: 'run',
          };
        }
        return {
          wf,
          latestRun,
          activeRunsCount: 0,
          kind: 'idle',
          badgeLabel: '待发起需求',
          badgeClass: 'pill-soft',
          promptBanner:
            wf.nodes.length > 0
              ? '点击进入运行工作台发起需求，或切到编排模式调整拓扑'
              : '点击进入流程编排，添加专家角色并连线后即可启动',
          ctaLabel: wf.nodes.length > 0 ? '进入流程 / 发需求 →' : '进入流程编排 →',
          focusNodeId: '__START__',
          openMode: wf.nodes.length > 0 ? 'run' : 'edit',
        };
      });
    });

    const actionCount = computed(
      () =>
        cards.value.filter(
          (c) => c.kind === 'waiting_input' || c.kind === 'waiting_approval' || c.kind === 'arbitration',
        ).length,
    );
    const runningCount = computed(() => cards.value.filter((c) => c.kind === 'running').length);

    const filteredCards = computed(() => {
      if (filter.value === 'action') {
        return cards.value.filter(
          (c) => c.kind === 'waiting_input' || c.kind === 'waiting_approval' || c.kind === 'arbitration',
        );
      }
      if (filter.value === 'running') return cards.value.filter((c) => c.kind === 'running');
      if (filter.value === 'idle') {
        return cards.value.filter((c) => c.kind === 'idle' || c.kind === 'passed' || c.kind === 'failed');
      }
      return cards.value;
    });

    function openCreateModal() {
      editingWfId.value = null;
      wfForm.name = '';
      wfForm.description = '';
      wfForm.entryMode = 'requirement_composer';
      modalOpen.value = true;
    }

    function openEditModal(wf: DagWorkflow, e: Event) {
      e.stopPropagation();
      editingWfId.value = wf.id;
      wfForm.name = wf.name;
      wfForm.description = wf.description || '';
      wfForm.entryMode = wf.entryMode || 'requirement_composer';
      modalOpen.value = true;
    }

    async function saveModal() {
      const cleanName = wfForm.name.trim();
      if (cleanName.length < 2) {
        store.showToast('请输入至少 2 个字的流程标题');
        return;
      }
      saving.value = true;
      try {
        if (editingWfId.value) {
          const orig = store.workflows.value.find((w) => w.id === editingWfId.value);
          if (orig) {
            await workflowsApi.save(orig.id, {
              ...orig,
              name: cleanName,
              description: wfForm.description.trim(),
              entryMode: wfForm.entryMode,
            });
            await store.refreshWorkflows();
            store.showToast(`已更新流程「${cleanName}」`);
          }
        } else {
          const created = await workflowsApi.create({
            name: cleanName,
            description: wfForm.description.trim(),
            entryMode: wfForm.entryMode,
            requireHiredOnly: false,
            nodes: [],
            edges: [],
          });
          await store.refreshWorkflows();
          store.openWorkflowDetail(created.id, wfForm.entryMode === 'direct_role' ? undefined : '__START__');
          store.showToast(`已创建流程「${created.name}」，点击顶栏「+ 添加专家」开始编排`);
        }
        modalOpen.value = false;
      } catch (err) {
        store.showToast(`保存失败：${(err as Error).message}`);
      } finally {
        saving.value = false;
      }
    }

    async function handleDelete(wf: DagWorkflow, e: Event) {
      e.stopPropagation();
      const ok = await confirmAction({
        title: `确认删除任务流程「${wf.name}」吗？`,
        content: '删除流程配置后不可恢复（历史已归档的产物文件不会被删除）。',
        okText: '确认删除',
      });
      if (!ok) return;
      await workflowsApi.remove(wf.id);
      await store.refreshWorkflows();
      store.showToast(`已删除流程「${wf.name}」`);
    }

    return () => (
      <div class="role-library-page">
        <div class="page-header-bar">
          <div>
            <h2 class="page-h2">任务流程中心</h2>
            <p class="page-sub">
              统一管理每条多专家协作流程；待你补充资源、审校调优或仲裁的事项会在此高亮提醒，点击任意卡片进入详情处理
            </p>
          </div>
          <div style="display:flex;gap:8px;align-items:center;">
            <Button onClick={() => (store.scheduleDrawerOpen.value = true)}>
              ⏰ 定时任务
              {store.schedules.value.length > 0 && (
                <span class="nav-badge tabular" style="margin-left:5px;">
                  {store.schedules.value.length}
                </span>
              )}
            </Button>
            <Button onClick={() => store.openConsultDrawer()}>
              💬 找单个专家提问
            </Button>
            <Button type="primary" onClick={() => (quickGenOpen.value = true)}>
              ✨ 一句话生成流程
            </Button>
            <Button onClick={openCreateModal}>
              + 手动新建空白流程
            </Button>
          </div>
        </div>

        {/* Global Action-Required Filter Bar */}
        <div class="subtab-strip">
          <button
            class={`subtab-btn ${filter.value === 'all' ? 'active' : ''}`}
            onClick={() => (filter.value = 'all')}
          >
            全部流程 <span class="nav-badge tabular">{cards.value.length}</span>
          </button>
          <button
            class={`subtab-btn ${filter.value === 'action' ? 'active' : ''}`}
            onClick={() => (filter.value = 'action')}
          >
            ⚑ 待我处理（补充/审校/仲裁）{' '}
            <span
              class="nav-badge tabular"
              style={actionCount.value > 0 ? 'background:#fef3c7;color:#92400e;' : ''}
            >
              {actionCount.value}
            </span>
          </button>
          <button
            class={`subtab-btn ${filter.value === 'running' ? 'active' : ''}`}
            onClick={() => (filter.value = 'running')}
          >
            ● 执行中 <span class="nav-badge tabular">{runningCount.value}</span>
          </button>
          <button
            class={`subtab-btn ${filter.value === 'idle' ? 'active' : ''}`}
            onClick={() => (filter.value = 'idle')}
          >
            空闲 / 已完成
          </button>
        </div>

        {/* Workflow Cards Grid */}
        {filteredCards.value.length === 0 ? (
          <div class="empty-card">
            <p style="margin:0 0 10px;">当前筛选下暂无任务流程</p>
            <button class="btn btn-primary" onClick={openCreateModal}>
              + 新建任务流程
            </button>
          </div>
        ) : (
          <div class="wf-list-grid">
            {filteredCards.value.map((meta) => {
              const { wf } = meta;
              const isUrgent =
                meta.kind === 'waiting_input' ||
                meta.kind === 'waiting_approval' ||
                meta.kind === 'arbitration';
              const checkpointCount = wf.nodes.filter((n) => n.enabled && n.requireApproval).length;
              const uniqueSps = [
                ...new Map(
                  wf.nodes
                    .map((n) => spMap.value.get(n.specialistId))
                    .filter((s): s is NonNullable<typeof s> => Boolean(s))
                    .map((s) => [s.id, s]),
                ).values(),
              ];

              return (
                <article
                  key={wf.id}
                  class={`wf-card ${isUrgent ? 'is-urgent' : ''}`}
                  onClick={() =>
                    store.openWorkflowDetail(wf.id, meta.focusNodeId, {
                      runId: meta.focusRunId,
                      mode: meta.openMode,
                    })
                  }
                >
                  <div class="wf-card-top">
                    <div style="min-width:0;flex:1;">
                      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                        <h3 class="wf-card-title">{wf.name}</h3>
                        <span class={`pill ${meta.badgeClass}`}>{meta.badgeLabel}</span>
                        {wf.entryMode === 'direct_role' && (
                          <span class="pill pill-soft">🎯 直达角色</span>
                        )}
                      </div>
                      <p class="wf-card-desc">
                        {wf.description?.trim() || '暂无流程描述（可点击右上角编辑补充该流程适用场景）'}
                      </p>
                    </div>
                    <div class="wf-card-mini-ops">
                      <Button
                        size="small"
                        title="编辑流程标题与描述"
                        onClick={(e: Event) => openEditModal(wf, e)}
                      >
                        编辑
                      </Button>
                      <Button
                        size="small"
                        danger
                        title="删除流程"
                        onClick={(e: Event) => handleDelete(wf, e)}
                      >
                        删除
                      </Button>
                    </div>
                  </div>

                  {/* Highlighted Action / Status Banner */}
                  <div class={`wf-card-banner ${isUrgent ? 'is-attention' : ''}`}>
                    <span>{meta.promptBanner}</span>
                  </div>

                  {/* Participating Specialists + Stats + Primary CTA */}
                  <div class="wf-card-footer">
                    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0;">
                      <div class="avatar-stack">
                        {uniqueSps.slice(0, 5).map((sp) => (
                          <span
                            key={sp.id}
                            class="persona-avatar xs"
                            style={{ background: sp.color }}
                            title={`${sp.personaName || sp.name} (${sp.engine})`}
                          >
                            {(sp.personaName || sp.name).slice(0, 1)}
                          </span>
                        ))}
                        {uniqueSps.length === 0 && (
                          <span style="font-size:11.5px;color:var(--text-muted);">暂未编排专家</span>
                        )}
                      </div>
                      <span class="pill pill-soft tabular">
                        {wf.nodes.length} 节点 · {checkpointCount} 把关点
                      </span>
                    </div>

                    <Button
                      size="small"
                      type="primary"
                      onClick={(e: Event) => {
                        e.stopPropagation();
                        store.openWorkflowDetail(wf.id, meta.focusNodeId, {
                          runId: meta.focusRunId,
                          mode: meta.openMode,
                        });
                      }}
                    >
                      {meta.ctaLabel}
                    </Button>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {/* Create / Edit Workflow Modal (Ant Design Vue) */}
        <Modal
          open={modalOpen.value}
          title={editingWfId.value ? '编辑任务流程信息' : '新建任务流程'}
          width={520}
          centered
          confirmLoading={saving.value}
          okText={editingWfId.value ? '保存修改' : '创建并进入编排'}
          cancelText="取消"
          onOk={saveModal}
          onCancel={() => (modalOpen.value = false)}
        >
          <div style="display:flex;flex-direction:column;gap:12px;padding-top:6px;">
            <div class="field-mini">
              <span>流程标题 *</span>
              <Input
                value={wfForm.name}
                placeholder="例如：核心功能研发与红队验收流程 / 竞品调研与架构方案流"
                onUpdate:value={(v: string) => (wfForm.name = v)}
              />
            </div>
            <div class="field-mini">
              <span>流程描述</span>
              <Input.TextArea
                rows={3}
                value={wfForm.description}
                placeholder="说明这条流程负责什么场景、关键交付物是什么、哪些环节需要人工把关"
                onUpdate:value={(v: string) => (wfForm.description = v)}
              />
            </div>
            <div class="field-mini">
              <span>发起入口模式</span>
              <Select
                style="width:100%;"
                value={wfForm.entryMode}
                onUpdate:value={(v: unknown) =>
                  (wfForm.entryMode = v === 'direct_role' ? 'direct_role' : 'requirement_composer')
                }
                options={[
                  { value: 'requirement_composer', label: '📌 需求发起台模式（每次先输入任务需求再启动）' },
                  { value: 'direct_role', label: '🎯 直接由首节点角色发起（免需求发起台，适合固定角色/巡检/直发任务）' },
                ]}
              />
            </div>
          </div>
        </Modal>

        <QuickGenerateWorkflowModal
          open={quickGenOpen.value}
          onClose={() => (quickGenOpen.value = false)}
        />
      </div>
    );
  },
});
