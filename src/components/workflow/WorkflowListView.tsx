import { Button, Input, Modal, Select } from 'ant-design-vue';
import { computed, defineComponent, reactive, ref } from 'vue';
import type { DagWorkflow, WorkflowRunRecord } from '../../../shared/types';
import { workflowsApi } from '../../api/workflowsApi';
import { useGuildStore } from '../../composables/useGuildStore';
import { t, tx } from '../../i18n';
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
        const otherActiveSuffix =
          activeRunsCount > 1
            ? tx(` · 另有 ${activeRunsCount - 1} 条进行中`, ` · +${activeRunsCount - 1} active`)
            : '';

        if (waitingInputRun && waitingInputRun.pendingApprovalNodeId) {
          const n = waitingInputRun.nodes[waitingInputRun.pendingApprovalNodeId];
          const itemCount = n?.pendingResourceRequest?.items?.length || 1;
          return {
            wf,
            latestRun: waitingInputRun,
            activeRunsCount,
            kind: 'waiting_input',
            badgeLabel: `${tx('🙋 待补充资源', '🙋 Needs Input')}${otherActiveSuffix}`,
            badgeClass: 'pill-checkpoint',
            promptBanner: tx(
              `「${n?.label || '专家'}」请求你补充 ${itemCount} 项外部资源：${n?.pendingResourceRequest?.reason || ''}`,
              `"${n?.label || 'Specialist'}" requested ${itemCount} external resource(s): ${n?.pendingResourceRequest?.reason || ''}`,
            ),
            ctaLabel: tx('去补充资源 →', 'Provide Input →'),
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
            badgeLabel: `${isArb ? tx('⚠️ 互审打回待仲裁', '⚠️ Needs Arbitration') : tx('⚑ 待审校把关', '⚑ Needs Review')}${otherActiveSuffix}`,
            badgeClass: isArb ? 'pill-rejected' : 'pill-checkpoint',
            promptBanner: isArb
              ? n?.humanFeedback || tx('专家互审达到返工上限，等待你拍板仲裁', 'Peer review reached rework limit; awaiting your decision')
              : tx(
                  `「${n?.label || '关键节点'}」已产出结果，等你审校/调优定稿后流转下一步`,
                  `"${n?.label || 'Checkpoint'}" finished; awaiting your review before continuing`,
                ),
            ctaLabel: isArb ? tx('去拍板仲裁 →', 'Arbitrate →') : tx('去审校把关 →', 'Review →'),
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
                ? tx(`● ${runningRuns.length} 条并行执行中`, `● ${runningRuns.length} running`)
                : tx(`● 执行中 ${doneCount}/${nodes.length}`, `● Running ${doneCount}/${nodes.length}`),
            badgeClass: 'pill-candidate',
            promptBanner: runningNode
              ? tx(
                  `当前正在执行「${runningNode.label}」（${runningNode.engine}）…`,
                  `Running "${runningNode.label}" (${runningNode.engine})…`,
                )
              : tx('流程执行中…', 'Workflow running…'),
            ctaLabel: tx('进入运行工作台 →', 'Open Run Workspace →'),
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
            badgeLabel: tx('上次执行失败', 'Last Run Failed'),
            badgeClass: 'pill-rejected',
            promptBanner: failedNode
              ? tx(
                  `节点「${failedNode.label}」异常：${failedNode.error || '请查看产物与日志'}`,
                  `Node "${failedNode.label}" failed: ${failedNode.error || 'Check artifacts and logs'}`,
                )
              : tx('上次运行失败，点击查看详情', 'Last run failed; click to inspect'),
            ctaLabel: tx('排查或重跑 →', 'Inspect / Rerun →'),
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
            badgeLabel: tx('✅ 上次已通过', '✅ Last Run Passed'),
            badgeClass: 'pill-hired',
            promptBanner: tx(`最近任务：${latestRun.requirement.slice(0, 72)}`, `Latest: ${latestRun.requirement.slice(0, 72)}`),
            ctaLabel: tx('进入运行 / 发新需求 →', 'Open / New Run →'),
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
          badgeLabel: tx('待发起需求', 'Ready'),
          badgeClass: 'pill-soft',
          promptBanner:
            wf.nodes.length > 0
              ? tx(
                  '点击进入运行工作台发起需求，或切到编排模式调整拓扑',
                  'Open Run Workspace to launch a request, or switch to Editor to adjust the graph',
                )
              : tx(
                  '点击进入流程编排，添加专家角色并连线后即可启动',
                  'Open the Editor to add specialist nodes and connect edges',
                ),
          ctaLabel:
            wf.nodes.length > 0
              ? tx('进入流程 / 发需求 →', 'Open / Launch →')
              : tx('进入流程编排 →', 'Open Editor →'),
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
        store.showToast(tx('请输入至少 2 个字的流程标题', 'Please enter a workflow title (at least 2 characters)'));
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
            store.showToast(tx(`已更新流程「${cleanName}」`, `Updated workflow "${cleanName}"`));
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
          store.showToast(
            tx(
              `已创建流程「${created.name}」，点击顶栏「+ 添加专家」开始编排`,
              `Created workflow "${created.name}". Click "+ Add Specialist" in the toolbar to start building`,
            ),
          );
        }
        modalOpen.value = false;
      } catch (err) {
        store.showToast(tx(`保存失败：${(err as Error).message}`, `Save failed: ${(err as Error).message}`));
      } finally {
        saving.value = false;
      }
    }

    async function handleDelete(wf: DagWorkflow, e: Event) {
      e.stopPropagation();
      const ok = await confirmAction({
        title: tx(`确认删除任务流程「${wf.name}」吗？`, `Delete workflow "${wf.name}"?`),
        content: tx(
          '删除流程配置后不可恢复（历史已归档的产物文件不会被删除）。',
          'Deleting a workflow configuration cannot be undone (archived artifacts remain intact).',
        ),
        okText: t('common.dangerConfirm'),
      });
      if (!ok) return;
      await workflowsApi.remove(wf.id);
      await store.refreshWorkflows();
      store.showToast(tx(`已删除流程「${wf.name}」`, `Deleted workflow "${wf.name}"`));
    }

    return () => (
      <div class="role-library-page">
        <div class="page-header-bar">
          <div>
            <h2 class="page-h2">{tx('任务流程中心', 'Workflow Hub')}</h2>
            <p class="page-sub">
              {tx(
                '统一管理每条多专家协作流程；待你补充资源、审校调优或仲裁的事项会在此高亮提醒，点击任意卡片进入详情处理',
                'Manage multi-specialist workflows in one place. Items needing your input, review, or arbitration are highlighted here.',
              )}
            </p>
          </div>
          <div style="display:flex;gap:8px;align-items:center;">
            <Button onClick={() => (store.scheduleDrawerOpen.value = true)}>
              {tx('⏰ 定时任务', '⏰ Schedules')}
              {store.schedules.value.length > 0 && (
                <span class="nav-badge tabular" style="margin-left:5px;">
                  {store.schedules.value.length}
                </span>
              )}
            </Button>
            <Button onClick={() => store.openConsultDrawer()}>
              {tx('💬 找单个专家提问', '💬 Direct Ask')}
            </Button>
            <Button type="primary" onClick={() => (quickGenOpen.value = true)}>
              {tx('✨ 一句话生成流程', '✨ Generate from Prompt')}
            </Button>
            <Button onClick={openCreateModal}>
              {tx('+ 手动新建空白流程', '+ Blank Workflow')}
            </Button>
          </div>
        </div>

        {/* Global Action-Required Filter Bar */}
        <div class="subtab-strip">
          <button
            class={`subtab-btn ${filter.value === 'all' ? 'active' : ''}`}
            onClick={() => (filter.value = 'all')}
          >
            {tx('全部流程', 'All Workflows')} <span class="nav-badge tabular">{cards.value.length}</span>
          </button>
          <button
            class={`subtab-btn ${filter.value === 'action' ? 'active' : ''}`}
            onClick={() => (filter.value = 'action')}
          >
            {tx('⚑ 待我处理（补充/审校/仲裁）', '⚑ Needs Action')}{' '}
            <span
              class="nav-badge tabular"
              style={actionCount.value > 0 ? 'background:var(--warning-soft);color:var(--warning);' : ''}
            >
              {actionCount.value}
            </span>
          </button>
          <button
            class={`subtab-btn ${filter.value === 'running' ? 'active' : ''}`}
            onClick={() => (filter.value = 'running')}
          >
            {tx('● 执行中', '● Running')} <span class="nav-badge tabular">{runningCount.value}</span>
          </button>
          <button
            class={`subtab-btn ${filter.value === 'idle' ? 'active' : ''}`}
            onClick={() => (filter.value = 'idle')}
          >
            {tx('空闲 / 已完成', 'Idle / Finished')}
          </button>
        </div>

        {/* Workflow Cards Grid */}
        {filteredCards.value.length === 0 ? (
          <div class="empty-card">
            <p style="margin:0 0 10px;">{tx('当前筛选下暂无任务流程', 'No workflows match this filter')}</p>
            <button class="btn btn-primary" onClick={openCreateModal}>
              {tx('+ 新建任务流程', '+ New Workflow')}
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
                          <span class="pill pill-soft">{tx('🎯 直达角色', '🎯 Direct Role')}</span>
                        )}
                      </div>
                      <p class="wf-card-desc">
                        {wf.description?.trim() ||
                          tx(
                            '暂无流程描述（可点击右上角编辑补充该流程适用场景）',
                            'No description yet (click Edit to describe when to use this workflow)',
                          )}
                      </p>
                    </div>
                    <div class="wf-card-mini-ops">
                      <Button
                        size="small"
                        title={tx('编辑流程标题与描述', 'Edit workflow title & description')}
                        onClick={(e: Event) => openEditModal(wf, e)}
                      >
                        {t('common.edit')}
                      </Button>
                      <Button
                        size="small"
                        danger
                        title={tx('删除流程', 'Delete workflow')}
                        onClick={(e: Event) => handleDelete(wf, e)}
                      >
                        {t('common.delete')}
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
                          <span style="font-size:11.5px;color:var(--text-muted);">
                            {tx('暂未编排专家', 'No specialists yet')}
                          </span>
                        )}
                      </div>
                      <span class="pill pill-soft tabular">
                        {tx(
                          `${wf.nodes.length} 节点 · ${checkpointCount} 把关点`,
                          `${wf.nodes.length} nodes · ${checkpointCount} gates`,
                        )}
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
          title={editingWfId.value ? tx('编辑任务流程信息', 'Edit Workflow') : tx('新建任务流程', 'New Workflow')}
          width={520}
          centered
          confirmLoading={saving.value}
          okText={editingWfId.value ? tx('保存修改', 'Save Changes') : tx('创建并进入编排', 'Create & Edit')}
          cancelText={t('common.cancel')}
          onOk={saveModal}
          onCancel={() => (modalOpen.value = false)}
        >
          <div style="display:flex;flex-direction:column;gap:12px;padding-top:6px;">
            <div class="field-mini">
              <span>{tx('流程标题 *', 'Workflow Title *')}</span>
              <Input
                value={wfForm.name}
                placeholder={tx(
                  '例如：核心功能研发与红队验收流程 / 竞品调研与架构方案流',
                  'e.g. Core Feature Dev & Red-Team QA / Competitor Research Flow',
                )}
                onUpdate:value={(v: string) => (wfForm.name = v)}
              />
            </div>
            <div class="field-mini">
              <span>{tx('流程描述', 'Description')}</span>
              <Input.TextArea
                rows={3}
                value={wfForm.description}
                placeholder={tx(
                  '说明这条流程负责什么场景、关键交付物是什么、哪些环节需要人工把关',
                  'Describe the use case, key deliverables, and which stages need human approval',
                )}
                onUpdate:value={(v: string) => (wfForm.description = v)}
              />
            </div>
            <div class="field-mini">
              <span>{tx('发起入口模式', 'Entry Mode')}</span>
              <Select
                style="width:100%;"
                value={wfForm.entryMode}
                onUpdate:value={(v: unknown) =>
                  (wfForm.entryMode = v === 'direct_role' ? 'direct_role' : 'requirement_composer')
                }
                options={[
                  {
                    value: 'requirement_composer',
                    label: tx(
                      '📌 需求发起台模式（每次先输入任务需求再启动）',
                      '📌 Requirement Composer (enter prompt before each run)',
                    ),
                  },
                  {
                    value: 'direct_role',
                    label: tx(
                      '🎯 直接由首节点角色发起（免需求发起台，适合固定角色/巡检/直发任务）',
                      '🎯 Direct First Role (skip composer; ideal for recurring audits or fixed roles)',
                    ),
                  },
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
