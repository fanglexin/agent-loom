import { Background } from '@vue-flow/background';
import { Controls } from '@vue-flow/controls';
import { Handle, MarkerType, Position, VueFlow, type Connection, type Edge, type Node } from '@vue-flow/core';
import dagre from 'dagre';
import { computed, defineComponent, ref, watch } from 'vue';
import type { DagNodeConfig, DagWorkflow, NodeRunRecord } from '../../shared/types';
import { workflowsApi } from '../api/workflowsApi';
import { DirectoryPicker } from '../components/common/DirectoryPicker';
import { ArtifactReviewPanel } from '../components/workflow/ArtifactReviewPanel';
import { CheckpointStrip } from '../components/workflow/CheckpointStrip';
import { WorkflowListView } from '../components/workflow/WorkflowListView';
import { useGuildStore } from '../composables/useGuildStore';

const START_NODE_ID = '__START__';

const RECENT_REPOS = [
  'd:\\edgeros\\agent-guild',
  'd:\\edgeros\\aco-web\\aco-hub-feat-code',
];

const STATUS_LABEL: Record<string, string> = {
  pending: '待执行',
  running: '执行中',
  awaiting_input: '🙋 待补资源',
  awaiting_approval: '⚑ 待审校',
  rejected_by_peer: '↩ 返工中',
  passed: '已通过',
  failed: '失败',
  degraded: '降级',
  skipped: '跳过',
  aborted: '已中止',
};

export const WorkflowHubView = defineComponent({
  name: 'WorkflowHubView',
  setup() {
    const store = useGuildStore();
    const requirement = ref('');
    const targetRepo = ref('d:\\edgeros\\agent-guild');
    const selectedId = ref<string>(START_NODE_ID);
    const addPopoverOpen = ref(false);
    const moreMenuOpen = ref(false);
    const artifactFullscreen = ref(false);
    const runningBusy = ref(false);
    const savingWf = ref(false);

    const localWf = ref<DagWorkflow | null>(null);

    watch(
      () => store.activeWorkflow.value,
      (wf) => {
        if (!wf) {
          localWf.value = null;
          return;
        }
        localWf.value = JSON.parse(JSON.stringify(wf)) as DagWorkflow;
      },
      { immediate: true, deep: true },
    );

    watch(
      () => store.pendingRequirementDraft.value,
      (draft) => {
        if (draft) {
          requirement.value = draft;
          selectedId.value = START_NODE_ID;
          store.pendingRequirementDraft.value = '';
        }
      },
      { immediate: true },
    );

    watch(
      () => store.focusNodeIdRequest.value,
      (nodeId) => {
        if (nodeId) {
          selectedId.value = nodeId;
          store.focusNodeIdRequest.value = '';
        }
      },
      { immediate: true },
    );

    const spMap = computed(() => new Map(store.specialists.value.map((s) => [s.id, s])));

    const latestRunForWorkflow = computed(() => {
      const wfId = localWf.value?.id;
      if (!wfId) return null;
      return store.runs.value.find((r) => r.workflowId === wfId) || null;
    });

    // Compute root expert nodes (in-degree 0 among sequence edges) to visually connect from __START__
    const rootNodeIds = computed(() => {
      const wf = localWf.value;
      if (!wf) return [];
      const incoming = new Set(
        wf.edges.filter((e) => e.kind !== 'loop_on_fail').map((e) => e.target),
      );
      const roots = wf.nodes.filter((n) => n.enabled && !incoming.has(n.id)).map((n) => n.id);
      return roots.length > 0 ? roots : wf.nodes.slice(0, 1).map((n) => n.id);
    });

    const flowNodes = computed<Node[]>(() => {
      const wf = localWf.value;
      if (!wf) return [];
      const run = latestRunForWorkflow.value;

      const minX = wf.nodes.length > 0 ? Math.min(...wf.nodes.map((n) => n.position.x)) : 320;
      const avgY =
        wf.nodes.length > 0
          ? Math.round(wf.nodes.reduce((sum, n) => sum + n.position.y, 0) / wf.nodes.length)
          : 140;

      const startNode: Node = {
        id: START_NODE_ID,
        type: 'start',
        position: { x: Math.min(20, minX - 280), y: avgY },
        draggable: false,
        data: {
          selected: selectedId.value === START_NODE_ID,
          requirement: requirement.value,
          targetRepo: targetRepo.value,
          runStatus: run?.status,
        },
      };

      const expertNodes: Node[] = wf.nodes.map((n) => ({
        id: n.id,
        type: 'expert',
        position: { x: n.position.x, y: n.position.y },
        data: {
          config: n,
          specialist: spMap.value.get(n.specialistId),
          runNode: run?.nodes[n.id],
          selected: selectedId.value === n.id,
        },
      }));

      return [startNode, ...expertNodes];
    });

    const flowEdges = computed<Edge[]>(() => {
      const wf = localWf.value;
      if (!wf) return [];
      const startEdges: Edge[] = rootNodeIds.value.map((rid) => ({
        id: `e-start-${rid}`,
        source: START_NODE_ID,
        target: rid,
        animated: latestRunForWorkflow.value?.status === 'running',
        markerEnd: MarkerType.ArrowClosed,
        style: { stroke: '#2563eb', strokeDasharray: '4 4', strokeWidth: 1.6 },
      }));

      const userEdges: Edge[] = wf.edges.map((e) => ({
        id: e.id,
        source: e.source,
        target: e.target,
        label: e.kind === 'loop_on_fail' ? e.label || '↩ 打回返工' : e.label,
        animated: e.kind === 'loop_on_fail',
        markerEnd: MarkerType.ArrowClosed,
        style:
          e.kind === 'loop_on_fail'
            ? { stroke: '#d97706', strokeDasharray: '6 4', strokeWidth: 1.8 }
            : { stroke: '#94a3b8', strokeWidth: 1.75 },
      }));

      return [...startEdges, ...userEdges];
    });

    const selectedExpertNode = computed<DagNodeConfig | null>(() => {
      if (!localWf.value || selectedId.value === START_NODE_ID) return null;
      return localWf.value.nodes.find((n) => n.id === selectedId.value) || null;
    });

    async function persistWorkflow(showNotice = true) {
      if (!localWf.value) return;
      savingWf.value = true;
      try {
        const saved = await workflowsApi.save(localWf.value.id, localWf.value);
        store.workflows.value = store.workflows.value.map((w) => (w.id === saved.id ? saved : w));
        if (showNotice) store.showToast(`已保存流程「${saved.name}」`);
      } catch (err) {
        store.showToast(`保存失败：${(err as Error).message}`);
      } finally {
        savingWf.value = false;
      }
    }

    function autoLayout() {
      if (!localWf.value) return;
      const g = new dagre.graphlib.Graph();
      g.setDefaultEdgeLabel(() => ({}));
      g.setGraph({ rankdir: 'LR', nodesep: 52, ranksep: 96 });
      for (const n of localWf.value.nodes) {
        g.setNode(n.id, { width: 240, height: 112 });
      }
      for (const e of localWf.value.edges) {
        if (e.kind !== 'loop_on_fail') g.setEdge(e.source, e.target);
      }
      dagre.layout(g);
      localWf.value = {
        ...localWf.value,
        nodes: localWf.value.nodes.map((n) => {
          const pos = g.node(n.id);
          return pos
            ? { ...n, position: { x: Math.round(pos.x) + 260, y: Math.round(pos.y) + 40 } }
            : n;
        }),
      };
      void persistWorkflow(true);
    }

    function addRoleNode(specialistId: string) {
      if (!localWf.value) return;
      const sp = spMap.value.get(specialistId);
      if (!sp) return;
      const maxX = localWf.value.nodes.reduce((m, n) => Math.max(m, n.position.x), 80);
      const id = `node-${sp.id}-${Date.now().toString(36).slice(-3)}`;
      localWf.value.nodes.push({
        id,
        specialistId: sp.id,
        label: sp.personaName || sp.name,
        moduleKey: `${localWf.value.id}:${id}`,
        inheritModuleContext: true,
        maxRejectLoops: 2,
        position: { x: maxX + 270, y: 120 + (localWf.value.nodes.length % 3) * 110 },
        enabled: true,
        requireApproval: false,
      });
      selectedId.value = id;
      addPopoverOpen.value = false;
      void persistWorkflow(false);
    }

    function onConnect(conn: Connection) {
      if (!localWf.value || !conn.source || !conn.target) return;
      if (conn.source === START_NODE_ID || conn.target === START_NODE_ID) return;
      if (conn.source === conn.target) return;
      const dup = localWf.value.edges.some((e) => e.source === conn.source && e.target === conn.target);
      if (dup) return;
      localWf.value.edges.push({
        id: `e-${conn.source}-${conn.target}-${Date.now().toString(36).slice(-3)}`,
        source: conn.source,
        target: conn.target,
        kind: 'sequence',
      });
      void persistWorkflow(false);
    }

    function onEdgeClick(evt: { edge: Edge }) {
      if (!localWf.value || evt.edge.id.startsWith('e-start-')) return;
      const edge = localWf.value.edges.find((e) => e.id === evt.edge.id);
      if (!edge) return;
      edge.kind = edge.kind === 'loop_on_fail' ? 'sequence' : 'loop_on_fail';
      edge.label = edge.kind === 'loop_on_fail' ? '↩ 打回返工' : undefined;
      void persistWorkflow(false);
      store.showToast(
        edge.kind === 'loop_on_fail'
          ? '已将该连线切换为「橙色虚线 · 专家打回返工线」'
          : '已切换回「实线 · 正常顺序流转」',
      );
    }

    function onNodeDragStop(evt: { node: Node }) {
      if (!localWf.value || evt.node.id === START_NODE_ID) return;
      const target = localWf.value.nodes.find((n) => n.id === evt.node.id);
      if (target) {
        target.position = { x: Math.round(evt.node.position.x), y: Math.round(evt.node.position.y) };
        void persistWorkflow(false);
      }
    }

    function removeNode(nodeId: string) {
      if (!localWf.value) return;
      localWf.value.nodes = localWf.value.nodes.filter((n) => n.id !== nodeId);
      localWf.value.edges = localWf.value.edges.filter((e) => e.source !== nodeId && e.target !== nodeId);
      selectedId.value = START_NODE_ID;
      void persistWorkflow(true);
    }

    async function launchRun(
      executionMode: 'live' | 'dry_run',
      mode: 'full' | 'single_node' | 'from_node' = 'full',
      entryNodeId?: string,
    ) {
      if (!localWf.value) return;
      if (executionMode === 'live' && requirement.value.trim().length < 2) {
        selectedId.value = START_NODE_ID;
        store.showToast('请先在右侧「任务需求发起台」填写本次任务需求');
        return;
      }
      runningBusy.value = true;
      moreMenuOpen.value = false;
      try {
        await persistWorkflow(false);
        const run = await workflowsApi.startRun({
          workflowId: localWf.value.id,
          requirement: requirement.value.trim() || '执行流程连线拓扑校验',
          targetRepo: targetRepo.value.trim(),
          mode,
          entryNodeId,
          executionMode,
          seedFromRunId: mode === 'from_node' ? latestRunForWorkflow.value?.id : undefined,
        });
        // Auto-focus first executing node so user watches live artifact output right away
        const firstFocus = entryNodeId || rootNodeIds.value[0];
        if (firstFocus) selectedId.value = firstFocus;
        store.showToast(
          executionMode === 'live'
            ? `🚀 流程「${localWf.value.name}」已启动（单节点默认超时 300s），右侧可实时审阅产物`
            : `🧪 已执行拓扑模拟校验（不写入正式永久产物库）`,
        );
        return run;
      } catch (err) {
        store.showToast(`启动失败：${(err as Error).message}`);
      } finally {
        runningBusy.value = false;
      }
    }

    async function abortCurrentRun() {
      const run = latestRunForWorkflow.value;
      if (!run) return;
      await workflowsApi.abortRun(run.id);
      store.showToast('已发送终止信号');
    }

    return () => {
      // Homepage default = Workflow List Overview!
      if (!store.workflowDetailOpen.value || !localWf.value) {
        return <WorkflowListView />;
      }

      const wf = localWf.value;
      const run = latestRunForWorkflow.value;
      const isRunActive =
        run && (run.status === 'running' || run.status === 'waiting_approval' || run.status === 'waiting_input');

      return (
        <div class="dag-layout">
          {/* Permanent Top Checkpoint Strip */}
          <CheckpointStrip
            workflow={wf}
            latestRun={run}
            specialists={store.specialists.value}
            onFocus-node={(id) => (selectedId.value = id)}
          />

          {/* Ultra-Slim Detail Toolbar (No left sidebar, no cramped requirement input!) */}
          <div class="dag-toolbar">
            <div class="dag-toolbar-group" style="min-width:0;flex:1;">
              <button class="btn btn-sm" onClick={() => store.backToWorkflowList()}>
                ← 返回流程列表
              </button>
              <div style="min-width:0;display:flex;align-items:baseline;gap:8px;overflow:hidden;">
                <strong style="font-size:13.5px;white-space:nowrap;">{wf.name}</strong>
                {wf.description && (
                  <span
                    style="font-size:11.5px;color:var(--text-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;"
                    title={wf.description}
                  >
                    {wf.description}
                  </span>
                )}
              </div>
            </div>

            <div class="dag-toolbar-group" style="position:relative;">
              <button
                class="btn btn-sm"
                onClick={() => (addPopoverOpen.value = !addPopoverOpen.value)}
              >
                + 添加专家
              </button>
              {addPopoverOpen.value && (
                <div class="add-expert-popover">
                  <div class="section-label" style="display:flex;justify-content:space-between;">
                    <span>选择专家加入画布</span>
                    <button
                      class="btn btn-sm"
                      style="padding:1px 6px;font-size:10.5px;"
                      onClick={() => (addPopoverOpen.value = false)}
                    >
                      关
                    </button>
                  </div>
                  <div class="add-expert-list">
                    {store.specialists.value
                      .filter((s) => !s.isMetaInterviewer)
                      .map((sp) => (
                        <button
                          key={sp.id}
                          type="button"
                          class="add-expert-row"
                          onClick={() => addRoleNode(sp.id)}
                        >
                          <span class="persona-avatar xs" style={{ background: sp.color }}>
                            {(sp.personaName || sp.name).slice(0, 1)}
                          </span>
                          <span style="flex:1;text-align:left;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                            {sp.personaName || sp.name}
                          </span>
                          <span class="engine-tag">
                            {sp.engineConfigured === false ? '待配引擎' : sp.engine}
                          </span>
                        </button>
                      ))}
                  </div>
                </div>
              )}

              <button class="btn btn-sm" onClick={autoLayout}>
                自动排布
              </button>
              <button class="btn btn-sm" onClick={() => persistWorkflow(true)} disabled={savingWf.value}>
                {savingWf.value ? '保存中…' : '保存'}
              </button>

              {isRunActive ? (
                <button class="btn btn-sm btn-danger" onClick={abortCurrentRun}>
                  ⏹ 终止运行
                </button>
              ) : (
                <button
                  class="btn btn-sm btn-primary"
                  disabled={runningBusy.value}
                  onClick={() => {
                    if (requirement.value.trim().length < 2) {
                      selectedId.value = START_NODE_ID;
                      store.showToast('请在右侧「任务需求发起台」输入需求后启动');
                    } else {
                      void launchRun('live');
                    }
                  }}
                >
                  ▶ 启动执行
                </button>
              )}

              {/* Overflow menu housing optional topology dry-run validation & delete */}
              <button class="btn btn-sm" onClick={() => (moreMenuOpen.value = !moreMenuOpen.value)}>
                ⋯
              </button>
              {moreMenuOpen.value && (
                <div class="more-popover">
                  <button
                    class="more-item"
                    onClick={() => launchRun('dry_run')}
                  >
                    🧪 模拟校验流程连线（不写入正式产物库）
                  </button>
                  <button
                    class="more-item"
                    onClick={() => {
                      moreMenuOpen.value = false;
                      selectedId.value = START_NODE_ID;
                    }}
                  >
                    📌 切回需求输入起点
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Clean 2-Column Split: Left Canvas (~55%) | Right Wide Context Workspace (~45%) */}
          <div class="dag-main-dual">
            {!artifactFullscreen.value && (
              <div class="canvas-wrap">
                <VueFlow
                  nodes={flowNodes.value}
                  edges={flowEdges.value}
                  fit-view-on-init
                  onConnect={onConnect}
                  onEdgeClick={onEdgeClick}
                  onNodeDragStop={onNodeDragStop}
                  onNodeClick={({ node }) => (selectedId.value = node.id)}
                >
                  {{
                    'node-start': ({ data }: { data: any }) => (
                      <div class={`start-input-node ${data.selected ? 'selected' : ''}`}>
                        <div class="start-node-head">
                          <span>📌 需求输入（起点）</span>
                          <button
                            class="btn btn-sm btn-primary"
                            style="padding:2px 8px;font-size:11px;"
                            onClick={(e) => {
                              e.stopPropagation();
                              if (requirement.value.trim().length >= 2) void launchRun('live');
                              else selectedId.value = START_NODE_ID;
                            }}
                          >
                            ▶ 启动
                          </button>
                        </div>
                        <div class="start-node-preview">
                          {data.requirement?.trim()
                            ? data.requirement.trim().slice(0, 76)
                            : '点击此处在右侧输入本次任务需求（支持短句或长篇 PRD）…'}
                        </div>
                        <div class="start-node-repo">{data.targetRepo || '未指定目录'}</div>
                        <Handle type="source" position={Position.Right} />
                      </div>
                    ),
                    'node-expert': ({ data }: { data: any }) => {
                      const cfg = data.config as DagNodeConfig;
                      const sp = data.specialist;
                      const rn = data.runNode as NodeRunRecord | undefined;
                      const statusCls = rn?.status ? `status-${rn.status}` : '';
                      return (
                        <div
                          class={`expert-node ${data.selected ? 'selected' : ''} ${cfg.enabled ? '' : 'disabled'} ${statusCls}`}
                        >
                          <Handle type="target" position={Position.Left} />
                          <div class="expert-node-stripe" style={{ background: sp?.color || '#334155' }} />
                          <div class="expert-node-body">
                            <div class="expert-node-head">
                              <span class="expert-node-title">{cfg.label}</span>
                              {cfg.requireApproval && <span class="pill pill-checkpoint">⚑ 把关</span>}
                            </div>
                            <div class="expert-node-meta">
                              <span class="expert-node-role">
                                {sp ? `${sp.personaName || sp.name} · v${sp.version}` : cfg.specialistId}
                              </span>
                              <span class="engine-tag">{sp?.engine || 'antigravity'}</span>
                            </div>
                            <div class="expert-node-footer">
                              <span>
                                {rn?.status ? STATUS_LABEL[rn.status] || rn.status : '就绪'}
                                {rn?.humanEdited ? ' · ✎已调优' : ''}
                              </span>
                              <span>
                                {rn?.durationMs ? `${(rn.durationMs / 1000).toFixed(1)}s` : cfg.optional ? '可选' : '必经'}
                              </span>
                            </div>
                          </div>
                          <Handle type="source" position={Position.Right} />
                        </div>
                      );
                    },
                    default: () => (
                      <>
                        <Background pattern-color="#e4e4e7" gap={18} />
                        <Controls />
                      </>
                    ),
                  }}
                </VueFlow>
                <div class="canvas-edge-hint">
                  提示：拖拽圆点连线；点击任意连线可在「顺序实线」与「↩ 专家打回返工虚线」间切换
                </div>
              </div>
            )}

            {/* Right Wide Workspace: Requirement Composer (when Start selected) OR Wide Artifact Review */}
            {selectedExpertNode.value ? (
              <ArtifactReviewPanel
                workflow={wf}
                node={selectedExpertNode.value}
                specialist={spMap.value.get(selectedExpertNode.value.specialistId)}
                run={run}
                runNode={run?.nodes[selectedExpertNode.value.id] || null}
                fullscreen={artifactFullscreen.value}
                onSave-workflow={() => persistWorkflow(true)}
                onRemove-node={removeNode}
                onRerun-from-node={(nid) => launchRun('live', 'from_node', nid)}
                onToggle-fullscreen={() => (artifactFullscreen.value = !artifactFullscreen.value)}
              />
            ) : (
              <aside class="artifact-review-panel">
                <div class="arp-header">
                  <div>
                    <strong style="font-size:14.5px;">📌 任务需求发起台</strong>
                    <div style="font-size:11.5px;color:var(--text-muted);">
                      输入一句话短需求，或直接粘贴长篇 PRD / 报错栈 / 验收清单（Ctrl + Enter 立即启动）
                    </div>
                  </div>
                  <span class="pill pill-soft tabular">{requirement.value.length} 字</span>
                </div>

                <div class="arp-body" style="display:flex;flex-direction:column;gap:14px;">
                  <label class="field-mini" style="flex:1;display:flex;flex-direction:column;">
                    <span>本次要交付的任务需求 *</span>
                    <textarea
                      class="textarea composer-big-textarea"
                      value={requirement.value}
                      placeholder={
                        '直接描述你要解决的问题或目标结果…\n\n支持粘贴：\n- 背景与业务目标\n- 报错堆栈 / 接口契约\n- 明确的约束条件与验收标准'
                      }
                      onInput={(e) => (requirement.value = (e.target as HTMLTextAreaElement).value)}
                      onKeydown={(e) => {
                        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                          void launchRun('live');
                        }
                      }}
                    />
                  </label>

                  <div class="field-mini">
                    <span>目标代码仓库 / 工作区路径</span>
                    <DirectoryPicker
                      modelValue={targetRepo.value}
                      onUpdate:modelValue={(v) => (targetRepo.value = v)}
                    />
                  </div>

                  <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding-top:6px;">
                    <span style="font-size:12px;color:var(--text-muted);">
                      将按当前编排顺序驱动 {wf.nodes.filter((n) => n.enabled).length} 位专家协作并自动留档全部产物
                    </span>
                    <button
                      class="btn btn-primary"
                      style="padding:9px 20px;font-size:13.5px;"
                      disabled={runningBusy.value || Boolean(isRunActive)}
                      onClick={() => launchRun('live')}
                    >
                      {runningBusy.value ? '启动中…' : '▶ 启动执行当前流程'}
                    </button>
                  </div>
                </div>
              </aside>
            )}
          </div>
        </div>
      );
    };
  },
});
