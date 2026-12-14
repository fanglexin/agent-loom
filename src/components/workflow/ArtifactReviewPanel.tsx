import { tx } from '../../i18n';
import { Button, Input, Popconfirm, Select } from 'ant-design-vue';
import { computed, defineComponent, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { getEngineModelOptions } from '../../../shared/modelPresets';
import type {
  DagNodeConfig,
  DagWorkflow,
  NodeExecutionHistoryItem,
  NodeRunRecord,
  SpecialistProfile,
  WorkflowRunRecord,
} from '../../../shared/types';
import { artifactsApi } from '../../api/artifactsApi';
import { memoryApi } from '../../api/memoryApi';
import { specialistsApi } from '../../api/specialistsApi';
import { workflowsApi } from '../../api/workflowsApi';
import { useGuildStore } from '../../composables/useGuildStore';
import { DirectoryPicker } from '../common/DirectoryPicker';
import { MarkdownView } from '../common/MarkdownView';
import { ResourceRequestCard } from '../common/ResourceRequestCard';
import { ArtifactFullscreenModal } from './ArtifactFullscreenModal';

const statusLabels = computed<Record<string, string>>(() => ({
  pending: tx('待执行', 'Pending'),
  running: tx('执行中', 'Running'),
  awaiting_input: tx('待补资源', 'Needs resources'),
  awaiting_approval: tx('待审校把关', 'Awaiting approval'),
  rejected_by_peer: tx('被打回返工', 'Returned for revision'),
  passed: tx('已通过', 'Passed'),
  failed: tx('失败', 'Failed'),
  degraded: tx('降级', 'Degraded'),
  skipped: tx('跳过', 'Skipped'),
  aborted: tx('已中止', 'Aborted'),
}));

function formatRunTime(iso?: string): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function statusPillClass(status?: string): string {
  if (status === 'passed') return 'pill-hired';
  if (status === 'failed' || status === 'aborted') return 'pill-rejected';
  if (status === 'awaiting_approval' || status === 'awaiting_input' || status === 'rejected_by_peer') {
    return 'pill-checkpoint';
  }
  if (status === 'running') return 'pill-candidate';
  return 'pill-soft';
}

export const ArtifactReviewPanel = defineComponent({
  name: 'ArtifactReviewPanel',
  props: {
    workflow: { type: Object as () => DagWorkflow, required: true },
    node: { type: Object as () => DagNodeConfig, required: true },
    specialist: { type: Object as () => SpecialistProfile | undefined, default: undefined },
    run: { type: Object as () => WorkflowRunRecord | null, default: null },
    runNode: { type: Object as () => NodeRunRecord | null, default: null },
    fullscreen: { type: Boolean, default: false },
  },
  emits: ['save-workflow', 'remove-node', 'rerun-from-node', 'toggle-fullscreen'],
  setup(props, { emit }) {
    const store = useGuildStore();
    const settingsOpen = ref(false);
    const fullscreenModalOpen = ref(false);
    const switchingRoleModel = ref(false);

    const roleEffectiveEngine = computed(() => {
      const sp = props.specialist;
      if (!sp || !sp.engine || sp.engine === 'primary') return store.primaryEngine.value;
      return store.toolchain.value?.engines.find((e) => e.engine === sp.engine) || null;
    });

    const roleModelOptions = computed(() =>
      getEngineModelOptions(roleEffectiveEngine.value, true),
    );

    async function switchSpecialistModel(nextModel: string) {
      const sp = props.specialist;
      if (!sp) return;
      const clean = (nextModel || '').trim() || 'default';
      if (clean === (sp.model || 'default')) return;
      switchingRoleModel.value = true;
      try {
        await specialistsApi.update(sp.id, { model: clean });
        await store.refreshSpecialists();
        store.showToast(tx(`已将角色「${sp.personaName || sp.name}」模型切换为 ${clean}`, `Changed the model for “${sp.personaName || sp.name}” to ${clean}`));
      } catch (err) {
        store.showToast(tx(`切换角色模型失败：${(err as Error).message}`, `Could not change the role model: ${(err as Error).message}`));
      } finally {
        switchingRoleModel.value = false;
      }
    }
    const contentTab = ref<'deliverable' | 'handoff' | 'trace' | 'history'>('deliverable');
    const thinkingExpanded = ref(true);
    const editingArtifact = ref(false);
    const historyItems = ref<NodeExecutionHistoryItem[]>([]);
    const historyLoading = ref(false);
    const hideDryRun = ref(false);
    const selectedHistoryRunId = ref<string | null>(null);

    const fullContent = ref('');
    const fullHandoff = ref('');
    const editContent = ref('');
    const editHandoff = ref('');
    const editNote = ref('');
    const approvalFeedback = ref('');
    const rejectTargetNodeId = ref('');
    const quickFeedback = ref('');
    const busy = ref('');
    const aiRefineElapsedMs = ref(0);
    const lastAiRefineDurationMs = ref<number | null>(null);
    let aiRefineTimer: ReturnType<typeof setInterval> | null = null;
    let aiRefineAbort: AbortController | null = null;

    const moduleArtifactCount = ref(0);
    const nowTick = ref(Date.now());
    let tickTimer: ReturnType<typeof setInterval> | null = null;

    onMounted(() => {
      tickTimer = setInterval(() => {
        nowTick.value = Date.now();
      }, 1000);
    });
    onBeforeUnmount(() => {
      if (tickTimer) clearInterval(tickTimer);
      if (aiRefineTimer) clearInterval(aiRefineTimer);
      aiRefineAbort?.abort();
    });

    const otherNodes = computed(() =>
      props.workflow.nodes.filter((n) => n.id !== props.node.id),
    );

    // Compute all upstream ancestors for directional rollback (e.g. C -> B or C -> A)
    const ancestorNodes = computed<DagNodeConfig[]>(() => {
      const wf = props.workflow;
      const byId = new Map(wf.nodes.map((n) => [n.id, n]));
      const visited = new Set<string>([props.node.id]);
      const queue = [props.node.id];
      const list: DagNodeConfig[] = [];
      while (queue.length > 0) {
        const cur = queue.shift()!;
        for (const e of wf.edges) {
          if (e.kind === 'loop_on_fail') continue;
          if (e.target === cur && byId.has(e.source) && !visited.has(e.source)) {
            visited.add(e.source);
            list.push(byId.get(e.source)!);
            queue.push(e.source);
          }
        }
      }
      return list;
    });

    const incomingSequenceCount = computed(
      () => props.workflow.edges.filter((e) => e.kind !== 'loop_on_fail' && e.target === props.node.id).length,
    );

    const outgoingSequenceTargets = computed(
      () => new Set(props.workflow.edges.filter((e) => e.kind !== 'loop_on_fail' && e.source === props.node.id).map((e) => e.target)),
    );

    const outgoingRejectEdges = computed(() =>
      props.workflow.edges.filter((e) => e.kind === 'loop_on_fail' && e.source === props.node.id),
    );

    function toggleSequenceEdge(targetId: string) {
      const wf = props.workflow;
      const idx = wf.edges.findIndex(
        (e) => e.kind !== 'loop_on_fail' && e.source === props.node.id && e.target === targetId,
      );
      if (idx >= 0) {
        wf.edges.splice(idx, 1);
      } else {
        wf.edges.push({
          id: `e-${props.node.id}-${targetId}-${Date.now().toString(36).slice(-3)}`,
          source: props.node.id,
          target: targetId,
          kind: 'sequence',
        });
      }
      emit('save-workflow');
    }

    function toggleRejectEdge(targetId: string) {
      const wf = props.workflow;
      const idx = wf.edges.findIndex(
        (e) => e.kind === 'loop_on_fail' && e.source === props.node.id && e.target === targetId,
      );
      if (idx >= 0) {
        wf.edges.splice(idx, 1);
      } else {
        wf.edges.push({
          id: `e-rej-${props.node.id}-${targetId}-${Date.now().toString(36).slice(-3)}`,
          source: props.node.id,
          target: targetId,
          kind: 'loop_on_fail',
          label: tx('↩ 打回返工', '↩ Return for revision'),
        });
      }
      emit('save-workflow');
    }

    const moduleKey = computed(
      () => props.node.moduleKey?.trim() || `${props.workflow.id}:${props.node.id}`,
    );

    const moduleLessonCount = computed(
      () =>
        store.lessons.value.filter(
          (l) =>
            l.moduleKey === moduleKey.value &&
            (l.tier === 'soft' || l.tier === 'promoted_hard_gate'),
        ).length,
    );

    const visibleHistoryItems = computed(() =>
      hideDryRun.value
        ? historyItems.value.filter((item) => item.executionMode !== 'dry_run')
        : historyItems.value,
    );

    const selectedHistoryItem = computed<NodeExecutionHistoryItem | null>(() => {
      if (!selectedHistoryRunId.value) return null;
      return historyItems.value.find((item) => item.runId === selectedHistoryRunId.value) || null;
    });

    const isViewingHistory = computed(
      () => Boolean(selectedHistoryItem.value && selectedHistoryItem.value.runId !== props.run?.id),
    );

    const activeRunId = computed<string | null>(() =>
      isViewingHistory.value ? selectedHistoryItem.value!.runId : props.run?.id || null,
    );

    const activeRunNode = computed<NodeRunRecord | null>(() =>
      isViewingHistory.value ? selectedHistoryItem.value!.node : props.runNode,
    );

    const liveBuffer = computed(() => {
      if (!activeRunId.value) return null;
      return store.nodeStreamMap[`${activeRunId.value}:${props.node.id}`] || null;
    });

    async function loadNodeHistory() {
      historyLoading.value = true;
      try {
        historyItems.value = await workflowsApi.listNodeHistory(props.workflow.id, props.node.id, {
          limit: 60,
          includeDryRun: true,
        });
      } catch {
        historyItems.value = [];
      } finally {
        historyLoading.value = false;
      }
    }

    function selectHistoryItem(item: NodeExecutionHistoryItem) {
      selectedHistoryRunId.value = item.runId === props.run?.id ? null : item.runId;
      editingArtifact.value = false;
      contentTab.value = 'deliverable';
    }

    function backToLatest() {
      selectedHistoryRunId.value = null;
      editingArtifact.value = false;
    }

    async function loadFullArtifact() {
      const targetRunId = activeRunId.value;
      const targetNode = activeRunNode.value;
      if (!targetRunId || !targetNode) {
        fullContent.value = '';
        fullHandoff.value = '';
        return;
      }
      try {
        const res = await workflowsApi.getArtifact(targetRunId, props.node.id);
        fullContent.value = res.content;
        fullHandoff.value = res.handoff;
      } catch {
        fullContent.value = targetNode.outputPreview || '';
        fullHandoff.value = targetNode.finalHandoff || '';
      }
    }

    async function loadModuleStats() {
      try {
        const items = await artifactsApi.list({ moduleKey: moduleKey.value, limit: 20 });
        moduleArtifactCount.value = items.length;
      } catch {
        moduleArtifactCount.value = 0;
      }
    }

    watch(
      () => [props.workflow.id, props.node.id],
      () => {
        selectedHistoryRunId.value = null;
        editingArtifact.value = false;
        void loadNodeHistory();
      },
      { immediate: true },
    );

    watch(
      () => props.run?.id,
      (nextId, prevId) => {
        if (nextId && prevId && nextId !== prevId) {
          selectedHistoryRunId.value = null;
          editingArtifact.value = false;
        }
      },
    );

    watch(
      () => [props.run?.id, props.runNode?.status, props.runNode?.finishedAt, props.runNode?.humanEdited],
      () => {
        void loadNodeHistory();
      },
    );

    watch(
      () => [
        activeRunId.value,
        props.node.id,
        activeRunNode.value?.status,
        activeRunNode.value?.finishedAt,
        activeRunNode.value?.humanEdited,
      ],
      () => {
        void loadFullArtifact();
      },
      { immediate: true },
    );

    watch(
      () => moduleKey.value,
      () => {
        void loadModuleStats();
      },
      { immediate: true },
    );

    function startHumanRefine() {
      editContent.value = fullContent.value || activeRunNode.value?.outputPreview || '';
      editHandoff.value = fullHandoff.value || activeRunNode.value?.finalHandoff || '';
      editNote.value = activeRunNode.value?.humanEditNote || '';
      editingArtifact.value = true;
    }

    async function aiDistillSummary() {
      const targetRunId = activeRunId.value;
      if (!targetRunId || !editNote.value.trim()) {
        store.showToast(tx('请先填写 1–2 句调优批注，再让 AI 帮你整理定稿与交接包', 'Add a short review note before asking AI to revise the deliverable and handoff'));
        return;
      }
      busy.value = 'ai-refine';
      const t0 = Date.now();
      aiRefineElapsedMs.value = 0;
      aiRefineAbort = new AbortController();
      aiRefineTimer = setInterval(() => {
        aiRefineElapsedMs.value = Date.now() - t0;
      }, 100);
      try {
        const res = await workflowsApi.refineSummaryWithAi(
          targetRunId,
          props.node.id,
          editNote.value.trim(),
          false,
          aiRefineAbort.signal,
        );
        const dur = Date.now() - t0;
        lastAiRefineDurationMs.value = dur;
        editContent.value = res.finalContent;
        editHandoff.value = res.finalHandoff;
        store.showToast(tx(`✨ AI 整理完成（耗时 ${(dur / 1000).toFixed(1)}s），审阅无误即可保存或放行`, `✨ AI finished in ${(dur / 1000).toFixed(1)}s. Review the changes before saving or approving.`));
      } catch (err) {
        if ((err as Error).name === 'AbortError') {
          store.showToast(tx('已取消 AI 整理', 'AI revision canceled'));
        } else {
          store.showToast(tx(`AI 整理失败：${(err as Error).message}`, `AI revision failed: ${(err as Error).message}`));
        }
      } finally {
        if (aiRefineTimer) clearInterval(aiRefineTimer);
        aiRefineTimer = null;
        aiRefineAbort = null;
        busy.value = '';
      }
    }

    async function saveRefinedOnly() {
      const targetRunId = activeRunId.value;
      if (!targetRunId) return;
      busy.value = 'save-refine';
      try {
        await workflowsApi.saveRefinedArtifact(targetRunId, props.node.id, {
          finalContent: editContent.value,
          finalHandoff: editHandoff.value,
          humanEditNote: editNote.value.trim() || tx('人工调优定稿', 'Manually revised deliverable'),
        });
        fullContent.value = editContent.value;
        fullHandoff.value = editHandoff.value;
        editingArtifact.value = false;
        await store.refreshRuns();
        await store.refreshArtifactCounts();
        await loadNodeHistory();
        store.showToast(tx('💾 已保存人工调优定稿（AI 原版已自动留档备份）', '💾 Revision saved. The original AI output was archived.'));
      } catch (err) {
        store.showToast(tx(`保存失败：${(err as Error).message}`, `Save failed: ${(err as Error).message}`));
      } finally {
        busy.value = '';
      }
    }

    async function submitCheckpoint(action: 'approve' | 'revise' | 'abort') {
      if (!props.run) return;
      if (action === 'revise' && approvalFeedback.value.trim().length < 2) {
        store.showToast(tx('打回重做时请写明修改意见', 'Add feedback before returning this for revision'));
        return;
      }
      busy.value = action;
      try {
        await workflowsApi.submitCheckpoint(props.run.id, {
          action,
          nodeId: props.node.id,
          rejectTargetNodeId: action === 'revise' && rejectTargetNodeId.value ? rejectTargetNodeId.value : undefined,
          feedback: approvalFeedback.value.trim() || undefined,
          finalContent: action === 'approve' && editingArtifact.value ? editContent.value : undefined,
          finalHandoff: action === 'approve' && editingArtifact.value ? editHandoff.value : undefined,
          humanEditNote: action === 'approve' && editingArtifact.value ? editNote.value.trim() : undefined,
        });
        editingArtifact.value = false;
        approvalFeedback.value = '';
        const chosenTarget = rejectTargetNodeId.value
          ? props.workflow.nodes.find((n) => n.id === rejectTargetNodeId.value)?.label
          : '';
        rejectTargetNodeId.value = '';
        store.showToast(
          action === 'approve'
            ? tx('✅ 已放行定稿，流转至下一位专家', '✅ Approved and sent to the next expert')
            : action === 'revise'
              ? chosenTarget
                ? tx(`🔄 已打回至「${chosenTarget}」并按链路自动重跑`, `🔄 Returned to “${chosenTarget}” and restarted the downstream steps`)
                : tx('🔄 已带意见打回当前专家重做', '🔄 Returned to the current expert with feedback')
              : tx('⏹ 已终止当前运行', '⏹ Run stopped'),
        );
      } catch (err) {
        store.showToast(tx(`提交失败：${(err as Error).message}`, `Submission failed: ${(err as Error).message}`));
      } finally {
        busy.value = '';
      }
    }

    async function submitResourceSupply(payload: {
      resourceResponse?: Record<string, unknown>;
      useDefaultAssumptions?: boolean;
      note?: string;
    }) {
      if (!props.run) return;
      busy.value = 'resources';
      try {
        await workflowsApi.submitCheckpoint(props.run.id, {
          action: 'provide_resources',
          nodeId: props.node.id,
          resourceResponse: payload.resourceResponse,
          useDefaultAssumptions: payload.useDefaultAssumptions,
          feedback: payload.note,
        });
        store.showToast(tx('📦 已提交资源，专家继续产出最终结果', '📦 Resources submitted. The expert will continue.'));
      } catch (err) {
        store.showToast(tx(`提交失败：${(err as Error).message}`, `Submission failed: ${(err as Error).message}`));
      } finally {
        busy.value = '';
      }
    }

    async function submitQuickCorrection() {
      if (quickFeedback.value.trim().length < 4) {
        store.showToast(tx('请输入至少 4 个字符的具体纠错说明', 'Enter at least 4 characters of specific feedback'));
        return;
      }
      try {
        await memoryApi.createCorrection({
          specialistId: props.node.specialistId,
          source: 'dag_node_feedback',
          sourceRefId: `${activeRunId.value || props.workflow.id}/${props.node.id}`,
          rawFeedback: quickFeedback.value.trim(),
          contextExcerpt: (fullContent.value || '').slice(0, 220),
        });
        quickFeedback.value = '';
        await store.refreshMemory();
      } catch (err) {
        store.showToast(tx(`提交失败：${(err as Error).message}`, `Submission failed: ${(err as Error).message}`));
      }
    }

    function copyDeliverable() {
      const text = contentTab.value === 'handoff' ? fullHandoff.value : fullContent.value;
      if (!text) return;
      void navigator.clipboard?.writeText(text);
      store.showToast(tx('已复制 Markdown 到剪贴板', 'Markdown copied to clipboard'));
    }

    return () => {
      const node = props.node;
      const sp = props.specialist;
      const rn = activeRunNode.value;
      const isRunning = rn?.status === 'running';
      const isAwaitingInput = !isViewingHistory.value && rn?.status === 'awaiting_input' && rn.pendingResourceRequest;
      const isAwaitingApproval = !isViewingHistory.value && rn?.status === 'awaiting_approval';
      const displayedBody = isRunning && liveBuffer.value?.response
        ? liveBuffer.value.response
        : fullContent.value || rn?.outputPreview || '';

      return (
        <aside class={`artifact-review-panel ${props.fullscreen ? 'is-fullscreen' : ''}`}>
          {/* Ultra-Compact 1-Line Header (leaves 80%+ vertical space for artifact!) */}
          <div class="arp-header">
            <div style="display:flex;align-items:center;gap:8px;min-width:0;flex:1;">
              <div class="persona-avatar sm" style={{ background: sp?.color || '#334155' }}>
                {(sp?.personaName || sp?.name || tx('专', 'E')).slice(0, 1)}
              </div>
              <div style="min-width:0;">
                <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                  <strong style="font-size:13.5px;">{node.label}</strong>
                  <span class="engine-tag">{store.formatEngineLabel(sp?.engine)}</span>
                  {sp && (
                    <Select
                      size="small"
                      showSearch
                      dropdownMatchSelectWidth={false}
                      style="min-width:130px;max-width:210px;"
                      value={sp.model || 'default'}
                      options={roleModelOptions.value}
                      loading={switchingRoleModel.value}
                      disabled={switchingRoleModel.value}
                      onUpdate:value={(v: unknown) => {
                        void switchSpecialistModel(String(v ?? 'default'));
                      }}
                    />
                  )}
                  {rn && (
                    <span class={`pill ${rn.status === 'passed' ? 'pill-hired' : rn.status === 'failed' ? 'pill-rejected' : rn.status === 'awaiting_approval' || rn.status === 'awaiting_input' ? 'pill-checkpoint' : 'pill-soft'} tabular`}>
                      {statusLabels.value[rn.status] || rn.status}
                      {isRunning && rn.startedAt
                        ? ` · ${Math.max(0, Math.floor((nowTick.value - Date.parse(rn.startedAt)) / 1000))}s`
                        : rn.durationMs
                          ? ` · ${(rn.durationMs / 1000).toFixed(1)}s`
                          : ''}
                    </span>
                  )}
                  {rn?.humanEdited && <span class="pill pill-hard">{tx('✎ 已人工调优', '✎ Manually revised')}</span>}
                </div>
                {(rn?.resolvedWorkingDir || (node.workingDirMode === 'custom' && node.workingDir) || sp?.defaultWorkingDir) && (
                  <div style="font-size:11px;color:var(--text-muted);font-family:var(--font-mono);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                    📁 {rn?.resolvedWorkingDir || (node.workingDirMode === 'custom' ? node.workingDir : sp?.defaultWorkingDir)}
                    {node.workingDirMode === 'custom' ? tx('（节点自定义）', '(Custom node directory)') : tx('（继承上级/默认）', '(Inherited or default)')}
                  </div>
                )}
              </div>
            </div>

            <div style="display:flex;align-items:center;gap:5px;flex-shrink:0;">
              <Button
                size="small"
                type={node.requireApproval ? 'primary' : 'default'}
                title={tx('切换是否为关键把关节点', 'Toggle required approval for this node')}
                onClick={() => {
                  node.requireApproval = !node.requireApproval;
                  emit('save-workflow');
                }}
              >
                ⚑ {node.requireApproval ? tx('已设把关', 'Approval required') : tx('设把关', 'Require approval')}
              </Button>
              <Button
                size="small"
                type={settingsOpen.value ? 'primary' : 'default'}
                onClick={() => (settingsOpen.value = !settingsOpen.value)}
              >
                {tx('⚙ 设置', '⚙ Settings')}
              </Button>
              <Button
                size="small"
                title={tx('打开宽屏滑动抽屉单独向这位专家提问', 'Open a separate conversation with this expert')}
                onClick={() => store.openConsultDrawer(node.specialistId, props.run?.targetRepo)}
              >
                {tx('💬 单聊', '💬 Chat')}
              </Button>
              <Button
                size="small"
                type="primary"
                ghost
                title={tx('大屏 Markdown 预览与回复纠偏', 'Open the full-screen Markdown preview and reply')}
                onClick={() => (fullscreenModalOpen.value = true)}
              >
                {tx('⤢ 大屏查看/回复', '⤢ Open / Reply')}
              </Button>
            </div>
          </div>

          {/* Collapsible Compact Node Settings (collapsed by default!) */}
          {settingsOpen.value && (
            <div class="arp-settings-drawer">
              <div class="form-grid-2">
                <label class="field-mini">
                  <span>{tx('节点名称', 'Node name')}</span>
                  <input
                    class="input"
                    value={node.label}
                    onInput={(e) => (node.label = (e.target as HTMLInputElement).value)}
                  />
                </label>
                <label class="field-mini">
                  <span>{tx('指派专家（换人自动继承本模块经验与产物）', 'Assigned expert (module lessons and artifacts carry over)')}</span>
                  <select
                    class="select"
                    value={node.specialistId}
                    onChange={(e) => {
                      node.specialistId = (e.target as HTMLSelectElement).value;
                      emit('save-workflow');
                    }}
                  >
                    {store.specialists.value
                      .filter((s) => !s.isMetaInterviewer)
                      .map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.personaName || s.name} ({s.engineConfigured === false ? tx('待配引擎', 'Engine required') : s.engine})
                        </option>
                      ))}
                  </select>
                </label>
                <label class="field-mini">
                  <span>{tx('责任模块标识（moduleKey，换专家共享记忆）', 'Module key (preserves shared memory across experts)')}</span>
                  <input
                    class="input"
                    value={node.moduleKey || ''}
                    placeholder={moduleKey.value}
                    onInput={(e) => (node.moduleKey = (e.target as HTMLInputElement).value)}
                  />
                </label>
                <label class="field-mini">
                  <span>{tx('互审打回最多自动返工轮次（防死循环）', 'Maximum automatic review retries')}</span>
                  <input
                    class="input tabular"
                    type="number"
                    min={1}
                    max={5}
                    value={node.maxRejectLoops ?? 2}
                    onInput={(e) =>
                      (node.maxRejectLoops = Math.max(1, Math.min(5, Number((e.target as HTMLInputElement).value) || 2)))
                    }
                  />
                </label>
              </div>

              <div class="module-inherit-banner">
                <label class="check-row">
                  <input
                    type="checkbox"
                    checked={node.inheritModuleContext !== false}
                    onChange={(e) => (node.inheritModuleContext = (e.target as HTMLInputElement).checked)}
                  />
                  <span>
                    {tx('继承本模块历史资产：当前模块已沉淀', 'Module history:')}{' '}
                    <strong>{moduleLessonCount.value} {tx('条共享经验', ' shared lessons')}</strong> +{' '}
                    <strong>{moduleArtifactCount.value} {tx('份历史产物', ' previous artifacts')}</strong>{tx('，对当前负责人透明开放', ', available to the assigned expert')}
                  </span>
                </label>
              </div>

              {/* Working Directory Config (Default: Inherit Upstream) */}
              <div class="contract-preview-card" style="padding:10px;">
                <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;">
                  <span class="section-label" style="margin:0;">{tx('📁 节点工作目录', '📁 Node working directory')}</span>
                  <select
                    class="select"
                    style="width:230px;padding:3px 8px;font-size:11.5px;"
                    value={node.workingDirMode || 'inherit_upstream'}
                    onChange={(e) => {
                      node.workingDirMode = (e.target as HTMLSelectElement).value as
                        | 'inherit_upstream'
                        | 'custom';
                      emit('save-workflow');
                    }}
                  >
                    <option value="inherit_upstream">{tx('默认继承（上级角色 → 运行目录 → 角色默认）', 'Inherit (upstream → run → role default)')}</option>
                    <option value="custom">{tx('自定义独立工作目录', 'Use a custom directory')}</option>
                  </select>
                </div>
                {node.workingDirMode === 'custom' ? (
                  <DirectoryPicker
                    modelValue={node.workingDir || ''}
                    placeholder={tx('选择该节点专属工作目录（如 D:\\repo\\e2e）', 'Choose a working directory (e.g. D:\\repo\\e2e)')}
                    compact
                    onUpdate:modelValue={(v) => {
                      node.workingDir = v;
                      emit('save-workflow');
                    }}
                  />
                ) : (
                  <div style="font-size:11.5px;color:var(--text-secondary);">
                    {tx('当前默认继承上游节点目录；若无上游则使用本次运行目录或角色默认目录', 'Uses the upstream directory when available, then the run directory or role default.')}
                    {sp?.defaultWorkingDir ? tx(`（角色默认：${sp.defaultWorkingDir}）`, ` (role default: ${sp.defaultWorkingDir})`) : ''}。
                  </div>
                )}
              </div>

              {/* Quick Edge / Connection Manager */}
              {otherNodes.value.length > 0 && (
                <div class="contract-preview-card" style="padding:10px;display:flex;flex-direction:column;gap:8px;">
                  <div class="section-label" style="margin:0;">{tx('🔗 快捷连线配置（点击即连/断开，无需手动拖线）', '🔗 Quick connections (click to connect or disconnect)')}</div>
                  <div>
                    <div style="font-size:11.5px;color:var(--text-secondary);margin-bottom:4px;">
                      {tx('完成后顺流交给（顺序实线 →）：', 'Send completed output to (solid arrow →):')}
                    </div>
                    <div style="display:flex;flex-wrap:wrap;gap:6px;">
                      {otherNodes.value.map((other) => {
                        const connected = outgoingSequenceTargets.value.has(other.id);
                        return (
                          <button
                            key={other.id}
                            type="button"
                            class={`btn btn-sm ${connected ? 'btn-primary' : ''}`}
                            onClick={() => toggleSequenceEdge(other.id)}
                          >
                            {connected ? '✓ → ' : '+ → '}
                            {other.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  {ancestorNodes.value.length > 0 && (
                    <div>
                      <div style="font-size:11.5px;color:var(--text-secondary);margin-bottom:4px;">
                        {tx('评审不通过可打回给（橙色虚线 ↩，支持跨级打回并自动重跑中间链路）：', 'Return failed reviews to (dashed arrow ↩, reruns intermediate nodes):')}
                      </div>
                      <div style="display:flex;flex-wrap:wrap;gap:6px;">
                        {ancestorNodes.value.map((anc) => {
                          const hasReject = outgoingRejectEdges.value.some((e) => e.target === anc.id);
                          return (
                            <button
                              key={anc.id}
                              type="button"
                              class={`btn btn-sm ${hasReject ? 'btn-warning' : ''}`}
                              onClick={() => toggleRejectEdge(anc.id)}
                            >
                              {hasReject ? tx('↩ 已连 ', '↩ Linked ') : tx('+ 打回 ', '+ Return to ')}
                              {anc.label}
                            </button>
                          );
                        })}
                      </div>
                      {outgoingRejectEdges.value.length > 0 && (
                        <div style="display:flex;flex-direction:column;gap:5px;margin-top:6px;">
                          {outgoingRejectEdges.value.map((edge) => {
                            const tNode = props.workflow.nodes.find((n) => n.id === edge.target);
                            return (
                              <div key={edge.id} style="display:flex;align-items:center;gap:6px;">
                                <span style="font-size:11px;color:#b45309;white-space:nowrap;">
                                  {tx('↩ 打回「', '↩ Return to “')}{tNode?.label || edge.target}{tx('」条件：', '” when:')}
                                </span>
                                <input
                                  class="input"
                                  style="padding:3px 7px;font-size:11.5px;flex:1;"
                                  value={edge.condition || ''}
                                  placeholder={tx('如：架构/需求设计缺陷时打回此节点', 'E.g. return here when the architecture needs revision')}
                                  onInput={(e) => (edge.condition = (e.target as HTMLInputElement).value)}
                                  onBlur={() => emit('save-workflow')}
                                />
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Fan-in Join Config when >= 2 incoming sequence edges */}
              {incomingSequenceCount.value >= 2 && (
                <div class="module-inherit-banner" style="background:var(--accent-soft);border-color:color-mix(in srgb, var(--accent) 30%, transparent);">
                  <label class="check-row">
                    <input
                      type="checkbox"
                      checked={node.joinEvaluationPrompt !== false}
                      onChange={(e) => {
                        node.joinEvaluationPrompt = (e.target as HTMLInputElement).checked;
                        emit('save-workflow');
                      }}
                    />
                    <span>
                      ⚡ <strong>{tx('多路并行汇聚评估模式', 'Compare parallel outputs')}</strong>
                      {tx(
                        `（当前接收 ${incomingSequenceCount.value} 路独立并行产物，自动注入对比评分与综合总结指令）`,
                        ` (compare and score ${incomingSequenceCount.value} independent outputs)`,
                      )}
                    </span>
                  </label>
                </div>
              )}

              <div style="display:flex;gap:12px;flex-wrap:wrap;">
                <label class="check-row">
                  <input
                    type="checkbox"
                    checked={node.enabled}
                    onChange={(e) => (node.enabled = (e.target as HTMLInputElement).checked)}
                  />
                  <span>{tx('启用节点', 'Enable node')}</span>
                </label>
                <label class="check-row">
                  <input
                    type="checkbox"
                    checked={Boolean(node.optional)}
                    onChange={(e) => (node.optional = (e.target as HTMLInputElement).checked)}
                  />
                  <span>{tx('允许降级不阻塞下游', 'Allow degraded output to continue downstream')}</span>
                </label>
              </div>

              <label class="field-mini">
                <span>{tx('节点补充指令（可选）', 'Additional node instructions (optional)')}</span>
                <textarea
                  class="textarea"
                  rows={2}
                  value={node.customInstruction || ''}
                  onInput={(e) => (node.customInstruction = (e.target as HTMLTextAreaElement).value)}
                />
              </label>

              <div style="display:flex;justify-content:space-between;gap:8px;">
                <div style="display:flex;gap:6px;">
                  <Button size="small" type="primary" onClick={() => emit('save-workflow')}>
                    {tx('保存节点设置', 'Save node settings')}
                  </Button>
                  <Button size="small" onClick={() => emit('rerun-from-node', node.id)}>
                    {tx('▶ 从此节点起执行', '▶ Run from this node')}
                  </Button>
                </div>
                <Popconfirm
                  title={tx(`确认移除节点「${node.label}」及其关联连线吗？`, `Remove “${node.label}” and its connections?`)}
                  okText={tx('确认移除', 'Remove')}
                  cancelText={tx('取消', 'Cancel')}
                  okType="danger"
                  onConfirm={() => emit('remove-node', node.id)}
                >
                  <Button size="small" danger>
                    {tx('移除该节点', 'Remove node')}
                  </Button>
                </Popconfirm>
              </div>
            </div>
          )}

          {/* Artifact Viewer Toolbar */}
          <div class="arp-subbar">
            <div style="display:flex;gap:4px;flex-wrap:wrap;">
              <button
                class={`arp-tab ${contentTab.value === 'deliverable' ? 'active' : ''}`}
                onClick={() => (contentTab.value = 'deliverable')}
              >
                {tx('📄 最终产物', '📄 Deliverable')}
              </button>
              <button
                class={`arp-tab ${contentTab.value === 'handoff' ? 'active' : ''}`}
                onClick={() => (contentTab.value = 'handoff')}
              >
                {tx('🤝 下游交接', '🤝 Handoff')}
              </button>
              <button
                class={`arp-tab ${contentTab.value === 'trace' ? 'active' : ''}`}
                onClick={() => (contentTab.value = 'trace')}
              >
                {tx('🧠 思考与打回', '🧠 Reasoning & revisions')}
                {(rn?.peerRejectHistory?.length || 0) > 0 && (
                  <span class="nav-badge tabular">{rn!.peerRejectHistory!.length}</span>
                )}
              </button>
              <button
                class={`arp-tab ${contentTab.value === 'history' ? 'active' : ''}`}
                onClick={() => (contentTab.value = 'history')}
              >
                {tx('🕘 运行记录', '🕘 Run history')}
                {historyItems.value.length > 0 && (
                  <span class="nav-badge tabular">{historyItems.value.length}</span>
                )}
              </button>
            </div>
            <div style="display:flex;gap:5px;flex-shrink:0;">
              {rn && !isRunning && contentTab.value !== 'history' && (
                <button
                  class={`btn btn-sm ${editingArtifact.value ? 'btn-accent' : ''}`}
                  onClick={() => (editingArtifact.value ? (editingArtifact.value = false) : startHumanRefine())}
                >
                  {editingArtifact.value ? tx('退出编辑', 'Exit editing') : tx('✏️ 人工调优定稿', '✏️ Revise deliverable')}
                </button>
              )}
              {contentTab.value !== 'history' && (
                <button class="btn btn-sm" onClick={copyDeliverable} disabled={!fullContent.value}>
                  {tx('复制', 'Copy')}
                </button>
              )}
            </div>
          </div>

          {/* Historical Record Context Banner */}
          {isViewingHistory.value && selectedHistoryItem.value && (
            <div class="arp-history-banner">
              <div class="arp-history-banner-info">
                <span class="pill pill-checkpoint">{tx('历史记录', 'History')}</span>
                <span class="tabular" style="font-weight:600;white-space:nowrap;">
                  {formatRunTime(selectedHistoryItem.value.node.startedAt || selectedHistoryItem.value.runStartedAt)}
                </span>
                <span class="arp-history-banner-req" title={selectedHistoryItem.value.requirement}>
                  {selectedHistoryItem.value.requirement || tx('（无需求描述）', '(No requirement)')}
                </span>
              </div>
              <div style="display:flex;gap:6px;flex-shrink:0;">
                <button class="btn btn-sm" onClick={() => (contentTab.value = 'history')}>
                  {tx('返回记录列表', 'Back to history')}
                </button>
                <button class="btn btn-sm btn-primary" onClick={backToLatest}>
                  {tx('回到最新', 'Back to latest')}
                </button>
              </div>
            </div>
          )}

          {/* 80%+ Main Scrollable Artifact Body */}
          <div class="arp-body">
            {rn?.error && (
              <div class="arp-error-callout">
                <strong>{tx('⚠ 执行异常提示：', '⚠ Execution warning:')}</strong> {rn.error}
              </div>
            )}

            {isAwaitingInput && rn?.pendingResourceRequest && (
              <div style="margin-bottom:12px;">
                <ResourceRequestCard
                  request={rn.pendingResourceRequest}
                  busy={busy.value === 'resources'}
                  onSubmit={(p) => submitResourceSupply(p)}
                  onAssume={(p) => submitResourceSupply({ useDefaultAssumptions: true, note: p.note })}
                />
              </div>
            )}

            {editingArtifact.value ? (
              <div class="refine-editor-wrap">
                <div class="refine-ai-bar">
                  <input
                    class="input"
                    style="flex:1;"
                    value={editNote.value}
                    placeholder={tx('输入调优批注（如：删掉过度设计的缓存层，明确给出 SQL 字段变更清单）', 'Add review notes, e.g. remove the caching layer and list the SQL field changes')}
                    onInput={(e) => (editNote.value = (e.target as HTMLInputElement).value)}
                  />
                  <button
                    class="btn btn-sm btn-accent"
                    disabled={busy.value === 'ai-refine'}
                    onClick={aiDistillSummary}
                  >
                    {busy.value === 'ai-refine'
                      ? tx(`AI 整理中… ${(aiRefineElapsedMs.value / 1000).toFixed(1)}s`, `AI revising… ${(aiRefineElapsedMs.value / 1000).toFixed(1)}s`)
                      : tx('✨ AI 按批注整理定稿', '✨ Revise with AI')}
                  </button>
                  {busy.value === 'ai-refine' && (
                    <button
                      class="btn btn-sm btn-danger"
                      onClick={() => aiRefineAbort?.abort()}
                    >
                      {tx('取消', 'Cancel')}
                    </button>
                  )}
                  {busy.value !== 'ai-refine' && lastAiRefineDurationMs.value !== null && (
                    <span class="pill pill-soft tabular" style="font-size:11px;">
                      {tx('上次整理耗时', 'Last revision time')} {(lastAiRefineDurationMs.value / 1000).toFixed(1)}s
                    </span>
                  )}
                </div>

                <label class="field-mini">
                  <span>{tx('最终交付产物正文（Markdown，原版将自动保留为 .raw.md）', 'Final deliverable (Markdown). The original is retained as .raw.md.')}</span>
                  <textarea
                    class="textarea"
                    style="min-height:240px;font-family:var(--font-mono);font-size:12px;"
                    value={editContent.value}
                    onInput={(e) => (editContent.value = (e.target as HTMLTextAreaElement).value)}
                  />
                </label>

                <label class="field-mini">
                  <span>{tx('给下一位专家的交接包（下游专家将直接据此接力）', 'Handoff notes for the next expert')}</span>
                  <textarea
                    class="textarea"
                    rows={4}
                    value={editHandoff.value}
                    onInput={(e) => (editHandoff.value = (e.target as HTMLTextAreaElement).value)}
                  />
                </label>

                <div style="display:flex;gap:8px;flex-wrap:wrap;">
                  {!isAwaitingApproval && (
                    <>
                      <button
                        class="btn btn-sm btn-primary"
                        disabled={busy.value === 'save-refine'}
                        onClick={saveRefinedOnly}
                      >
                        {tx('💾 保存定稿并留档', '💾 Save revision')}
                      </button>
                      <button
                        class="btn btn-sm btn-success"
                        onClick={async () => {
                          await saveRefinedOnly();
                          emit('rerun-from-node', node.id);
                        }}
                      >
                        {tx('▶ 保存并基于此定稿续跑下游', '▶ Save and continue downstream')}
                      </button>
                    </>
                  )}
                </div>
              </div>
            ) : contentTab.value === 'deliverable' ? (
              <>
                {(isRunning ||
                  Boolean(liveBuffer.value?.thinking) ||
                  Boolean(liveBuffer.value?.traceEvents?.length)) && (
                  <div class="live-thinking-inline">
                    <div
                      class="live-thinking-inline-head"
                      onClick={() => (thinkingExpanded.value = !thinkingExpanded.value)}
                    >
                      <span style="display:flex;align-items:center;gap:6px;">
                        {isRunning && <span class="live-pulse-dot" />}
                        {isRunning
                          ? liveBuffer.value?.response
                            ? tx('🧠 思考推理与执行轨迹（正文已开始输出）', '🧠 Reasoning & execution trace (output in progress)')
                            : tx('🧠 角色正在实时思考推演…', '🧠 Expert is reasoning…')
                          : tx('🧠 本次思考推理与执行轨迹', '🧠 Reasoning & execution trace')}
                      </span>
                      <span style="font-size:11px;font-weight:500;">
                        {thinkingExpanded.value ? tx('收起 ▲', 'Collapse ▲') : tx('展开 ▼', 'Expand ▼')}
                      </span>
                    </div>
                    {thinkingExpanded.value && (
                      <div class="live-thinking-inline-body">
                        {liveBuffer.value?.traceEvents && liveBuffer.value.traceEvents.length > 0 && (
                          <div class="live-trace-chips">
                            {liveBuffer.value.traceEvents.slice(-6).map((evt, idx) => (
                              <span key={idx} class="live-trace-chip tabular" title={evt.detail || ''}>
                                {(evt.elapsedMs / 1000).toFixed(1)}s · {evt.summary}
                              </span>
                            ))}
                          </div>
                        )}
                        <MarkdownView
                          content={liveBuffer.value?.thinking || ''}
                          streaming={isRunning}
                          variant="thinking"
                          emptyText={isRunning ? tx('正在唤醒引擎并读取上下文，请稍候…', 'Starting the engine and loading context…') : tx('（无独立思考内容）', '(No separate reasoning output)')}
                        />
                      </div>
                    )}
                  </div>
                )}
                {!rn && sp?.outputContract && (
                  <div class="contract-preview-card">
                    <div class="section-label">{tx('本专家目标结果契约（尚未执行）', 'Expected output (node has not run)')}</div>
                    <div>
                      <strong>{tx('给用户看：', 'For the user:')}</strong>
                      {sp.outputContract.userGoal}
                    </div>
                    <div style="margin-top:4px;">
                      <strong>{tx('给下位专家：', 'For the next expert:')}</strong>
                      {sp.outputContract.nextSpecialistGoal}
                    </div>
                  </div>
                )}
                <MarkdownView
                  content={displayedBody}
                  streaming={isRunning}
                  variant="answer"
                  emptyText={tx('该节点尚未执行。点击左侧画布的「📌 需求输入起点」填写需求并启动流程即可看到完整产物。', 'This node has not run. Enter a requirement at the start node and run the workflow to see its output.')}
                />
              </>
            ) : contentTab.value === 'handoff' ? (
              <MarkdownView
                content={fullHandoff.value || rn?.finalHandoff || ''}
                variant="answer"
                emptyText={tx('暂无下游交接摘要（执行完成后自动生成，也可点击「✏️ 人工调优定稿」自定义交接包）', 'No handoff yet. One is generated after execution. You can also add one under Revise deliverable.')}
              />
            ) : contentTab.value === 'history' ? (
              <div class="arp-history-wrap">
                <div class="arp-history-toolbar">
                  <span style="font-size:12px;color:var(--text-secondary);">
                    {tx('本专家在当前任务中共运行', 'Runs by this expert:')}{' '}
                    <strong class="tabular">{visibleHistoryItems.value.length}</strong> {tx('次（按时间倒序，点击查看完整产物）', ' (newest first; select a run to view its output)')}
                  </span>
                  <div style="display:flex;align-items:center;gap:10px;">
                    <label class="check-row" style="font-size:11.5px;color:var(--text-secondary);">
                      <input
                        type="checkbox"
                        checked={hideDryRun.value}
                        onChange={(e) => (hideDryRun.value = (e.target as HTMLInputElement).checked)}
                      />
                      <span>{tx('隐藏模拟校验', 'Hide simulations')}</span>
                    </label>
                    <button
                      class="btn btn-sm"
                      disabled={historyLoading.value}
                      onClick={() => void loadNodeHistory()}
                    >
                      {historyLoading.value ? tx('刷新中…', 'Refreshing…') : tx('刷新', 'Refresh')}
                    </button>
                  </div>
                </div>

                {historyLoading.value && historyItems.value.length === 0 ? (
                  <div class="empty-card">{tx('正在加载历史运行记录…', 'Loading run history…')}</div>
                ) : visibleHistoryItems.value.length === 0 ? (
                  <div class="empty-card">
                    <p style="margin:0 0 6px;font-weight:550;">{tx('暂无运行记录', 'No run history')}</p>
                    <p style="margin:0;font-size:12px;color:var(--text-muted);">
                      {tx('该专家在当前任务中每运行一次，都会自动在此留存一条记录，方便随时回溯历史产物与交接包。', 'Each run adds a record with its artifacts and handoff notes.')}
                    </p>
                  </div>
                ) : (
                  <div class="arp-history-list">
                    {visibleHistoryItems.value.map((item, idx) => {
                      const seqNo = visibleHistoryItems.value.length - idx;
                      const isLatest = item.runId === props.run?.id;
                      const isActive = item.runId === activeRunId.value;
                      const previewText = (item.node.outputPreview || '')
                        .replace(/\s+/g, ' ')
                        .trim();
                      return (
                        <article
                          key={item.runId}
                          class={`arp-history-item ${isActive ? 'is-active' : ''}`}
                          onClick={() => selectHistoryItem(item)}
                        >
                          <div class="arp-history-item-head">
                            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0;">
                              <span class="arp-history-seq tabular">#{seqNo}</span>
                              <span class="arp-history-time tabular">
                                {formatRunTime(item.node.startedAt || item.runStartedAt)}
                              </span>
                              <span class={`pill ${statusPillClass(item.node.status)} tabular`}>
                                {statusLabels.value[item.node.status] || item.node.status}
                                {item.node.durationMs ? ` · ${(item.node.durationMs / 1000).toFixed(1)}s` : ''}
                              </span>
                              <span class="engine-tag">{item.node.engine}</span>
                              {item.executionMode === 'dry_run' && (
                                <span class="pill pill-soft">{tx('🧪 模拟', '🧪 Simulation')}</span>
                              )}
                              {item.node.humanEdited && (
                                <span class="pill pill-hard">{tx('✎ 已调优', '✎ Revised')}</span>
                              )}
                              {(item.node.revisionCount || 0) > 0 && (
                                <span class="pill pill-checkpoint tabular">
                                  {tx(`↩ 返工 ${item.node.revisionCount} 次`, `↩ Revisions: ${item.node.revisionCount}`)}
                                </span>
                              )}
                            </div>
                            <div style="display:flex;align-items:center;gap:5px;flex-shrink:0;">
                              {isLatest && <span class="pill pill-hired">{tx('最新', 'Latest')}</span>}
                              {isActive && <span class="pill pill-candidate">{tx('当前查看', 'Viewing')}</span>}
                            </div>
                          </div>

                          <div class="arp-history-req" title={item.requirement}>
                            <span style="color:var(--text-muted);">{tx('任务需求：', 'Requirement:')}</span>
                            {item.requirement || tx('（未填写需求说明）', '(No requirement)')}
                          </div>

                          {item.node.error ? (
                            <div class="arp-history-err">⚠ {item.node.error}</div>
                          ) : previewText ? (
                            <div class="arp-history-preview">{previewText}</div>
                          ) : null}
                        </article>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : (
              <div style="display:flex;flex-direction:column;gap:12px;">
                {(rn?.peerRejectHistory || []).length > 0 && (
                  <div class="peer-reject-box">
                    <div class="section-label" style="color:var(--danger);">
                      {tx(
                        `↩ 专家互审打回记录（共 ${rn!.peerRejectHistory!.length} 次）`,
                        `↩ Peer review returns (${rn!.peerRejectHistory!.length})`,
                      )}
                    </div>
                    {rn!.peerRejectHistory!.map((entry, idx) => (
                      <div key={idx} class="peer-reject-item">
                        <div>
                          <strong>{tx(
                            `第 ${entry.round} 轮 · 来自「${entry.fromLabel}」：`,
                            `Round ${entry.round} from “${entry.fromLabel}”: `,
                          )}</strong>{entry.reason}
                        </div>
                        <ul style="margin:4px 0 0;padding-left:18px;font-size:12px;">
                          {entry.requiredFixes.map((f, i) => (
                            <li key={i}>{f}</li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                )}
                <MarkdownView
                  content={liveBuffer.value?.thinking || ''}
                  streaming={isRunning}
                  variant="thinking"
                  emptyText={tx('（无实时思考流记录）', '(No live reasoning trace)')}
                />
              </div>
            )}
          </div>

          {/* Inline Approval / Arbitration Bar right below full artifact */}
          {isAwaitingApproval && (
            <div class="arp-approval-footer">
              {rn?.humanFeedback && (
                <div style="font-size:12px;color:#92400e;margin-bottom:6px;font-weight:550;">
                  {rn.humanFeedback}
                </div>
              )}
              <div style="display:flex;gap:6px;margin-bottom:8px;">
                <input
                  class="input"
                  value={approvalFeedback.value}
                  placeholder={tx('可选补充指示；如需打回重做请填写具体修改意见…', 'Add instructions or explain what needs to change before returning for revision…')}
                  onInput={(e) => (approvalFeedback.value = (e.target as HTMLInputElement).value)}
                />
              </div>
              <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
                <button
                  class="btn btn-sm btn-success"
                  disabled={Boolean(busy.value)}
                  onClick={() => submitCheckpoint('approve')}
                >
                  ✅ {editingArtifact.value ? tx('以调优定稿放行，流转下一步', 'Approve revised output and continue') : tx('审校通过，流转下一步', 'Approve and continue')}
                </button>
                {ancestorNodes.value.length > 0 && (
                  <select
                    class="select"
                    style="width:auto;max-width:220px;padding:3px 8px;font-size:11.5px;"
                    value={rejectTargetNodeId.value}
                    onChange={(e) => (rejectTargetNodeId.value = (e.target as HTMLSelectElement).value)}
                  >
                    <option value="">{tx('打回目标：当前节点重做', 'Return to the current node')}</option>
                    {ancestorNodes.value.map((anc) => (
                      <option key={anc.id} value={anc.id}>
                        {tx('↩ 打回至「', '↩ Return to “')}{anc.label}{tx('」并重跑后续链路', '” and rerun downstream')}
                      </option>
                    ))}
                  </select>
                )}
                <Button
                  size="small"
                  disabled={Boolean(busy.value)}
                  onClick={() => submitCheckpoint('revise')}
                >
                  🔄 {rejectTargetNodeId.value ? tx('定向打回上游', 'Return to an upstream node') : tx('打回重做', 'Return for revision')}
                </Button>
                <Popconfirm
                  title={tx('确认终止当前运行吗？', 'Stop the current run?')}
                  okText={tx('确认终止', 'Stop run')}
                  cancelText={tx('取消', 'Cancel')}
                  okType="danger"
                  onConfirm={() => submitCheckpoint('abort')}
                >
                  <Button size="small" danger disabled={Boolean(busy.value)}>
                    {tx('⏹ 终止', '⏹ Stop')}
                  </Button>
                </Popconfirm>
              </div>
            </div>
          )}

          {/* Compact 1-Line Quick Correction Footer */}
          {!isAwaitingApproval && (
            <div class="arp-quick-feedback">
              <Input
                size="small"
                value={quickFeedback.value}
                placeholder={tx('💬 发现产物偏差？记一句纠偏沉淀经验（或点右上角「大屏查看/回复」追问修订）', '💬 Add a correction to capture a lesson, or open the full-screen view to request a revision')}
                onUpdate:value={(v: string) => (quickFeedback.value = v)}
                onPressEnter={() => void submitQuickCorrection()}
              />
              <Button size="small" onClick={submitQuickCorrection}>
                {tx('纠偏入库', 'Save correction')}
              </Button>
            </div>
          )}

          {/* Fullscreen Markdown Preview + Reply Correction Workbench */}
          <ArtifactFullscreenModal
            open={fullscreenModalOpen.value}
            workflowId={props.workflow.id}
            runId={activeRunId.value}
            node={node}
            specialist={sp}
            runNode={rn}
            content={displayedBody}
            handoff={fullHandoff.value || rn?.finalHandoff || ''}
            isRunning={isRunning}
            isAwaitingApproval={isAwaitingApproval}
            onClose={() => (fullscreenModalOpen.value = false)}
            onUpdated={(payload: { content: string; handoff: string }) => {
              fullContent.value = payload.content;
              fullHandoff.value = payload.handoff;
              void store.refreshRuns();
            }}
          />
        </aside>
      );
    };
  },
});
