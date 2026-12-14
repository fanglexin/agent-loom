import { tx } from '../i18n';
import { Button, Modal, Popconfirm, Segmented, Select } from 'ant-design-vue';
import { Background } from '@vue-flow/background';
import { Controls } from '@vue-flow/controls';
import {
  BaseEdge,
  ConnectionLineType,
  EdgeLabelRenderer,
  getBezierPath,
  Handle,
  MarkerType,
  Position,
  VueFlow,
  type Connection,
  type Edge,
  type EdgeUpdateEvent,
  type Node,
} from '@vue-flow/core';
import dagre from 'dagre';
import { computed, defineComponent, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { DagNodeConfig, DagWorkflow, NodeRunRecord, WorkflowRunRecord } from '../../shared/types';
import { workflowsApi } from '../api/workflowsApi';
import { DirectoryPicker } from '../components/common/DirectoryPicker';
import { ArtifactReviewPanel } from '../components/workflow/ArtifactReviewPanel';
import { CheckpointStrip } from '../components/workflow/CheckpointStrip';
import { WorkflowListView } from '../components/workflow/WorkflowListView';
import { WorkflowRunHistoryPanel } from '../components/workflow/WorkflowRunHistoryPanel';
import { useGuildStore } from '../composables/useGuildStore';
import { confirmAction } from '../utils/confirm';

const START_NODE_ID = '__START__';

const statusLabels = computed<Record<string, string>>(() => ({
  pending: tx('待执行', 'Pending'),
  running: tx('执行中', 'Running'),
  awaiting_input: tx('🙋 待补资源', '🙋 Needs resources'),
  awaiting_approval: tx('⚑ 待审校', '⚑ Awaiting approval'),
  rejected_by_peer: tx('↩ 返工中', '↩ Revising'),
  passed: tx('已通过', 'Passed'),
  failed: tx('失败', 'Failed'),
  degraded: tx('降级', 'Degraded'),
  skipped: tx('跳过', 'Skipped'),
  aborted: tx('已中止', 'Aborted'),
}));

export const WorkflowHubView = defineComponent({
  name: 'WorkflowHubView',
  setup() {
    const store = useGuildStore();
    const requirement = ref('');
    const targetRepo = ref('');
    const selectedId = ref<string>(START_NODE_ID);
    const selectedEdgeId = ref<string | null>(null);
    const connectingFrom = ref<{ nodeId: string; handleType: 'source' | 'target' } | null>(null);
    const addPopoverOpen = ref(false);
    const viewMode = ref<'edit' | 'run'>('edit');
    const wireMenuKind = ref<null | 'serial' | 'parallel' | 'review' | 'start_next'>(null);
    const inspectedRunId = ref<string | null>(null);
    const workflowRuns = ref<WorkflowRunRecord[]>([]);
    const workflowRunsLoading = ref(false);
    const parallelModalOpen = ref(false);
    const parallelWorkerIds = ref<string[]>([]);
    const parallelEvalId = ref('');
    const moreMenuOpen = ref(false);
    const artifactFullscreen = ref(false);
    const runningBusy = ref(false);
    const savingWf = ref(false);
    const nowTick = ref(Date.now());
    let tickTimer: ReturnType<typeof setInterval> | null = null;

    function handleKeydown(e: KeyboardEvent) {
      if (e.key === 'Escape' && connectingFrom.value) {
        connectingFrom.value = null;
        return;
      }
      if (viewMode.value !== 'edit' || !selectedEdgeId.value) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        void requestRemoveEdge(selectedEdgeId.value);
      }
    }

    onMounted(() => {
      tickTimer = setInterval(() => {
        nowTick.value = Date.now();
      }, 1000);
      window.addEventListener('keydown', handleKeydown);
    });
    onBeforeUnmount(() => {
      if (tickTimer) clearInterval(tickTimer);
      window.removeEventListener('keydown', handleKeydown);
    });

    const localWf = ref<DagWorkflow | null>(null);

    const isDirectRoleMode = computed(() => localWf.value?.entryMode === 'direct_role');

    watch(
      () => store.activeWorkflow.value,
      (wf) => {
        if (!wf) {
          localWf.value = null;
          return;
        }
        localWf.value = JSON.parse(JSON.stringify(wf)) as DagWorkflow;
        selectedEdgeId.value = null;
        if (wf.entryMode === 'direct_role' && selectedId.value === START_NODE_ID && wf.nodes.length > 0) {
          selectedId.value = wf.nodes[0].id;
        }
      },
      { immediate: true, deep: true },
    );

    watch(
      () => store.pendingRequirementDraft.value,
      (draft) => {
        if (draft) {
          requirement.value = draft;
          selectedId.value = START_NODE_ID;
          viewMode.value = 'run';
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

    watch(
      () => store.focusRunIdRequest.value,
      (runId) => {
        if (runId) {
          inspectedRunId.value = runId;
          viewMode.value = 'run';
          store.focusRunIdRequest.value = '';
        }
      },
      { immediate: true },
    );

    watch(
      () => store.workflowViewModeRequest.value,
      (reqMode) => {
        if (reqMode === 'edit' || reqMode === 'run') {
          viewMode.value = reqMode;
          store.workflowViewModeRequest.value = '';
        }
      },
      { immediate: true },
    );

    const spMap = computed(() => new Map(store.specialists.value.map((s) => [s.id, s])));

    async function loadWorkflowRuns(wfId?: string) {
      const id = wfId || localWf.value?.id;
      if (!id) {
        workflowRuns.value = [];
        return;
      }
      workflowRunsLoading.value = true;
      try {
        workflowRuns.value = await workflowsApi.listRuns({
          workflowId: id,
          includeDryRun: true,
          archived: 'all',
          limit: 120,
        });
      } catch {
        // Fallback to runs already in store
      } finally {
        workflowRunsLoading.value = false;
      }
    }

    watch(
      () => localWf.value?.id,
      (wfId, prevId) => {
        if (wfId !== prevId) {
          if (!store.focusRunIdRequest.value) inspectedRunId.value = null;
          wireMenuKind.value = null;
          selectedEdgeId.value = null;
          if (!store.workflowViewModeRequest.value && localWf.value) {
            const hasRuns = store.runs.value.some((r) => r.workflowId === wfId);
            viewMode.value = localWf.value.nodes.length > 0 && hasRuns ? 'run' : 'edit';
          }
          void loadWorkflowRuns(wfId);
        }
      },
      { immediate: true },
    );

    const mergedWorkflowRuns = computed<WorkflowRunRecord[]>(() => {
      const wfId = localWf.value?.id;
      if (!wfId) return [];
      const byId = new Map<string, WorkflowRunRecord>();
      for (const r of workflowRuns.value) {
        if (r.workflowId === wfId) byId.set(r.id, r);
      }
      // Prefer store.runs entries because they receive live SSE updates
      for (const r of store.runs.value) {
        if (r.workflowId === wfId) byId.set(r.id, r);
      }
      return [...byId.values()].sort((a, b) => (b.startedAt || '').localeCompare(a.startedAt || ''));
    });

    const activeWorkflowRuns = computed<WorkflowRunRecord[]>(() =>
      mergedWorkflowRuns.value.filter(
        (r) => r.status === 'running' || r.status === 'waiting_approval' || r.status === 'waiting_input',
      ),
    );

    const latestRunForWorkflow = computed(() => mergedWorkflowRuns.value[0] || null);

    const displayedRun = computed<WorkflowRunRecord | null>(() => {
      if (inspectedRunId.value) {
        const found = mergedWorkflowRuns.value.find((r) => r.id === inspectedRunId.value);
        if (found) return found;
      }
      return latestRunForWorkflow.value;
    });

    const isInspectingHistory = computed(() =>
      Boolean(
        inspectedRunId.value &&
          displayedRun.value &&
          displayedRun.value.id !== latestRunForWorkflow.value?.id,
      ),
    );

    const startLinkedTargets = computed<Set<string>>(() => {
      const wf = localWf.value;
      if (!wf) return new Set();
      return new Set(
        wf.edges
          .filter((e) => e.source === START_NODE_ID && e.kind !== 'loop_on_fail')
          .map((e) => e.target),
      );
    });

    // Compute entry/root expert nodes (prefer explicit __START__ edges; fallback to in-degree 0)
    const rootNodeIds = computed(() => {
      const wf = localWf.value;
      if (!wf) return [];
      const explicitStarts = wf.edges
        .filter((e) => e.kind !== 'loop_on_fail' && e.source === START_NODE_ID)
        .map((e) => e.target)
        .filter((tid) => wf.nodes.some((n) => n.id === tid && n.enabled));
      if (explicitStarts.length > 0) return explicitStarts;
      const incoming = new Set(
        wf.edges.filter((e) => e.kind !== 'loop_on_fail' && e.source !== START_NODE_ID).map((e) => e.target),
      );
      const roots = wf.nodes.filter((n) => n.enabled && !incoming.has(n.id)).map((n) => n.id);
      return roots.length > 0 ? roots : wf.nodes.slice(0, 1).map((n) => n.id);
    });

    const flowNodes = computed<Node[]>(() => {
      const wf = localWf.value;
      if (!wf) return [];
      const isRunView = viewMode.value === 'run';
      const run = isRunView ? displayedRun.value : null;

      const minX = wf.nodes.length > 0 ? Math.min(...wf.nodes.map((n) => n.position.x)) : 320;
      const avgY =
        wf.nodes.length > 0
          ? Math.round(wf.nodes.reduce((sum, n) => sum + n.position.y, 0) / wf.nodes.length)
          : 140;

      const activeConn = connectingFrom.value;
      const expertNodes: Node[] = wf.nodes.map((n) => {
        const isConnectTarget =
          !isRunView &&
          Boolean(activeConn) &&
          activeConn!.nodeId !== n.id &&
          activeConn!.handleType === 'source';
        const isConnectSource =
          !isRunView &&
          Boolean(activeConn) &&
          activeConn!.nodeId !== n.id &&
          activeConn!.handleType === 'target';
        return {
          id: n.id,
          type: 'expert',
          position: { x: n.position.x, y: n.position.y },
          draggable: !isRunView,
          data: {
            config: n,
            specialist: spMap.value.get(n.specialistId),
            runNode: run?.nodes[n.id],
            selected: selectedId.value === n.id,
            isConnectTarget,
            isConnectSource,
            isRunView,
          },
        };
      });

      if (isDirectRoleMode.value) {
        return expertNodes;
      }

      const startIsConnectSource =
        !isRunView &&
        Boolean(activeConn) &&
        activeConn!.nodeId !== START_NODE_ID &&
        activeConn!.handleType === 'target';

      const startNode: Node = {
        id: START_NODE_ID,
        type: 'start',
        position: { x: Math.min(20, minX - 280), y: avgY },
        draggable: false,
        data: {
          selected: selectedId.value === START_NODE_ID,
          requirement: isRunView && run ? run.requirement || '' : requirement.value,
          targetRepo: isRunView && run ? run.targetRepo || '' : targetRepo.value,
          runStatus: run?.status,
          linkedCount: startLinkedTargets.value.size,
          activeRunsCount: activeWorkflowRuns.value.length,
          isConnectSource: startIsConnectSource,
          isRunView,
        },
      };

      return [startNode, ...expertNodes];
    });

    const flowEdges = computed<Edge[]>(() => {
      const wf = localWf.value;
      if (!wf) return [];
      const isRunView = viewMode.value === 'run';
      const run = isRunView ? displayedRun.value : null;

      // Only render real explicit edges in wf.edges — newly added roles are NOT auto-linked!
      return wf.edges
        .filter((e) => !(isDirectRoleMode.value && e.source === START_NODE_ID))
        .map((e) => {
          const isSelected = selectedEdgeId.value === e.id;
          const isLoop = e.kind === 'loop_on_fail';
          const isStartEdge = e.source === START_NODE_ID;
          const srcStatus = isStartEdge ? undefined : run?.nodes[e.source]?.status;
          const tgtStatus = run?.nodes[e.target]?.status;

          // Animate edge flowing toward next role when source A is working (or start -> running target)
          const isFlowing = isLoop
            ? srcStatus === 'running' || tgtStatus === 'rejected_by_peer'
            : isStartEdge
              ? tgtStatus === 'running'
              : srcStatus === 'running';

          const displayLabel = isLoop
            ? e.condition?.trim()
              ? `↩ ${e.condition.trim().slice(0, 18)}`
              : e.label || tx('↩ 打回返工', '↩ Return for revision')
            : e.label || (isStartEdge ? tx('起点触发', 'Start trigger') : '');

          const strokeColor = isLoop
            ? isSelected
              ? '#b45309'
              : '#d97706'
            : isFlowing
              ? '#2563eb'
              : isStartEdge
                ? isSelected
                  ? '#1d4ed8'
                  : '#3b82f6'
                : isSelected
                  ? '#2563eb'
                  : '#94a3b8';

          return {
            id: e.id,
            type: 'guild',
            source: e.source,
            target: e.target,
            interactionWidth: 26,
            markerEnd: {
              type: MarkerType.ArrowClosed,
              color: strokeColor,
            },
            data: {
              kind: e.kind || 'sequence',
              isStartEdge,
              isLoop,
              isSelected,
              isFlowing,
              label: displayLabel,
              strokeColor,
            },
          };
        });
    });

    const selectedEdge = computed(() => {
      if (!localWf.value || !selectedEdgeId.value) return null;
      return localWf.value.edges.find((e) => e.id === selectedEdgeId.value) || null;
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
        if (showNotice) store.showToast(tx(`已保存流程「${saved.name}」`, `Saved workflow “${saved.name}”`));
      } catch (err) {
        store.showToast(tx(`保存失败：${(err as Error).message}`, `Save failed: ${(err as Error).message}`));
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
        if (e.kind !== 'loop_on_fail' && e.source !== START_NODE_ID) g.setEdge(e.source, e.target);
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
        workingDirMode: 'inherit_upstream',
        maxRejectLoops: 2,
        position: { x: maxX + 270, y: 120 + (localWf.value.nodes.length % 3) * 110 },
        enabled: true,
        requireApproval: false,
      });
      selectedId.value = id;
      addPopoverOpen.value = false;
      void persistWorkflow(false);
    }

    function openParallelWizard() {
      const candidates = store.specialists.value.filter((s) => !s.isMetaInterviewer);
      parallelWorkerIds.value = candidates.slice(0, Math.min(3, candidates.length)).map((s) => s.id);
      parallelEvalId.value = candidates[Math.min(3, candidates.length - 1)]?.id || candidates[0]?.id || '';
      parallelModalOpen.value = true;
    }

    function toggleParallelWorker(spId: string) {
      const set = new Set(parallelWorkerIds.value);
      if (set.has(spId)) set.delete(spId);
      else set.add(spId);
      parallelWorkerIds.value = [...set];
    }

    function insertParallelEvalGroup() {
      if (!localWf.value) return;
      if (parallelWorkerIds.value.length < 2 || !parallelEvalId.value) {
        store.showToast(tx('请至少选择 2 位并行执行角色和 1 位汇总评估角色', 'Select at least two parallel workers and one reviewer'));
        return;
      }
      const baseX = localWf.value.nodes.reduce((m, n) => Math.max(m, n.position.x), 40) + (localWf.value.nodes.length ? 280 : 60);
      const stamp = Date.now().toString(36).slice(-4);
      const workerNodeIds: string[] = [];

      parallelWorkerIds.value.forEach((spId, idx) => {
        const sp = spMap.value.get(spId);
        if (!sp) return;
        const nid = `node-${sp.id}-${stamp}-${idx + 1}`;
        workerNodeIds.push(nid);
        localWf.value!.nodes.push({
          id: nid,
          specialistId: sp.id,
          label: tx(`${sp.personaName || sp.name}（并行 ${idx + 1}）`, `${sp.personaName || sp.name} (Parallel ${idx + 1})`),
          moduleKey: `${localWf.value!.id}:${nid}`,
          inheritModuleContext: true,
          workingDirMode: 'inherit_upstream',
          maxRejectLoops: 2,
          position: { x: baseX, y: 60 + idx * 135 },
          enabled: true,
          requireApproval: false,
        });
      });

      const evalSp = spMap.value.get(parallelEvalId.value);
      if (evalSp && workerNodeIds.length > 0) {
        const evalNid = `node-${evalSp.id}-eval-${stamp}`;
        localWf.value.nodes.push({
          id: evalNid,
          specialistId: evalSp.id,
          label: tx(`${evalSp.personaName || evalSp.name}（汇总评估）`, `${evalSp.personaName || evalSp.name} (Reviewer)`),
          moduleKey: `${localWf.value.id}:${evalNid}`,
          inheritModuleContext: true,
          workingDirMode: 'inherit_upstream',
          joinStrategy: 'wait_all',
          joinEvaluationPrompt: true,
          maxRejectLoops: 2,
          position: { x: baseX + 340, y: 60 + ((workerNodeIds.length - 1) * 135) / 2 },
          enabled: true,
          requireApproval: true,
        });
        for (const wid of workerNodeIds) {
          localWf.value.edges.push({
            id: `e-${wid}-${evalNid}`,
            source: wid,
            target: evalNid,
            kind: 'sequence',
            label: tx('并行产物', 'Parallel output'),
          });
        }
        if (!isDirectRoleMode.value && !localWf.value.edges.some((e) => e.source === START_NODE_ID)) {
          for (const wid of workerNodeIds) {
            ensureEdge(START_NODE_ID, wid, 'sequence');
          }
        }
        selectedId.value = evalNid;
      }

      parallelModalOpen.value = false;
      autoLayout();
      store.showToast(tx(`⚡ 已生成 ${workerNodeIds.length} 路并行 + 1 路汇总评估拓扑`, `⚡ Added ${workerNodeIds.length} parallel workers and one reviewer`));
    }

    function toggleEntryMode() {
      if (!localWf.value) return;
      const next = localWf.value.entryMode === 'direct_role' ? 'requirement_composer' : 'direct_role';
      localWf.value.entryMode = next;
      if (next === 'direct_role' && selectedId.value === START_NODE_ID && localWf.value.nodes.length > 0) {
        selectedId.value = localWf.value.nodes[0].id;
      }
      void persistWorkflow(false);
      store.showToast(
        next === 'direct_role'
          ? tx('🎯 已切换为「直达角色」模式（隐藏任务需求发起台，可直接点启动）', '🎯 Direct mode enabled. Start from the first role.')
          : tx('📌 已切回「需求发起台」模式', '📌 Requirement input enabled'),
      );
    }

    function ensureEdge(
      source: string,
      target: string,
      kind: 'sequence' | 'loop_on_fail' = 'sequence',
      label?: string,
    ): string | null {
      if (!localWf.value || !source || !target || source === target || target === START_NODE_ID) return null;
      const existing = localWf.value.edges.find(
        (e) => e.source === source && e.target === target && (e.kind || 'sequence') === kind,
      );
      if (existing) return existing.id;
      const newEdgeId = `e-${kind === 'loop_on_fail' ? 'rej-' : ''}${source}-${target}-${Date.now().toString(36).slice(-3)}`;
      localWf.value.edges.push({
        id: newEdgeId,
        source,
        target,
        kind,
        label,
      });
      return newEdgeId;
    }

    function createNodeForSpecialist(specialistId: string, pos: { x: number; y: number }): DagNodeConfig | null {
      if (!localWf.value) return null;
      const sp = spMap.value.get(specialistId);
      if (!sp) return null;
      const id = `node-${sp.id}-${Date.now().toString(36).slice(-3)}`;
      const node: DagNodeConfig = {
        id,
        specialistId: sp.id,
        label: sp.personaName || sp.name,
        moduleKey: `${localWf.value.id}:${id}`,
        inheritModuleContext: true,
        workingDirMode: 'inherit_upstream',
        maxRejectLoops: 2,
        position: pos,
        enabled: true,
        requireApproval: false,
      };
      localWf.value.nodes.push(node);
      return node;
    }

    function quickWireSerial(target: { nodeId?: string; specialistId?: string }) {
      const src = selectedExpertNode.value;
      if (!localWf.value || !src) return;
      let targetNode = target.nodeId
        ? localWf.value.nodes.find((n) => n.id === target.nodeId) || null
        : null;
      if (!targetNode && target.specialistId) {
        targetNode = createNodeForSpecialist(target.specialistId, {
          x: src.position.x + 300,
          y: src.position.y,
        });
      }
      if (!targetNode || targetNode.id === src.id) return;
      ensureEdge(src.id, targetNode.id, 'sequence');
      wireMenuKind.value = null;
      selectedId.value = targetNode.id;
      void persistWorkflow(false);
      store.showToast(tx(`→ 已串联：${src.label} → ${targetNode.label}`, `→ Connected ${src.label} → ${targetNode.label}`));
    }

    function quickWireParallel(target: { nodeId?: string; specialistId?: string }) {
      const anchor = selectedExpertNode.value;
      if (!localWf.value || !anchor) return;
      let peerNode = target.nodeId
        ? localWf.value.nodes.find((n) => n.id === target.nodeId) || null
        : null;
      if (!peerNode && target.specialistId) {
        peerNode = createNodeForSpecialist(target.specialistId, {
          x: anchor.position.x,
          y: anchor.position.y + 150,
        });
      }
      if (!peerNode || peerNode.id === anchor.id) return;

      // Mirror anchor's upstream sequence sources so both run in parallel
      const upstreams = localWf.value.edges
        .filter((e) => e.kind !== 'loop_on_fail' && e.target === anchor.id)
        .map((e) => e.source);
      if (upstreams.length > 0) {
        for (const u of upstreams) ensureEdge(u, peerNode.id, 'sequence');
      } else if (!isDirectRoleMode.value) {
        // Connect both from __START__ so they fire in parallel from the start
        ensureEdge(START_NODE_ID, anchor.id, 'sequence');
        ensureEdge(START_NODE_ID, peerNode.id, 'sequence');
      }

      // If anchor already feeds into downstream node(s), fan peer into them too
      const downstreams = localWf.value.edges
        .filter((e) => e.kind !== 'loop_on_fail' && e.source === anchor.id)
        .map((e) => e.target);
      for (const d of downstreams) {
        if (d !== peerNode.id) ensureEdge(peerNode.id, d, 'sequence');
      }

      wireMenuKind.value = null;
      void persistWorkflow(false);
      store.showToast(tx(`⑂ 已并联：${anchor.label} ∥ ${peerNode.label}`, `⑂ Connected ${anchor.label} ∥ ${peerNode.label}`));
    }

    function quickWireReviewLoop(target: { nodeId?: string; specialistId?: string }) {
      const worker = selectedExpertNode.value;
      if (!localWf.value || !worker) return;
      let reviewer = target.nodeId
        ? localWf.value.nodes.find((n) => n.id === target.nodeId) || null
        : null;
      if (!reviewer && target.specialistId) {
        reviewer = createNodeForSpecialist(target.specialistId, {
          x: worker.position.x + 300,
          y: worker.position.y,
        });
      }
      if (!reviewer || reviewer.id === worker.id) return;
      ensureEdge(worker.id, reviewer.id, 'sequence', tx('提交评审', 'Submit for review'));
      const loopId = ensureEdge(reviewer.id, worker.id, 'loop_on_fail', tx('↩ 评审打回返工', '↩ Return for revision'));
      if (loopId) selectedEdgeId.value = loopId;
      wireMenuKind.value = null;
      void persistWorkflow(false);
      store.showToast(tx(`↩ 已建立评审闭环：${worker.label} ⇄ ${reviewer.label}`, `↩ Added a review loop: ${worker.label} ⇄ ${reviewer.label}`));
    }

    function toggleStartEdge(targetId: string) {
      if (!localWf.value) return;
      const targetNode = localWf.value.nodes.find((n) => n.id === targetId);
      if (!targetNode) return;
      const existing = localWf.value.edges.find(
        (e) => e.source === START_NODE_ID && e.target === targetId && e.kind !== 'loop_on_fail',
      );
      if (existing) {
        removeEdge(existing.id);
      } else {
        ensureEdge(START_NODE_ID, targetId, 'sequence');
        void persistWorkflow(false);
        store.showToast(tx(`📌 已将需求输入连接到「${targetNode.label}」`, `📌 Connected the start node to “${targetNode.label}”`));
      }
    }

    function quickWireFromStart(target: { nodeId?: string; specialistId?: string }) {
      if (!localWf.value) return;
      if (target.nodeId) {
        toggleStartEdge(target.nodeId);
        return;
      }
      if (target.specialistId) {
        const minX = localWf.value.nodes.length > 0 ? Math.min(...localWf.value.nodes.map((n) => n.position.x)) : 320;
        const maxY = localWf.value.nodes.reduce((m, n) => Math.max(m, n.position.y), 20);
        const targetNode = createNodeForSpecialist(target.specialistId, {
          x: Math.max(300, minX),
          y: localWf.value.nodes.length === 0 ? 120 : maxY + 140,
        });
        if (!targetNode) return;
        ensureEdge(START_NODE_ID, targetNode.id, 'sequence');
        wireMenuKind.value = null;
        selectedId.value = targetNode.id;
        void persistWorkflow(false);
        store.showToast(tx(`📌 已新增并连接：需求输入 → ${targetNode.label}`, `📌 Added and connected start → ${targetNode.label}`));
      }
    }

    function toggleStartTriggerForSelected() {
      const node = selectedExpertNode.value;
      if (!localWf.value || !node) return;
      toggleStartEdge(node.id);
    }

    function getNodeDisplayName(nodeId: string): string {
      if (nodeId === START_NODE_ID) return tx('需求输入（起点）', 'Requirement input');
      return localWf.value?.nodes.find((n) => n.id === nodeId)?.label || nodeId;
    }

    function onConnectStart(params: { nodeId?: string; handleType?: string | null }) {
      if (viewMode.value !== 'edit' || !params.nodeId) return;
      connectingFrom.value = {
        nodeId: params.nodeId,
        handleType: params.handleType === 'target' ? 'target' : 'source',
      };
    }

    function onConnectEnd() {
      connectingFrom.value = null;
    }

    function onConnect(conn: Connection) {
      connectingFrom.value = null;
      if (viewMode.value !== 'edit') return;
      if (!localWf.value || !conn.source || !conn.target) return;
      if (conn.target === START_NODE_ID) {
        store.showToast(tx('不能连回「需求输入起点」', 'The start node cannot receive a connection'));
        return;
      }
      if (conn.source === conn.target) {
        store.showToast(tx('不能将节点连接到自身', 'A node cannot connect to itself'));
        return;
      }
      const dup = localWf.value.edges.some(
        (e) => e.source === conn.source && e.target === conn.target && e.kind !== 'loop_on_fail',
      );
      if (dup) {
        store.showToast(tx('这两个节点之间已存在相同连线', 'This connection already exists'));
        return;
      }
      const newEdgeId = `e-${conn.source}-${conn.target}-${Date.now().toString(36).slice(-3)}`;
      localWf.value.edges.push({
        id: newEdgeId,
        source: conn.source,
        target: conn.target,
        kind: 'sequence',
      });
      selectedEdgeId.value = newEdgeId;
      void persistWorkflow(false);
      store.showToast(tx(`已连接「${getNodeDisplayName(conn.source)}」→「${getNodeDisplayName(conn.target)}」`, `Connected “${getNodeDisplayName(conn.source)}” → “${getNodeDisplayName(conn.target)}”`));
    }

    function onEdgeUpdate({ edge, connection }: EdgeUpdateEvent) {
      connectingFrom.value = null;
      if (viewMode.value !== 'edit' || !localWf.value) return;
      if (!connection.source || !connection.target) return;
      if (connection.target === START_NODE_ID) {
        store.showToast(tx('不能将连线改接到「需求输入起点」', 'An edge cannot be moved to the start node'));
        return;
      }
      if (connection.source === connection.target) {
        store.showToast(tx('不能将节点连接到自身', 'A node cannot connect to itself'));
        return;
      }
      const targetEdge = localWf.value.edges.find((e) => e.id === edge.id);
      if (!targetEdge) return;
      if (targetEdge.source === connection.source && targetEdge.target === connection.target) return;
      const dup = localWf.value.edges.some(
        (e) =>
          e.id !== edge.id &&
          e.source === connection.source &&
          e.target === connection.target &&
          (e.kind || 'sequence') === (targetEdge.kind || 'sequence'),
      );
      if (dup) {
        store.showToast(tx('目标节点之间已存在相同连线', 'These nodes already have the same connection'));
        return;
      }
      targetEdge.source = connection.source;
      targetEdge.target = connection.target;
      selectedEdgeId.value = targetEdge.id;
      void persistWorkflow(false);
      store.showToast(
        tx(`已改接连线：「${getNodeDisplayName(connection.source)}」→「${getNodeDisplayName(connection.target)}」`, `Moved connection: “${getNodeDisplayName(connection.source)}” → “${getNodeDisplayName(connection.target)}”`),
      );
    }

    function onEdgeClick(evt: { edge: Edge }) {
      if (viewMode.value !== 'edit' || !localWf.value) return;
      selectedEdgeId.value = evt.edge.id;
    }

    function toggleEdgeKindById(edgeId: string) {
      if (!localWf.value) return;
      const edge = localWf.value.edges.find((e) => e.id === edgeId);
      if (!edge || edge.source === START_NODE_ID) return;
      edge.kind = edge.kind === 'loop_on_fail' ? 'sequence' : 'loop_on_fail';
      edge.label = edge.kind === 'loop_on_fail' ? tx('↩ 打回返工', '↩ Return for revision') : undefined;
      void persistWorkflow(false);
      store.showToast(
        edge.kind === 'loop_on_fail'
          ? tx('已切换为「橙色虚线 · 评审打回返工线」', 'Changed to a dashed review return')
          : tx('已切换为「实线 · 正常顺序流转」', 'Changed to a solid forward connection'),
      );
    }

    function toggleSelectedEdgeKind() {
      if (!selectedEdge.value) return;
      toggleEdgeKindById(selectedEdge.value.id);
    }

    function requestRemoveEdge(edgeId: string) {
      removeEdge(edgeId);
    }

    function removeEdge(edgeId: string) {
      if (!localWf.value) return;
      const edge = localWf.value.edges.find((e) => e.id === edgeId);
      if (!edge) return;
      const srcName = getNodeDisplayName(edge.source);
      const tgtName = getNodeDisplayName(edge.target);
      localWf.value.edges = localWf.value.edges.filter((e) => e.id !== edgeId);
      if (selectedEdgeId.value === edgeId) selectedEdgeId.value = null;
      void persistWorkflow(false);
      store.showToast(tx(`已断开「${srcName}」→「${tgtName}」`, `Disconnected “${srcName}” → “${tgtName}”`));
    }

    function onNodeDragStop(evt: { node: Node }) {
      if (viewMode.value !== 'edit' || !localWf.value || evt.node.id === START_NODE_ID) return;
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
      if (executionMode === 'live' && !isDirectRoleMode.value && requirement.value.trim().length < 2) {
        viewMode.value = 'run';
        selectedId.value = START_NODE_ID;
        store.showToast(tx('请先在右侧「任务需求发起台」填写本次任务需求', 'Enter a requirement in the right-hand panel first'));
        return;
      }

      // Lightweight write-conflict confirmation when launching concurrent runs on the same working directory
      const cleanRepo = targetRepo.value.trim();
      if (executionMode === 'live' && cleanRepo) {
        const sameDirRunning = activeWorkflowRuns.value.filter(
          (r) => r.status === 'running' && r.targetRepo.trim().toLowerCase() === cleanRepo.toLowerCase(),
        );
        const hasWriteNode = localWf.value.nodes.some(
          (n) => n.enabled && spMap.value.get(n.specialistId)?.sandbox === 'workspace-write',
        );
        if (sameDirRunning.length > 0 && hasWriteNode) {
          const confirmed = await confirmAction({
            title: tx('检测到同目录并发写操作', 'Concurrent writes to the same directory'),
            content: tx(`工作目录「${cleanRepo}」当前已有 ${sameDirRunning.length} 条运行正在执行，且该流程包含写文件权限节点，并发写入同一目录可能产生文件冲突。是否仍要继续并发启动？`, `There are ${sameDirRunning.length} active runs in “${cleanRepo}”. This workflow can write files, so starting another run there may cause conflicts. Start anyway?`),
            okText: tx('仍要并发启动', 'Start anyway'),
            cancelText: tx('取消', 'Cancel'),
            danger: false,
          });
          if (!confirmed) return;
        }
      }

      runningBusy.value = true;
      moreMenuOpen.value = false;
      try {
        await persistWorkflow(false);
        const run = await workflowsApi.startRun({
          workflowId: localWf.value.id,
          requirement:
            requirement.value.trim() ||
            (isDirectRoleMode.value
              ? localWf.value.description?.trim() || tx('按当前角色职责与工作目录直接执行', 'Run directly with the current role instructions and working directory')
              : tx('执行流程连线拓扑校验', 'Simulate the workflow connections')),
          targetRepo: cleanRepo,
          mode,
          entryNodeId,
          executionMode,
          seedFromRunId: mode === 'from_node' ? displayedRun.value?.id : undefined,
        });
        // Switch straight into Run Workspace focused on the newly launched run
        viewMode.value = 'run';
        inspectedRunId.value = run.id;
        const firstFocus = entryNodeId || rootNodeIds.value[0];
        if (firstFocus) selectedId.value = firstFocus;
        void loadWorkflowRuns(localWf.value.id);
        store.showToast(
          executionMode === 'live'
            ? tx(`🚀 已启动新运行（${run.id}），左侧队列可同时切换管理多条并发运行`, `🚀 Started run ${run.id}. Switch between concurrent runs in the queue.`)
            : tx('🧪 已执行拓扑模拟校验（不写入正式永久产物库）', '🧪 Simulation complete. No production artifacts were saved.'),
        );
        return run;
      } catch (err) {
        store.showToast(tx(`启动失败：${(err as Error).message}`, `Could not start the run: ${(err as Error).message}`));
      } finally {
        runningBusy.value = false;
      }
    }

    async function abortRunById(runId?: string) {
      const targetId = runId || displayedRun.value?.id;
      if (!targetId) return;
      await workflowsApi.abortRun(targetId);
      store.showToast(tx(`已向运行 ${targetId} 发送终止信号`, `Sent a stop request to run ${targetId}`));
    }

    return () => {
      // Homepage default = Workflow List Overview!
      if (!store.workflowDetailOpen.value || !localWf.value) {
        return <WorkflowListView />;
      }

      const wf = localWf.value;
      const isRunView = viewMode.value === 'run';
      const run = displayedRun.value;
      const isDisplayedRunActive = Boolean(
        run &&
          (run.status === 'running' ||
            run.status === 'waiting_approval' ||
            run.status === 'waiting_input'),
      );
      const activeRunsCount = activeWorkflowRuns.value.length;

      return (
        <div class="dag-layout">
          {/* Top Checkpoint Strip (shown in Run Workspace mode) */}
          {isRunView && (
            <CheckpointStrip
              workflow={wf}
              latestRun={run}
              specialists={store.specialists.value}
              onFocus-node={(id) => (selectedId.value = id)}
            />
          )}

          {/* Dual-Mode Detail Toolbar: [🛠 流程编排] vs [🚀 运行工作台] */}
          <div class="dag-toolbar">
            <div class="dag-toolbar-group" style="min-width:0;flex:1;">
              <Button size="small" onClick={() => store.backToWorkflowList()}>
                {tx('← 返回流程列表', '← Workflows')}
              </Button>

              <Segmented
                size="small"
                value={viewMode.value}
                onUpdate:value={(v: unknown) => {
                  const next = v as 'edit' | 'run';
                  viewMode.value = next;
                  if (next === 'edit') {
                    artifactFullscreen.value = false;
                  } else {
                    wireMenuKind.value = null;
                    selectedEdgeId.value = null;
                    void loadWorkflowRuns(wf.id);
                  }
                }}
                options={[
                  { value: 'edit', label: tx('🛠 流程编排', '🛠 Edit workflow') },
                  {
                    value: 'run',
                    label:
                      activeRunsCount > 0
                        ? tx(`🚀 运行工作台 (${activeRunsCount} 进行中)`, `🚀 Runs (${activeRunsCount} active)`)
                        : mergedWorkflowRuns.value.length > 0
                          ? tx(`🚀 运行工作台 (${mergedWorkflowRuns.value.length})`, `🚀 Runs (${mergedWorkflowRuns.value.length})`)
                          : tx('🚀 运行工作台', '🚀 Runs'),
                  },
                ]}
              />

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
              {!isRunView ? (
                <>
                  <Button
                    size="small"
                    onClick={() => (addPopoverOpen.value = !addPopoverOpen.value)}
                  >
                    {tx('+ 添加专家', '+ Add expert')}
                  </Button>
                  {addPopoverOpen.value && (
                    <div class="add-expert-popover">
                      <div class="section-label" style="display:flex;justify-content:space-between;">
                        <span>{tx('选择专家加入画布', 'Choose an expert to add')}</span>
                        <Button
                          size="small"
                          style="padding:0 6px;font-size:11px;height:20px;"
                          onClick={() => (addPopoverOpen.value = false)}
                        >
                          {tx('关', 'Close')}
                        </Button>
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
                                {sp.engineConfigured === false ? tx('待配引擎', 'Engine required') : store.formatEngineLabel(sp.engine)}
                              </span>
                            </button>
                          ))}
                      </div>
                    </div>
                  )}

                  <Button size="small" onClick={openParallelWizard} title={tx('一键生成 A/B/C 并行执行 → D 汇总评估', 'Run A/B/C in parallel, then compare outputs with D')}>
                    {tx('⚡ 并行评估组', '⚡ Parallel review')}
                  </Button>
                  <Button
                    size="small"
                    type={isDirectRoleMode.value ? 'primary' : 'default'}
                    ghost={isDirectRoleMode.value}
                    title={tx('切换是否需要「任务需求发起台」，直达角色模式可直接由首角色启动', 'Switch between requirement input and starting directly at the first role')}
                    onClick={toggleEntryMode}
                  >
                    {isDirectRoleMode.value ? tx('🎯 直达角色', '🎯 Direct') : tx('📌 含发起台', '📌 With input')}
                  </Button>
                  <Button size="small" onClick={autoLayout}>
                    {tx('自动排布', 'Auto layout')}
                  </Button>
                  <Button size="small" loading={savingWf.value} onClick={() => persistWorkflow(true)}>
                    {tx('保存', 'Save')}
                  </Button>
                  <Button
                    size="small"
                    type="primary"
                    disabled={runningBusy.value}
                    onClick={() => {
                      viewMode.value = 'run';
                      selectedId.value = START_NODE_ID;
                      void loadWorkflowRuns(wf.id);
                    }}
                  >
                    {tx('▶ 去发起运行', '▶ Go to launch')}
                  </Button>
                </>
              ) : (
                <>
                  <Button
                    size="small"
                    type="primary"
                    disabled={runningBusy.value}
                    onClick={() => {
                      selectedId.value = START_NODE_ID;
                      artifactFullscreen.value = false;
                    }}
                  >
                    {tx('+ 发起新需求', '+ New run')}
                  </Button>
                  {isDisplayedRunActive && run && (
                    <Popconfirm
                      title={tx('确认终止当前正在查看的这条运行吗？', 'Stop the run you are viewing?')}
                      okText={tx('确认终止', 'Stop run')}
                      cancelText={tx('取消', 'Cancel')}
                      okType="danger"
                      onConfirm={() => abortRunById(run.id)}
                    >
                      <Button size="small" danger>
                        {tx('⏹ 终止当前运行', '⏹ Stop run')}
                      </Button>
                    </Popconfirm>
                  )}
                </>
              )}

              {/* Overflow menu housing optional topology dry-run validation */}
              <Button size="small" onClick={() => (moreMenuOpen.value = !moreMenuOpen.value)}>
                ⋯
              </Button>
              {moreMenuOpen.value && (
                <div class="more-popover">
                  <button
                    class="more-item"
                    onClick={() => launchRun('dry_run')}
                  >
                    {tx('🧪 模拟校验流程连线（不写入正式产物库）', '🧪 Simulate connections without saving artifacts')}
                  </button>
                  <button
                    class="more-item"
                    onClick={() => {
                      moreMenuOpen.value = false;
                      selectedId.value = START_NODE_ID;
                    }}
                  >
                    {tx('📌 切回需求输入起点', '📌 Select start node')}
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Historical Run Inspection Banner (only in Run mode when viewing a non-latest run) */}
          {isRunView && isInspectingHistory.value && run && (
            <div class="canvas-history-banner">
              <span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                {tx('📜 当前画布显示历史运行：', '📜 Viewing past run:')}{run.id} · {statusLabels.value[run.status] || run.status} ·{' '}
                {(run.requirement || '').slice(0, 60)}
                {(run.requirement || '').length > 60 ? '…' : ''}
              </span>
              <button
                type="button"
                class="btn btn-sm btn-primary"
                style="padding:2px 10px;font-size:11.5px;flex-shrink:0;"
                onClick={() => (inspectedRunId.value = null)}
              >
                {tx('切回最新运行', 'Back to latest run')}
              </button>
            </div>
          )}

          {/* Main Workspace: 2-Column Editor OR 3-Column Run Monitor (Left Queue + Middle Canvas + Right Panel) */}
          <div class={isRunView ? 'dag-run-workspace' : 'dag-main-dual'}>
            {/* Left Real-Time Run Queue Sidebar (Run Workspace Mode only) */}
            {isRunView && !artifactFullscreen.value && (
              <aside class="run-queue-sidebar">
                <WorkflowRunHistoryPanel
                  workflow={wf}
                  runs={mergedWorkflowRuns.value}
                  loading={workflowRunsLoading.value}
                  activeRunId={displayedRun.value?.id || null}
                  latestRunId={latestRunForWorkflow.value?.id || null}
                  sidebarMode
                  onNew-run={() => {
                    selectedId.value = START_NODE_ID;
                    artifactFullscreen.value = false;
                  }}
                  onSelect-run={(runId: string) => {
                    inspectedRunId.value = runId;
                  }}
                  onInspect-node={({ runId, nodeId }: { runId: string; nodeId: string }) => {
                    inspectedRunId.value = runId;
                    selectedId.value = nodeId;
                  }}
                  onReuse-requirement={(r: WorkflowRunRecord) => {
                    requirement.value = r.requirement || '';
                    if (r.targetRepo) targetRepo.value = r.targetRepo;
                    selectedId.value = START_NODE_ID;
                    store.showToast(tx('已将该次需求与工作区填入发起台，可直接再次启动', 'Copied the requirement and workspace into the launch panel'));
                  }}
                  onAbort-run={(runId: string) => abortRunById(runId)}
                  onRefresh={() => loadWorkflowRuns(wf.id)}
                />
              </aside>
            )}

            {!artifactFullscreen.value && (
              <div class="canvas-wrap">
                {/* Contextual Quick-Wire Bar ONLY in Editor mode */}
                {!isRunView && !selectedExpertNode.value && selectedId.value === START_NODE_ID && !isDirectRoleMode.value && (
                  <div class="canvas-quick-wire-bar">
                    <span class="quick-wire-node-tag">{tx('📌 需求输入（起点）', '📌 Requirement input')}</span>
                    <button
                      class={`btn btn-sm ${wireMenuKind.value === 'start_next' ? 'btn-primary' : ''}`}
                      title={tx('连接需求输入到下级角色（支持多路并行起点）', 'Connect the start node to one or more roles')}
                      onClick={() =>
                        (wireMenuKind.value = wireMenuKind.value === 'start_next' ? null : 'start_next')
                      }
                    >
                      {tx('→ 连接下级角色', '→ Connect roles')}{startLinkedTargets.value.size > 0 ? ` (${startLinkedTargets.value.size})` : ''}
                    </button>

                    {wireMenuKind.value === 'start_next' && (
                      <div class="quick-wire-popover">
                        <div class="section-label" style="display:flex;justify-content:space-between;align-items:center;">
                          <span>{tx('选择需求输入要触发的下级角色（可多选并行）', 'Choose the roles to start in parallel')}</span>
                          <button
                            class="btn btn-sm"
                            style="padding:1px 6px;font-size:10.5px;"
                            onClick={() => (wireMenuKind.value = null)}
                          >
                            {tx('关', 'Close')}
                          </button>
                        </div>
                        {wf.nodes.length > 0 && (
                          <div class="quick-wire-section">
                            <div class="quick-wire-sub">{tx('画布已有节点（点击切换连接/断开）', 'Canvas nodes (click to connect or disconnect)')}</div>
                            <div class="add-expert-list" style="max-height:150px;">
                              {wf.nodes.map((n) => {
                                const nsp = spMap.value.get(n.specialistId);
                                const linked = startLinkedTargets.value.has(n.id);
                                return (
                                  <button
                                    key={n.id}
                                    type="button"
                                    class="add-expert-row"
                                    onClick={() => quickWireFromStart({ nodeId: n.id })}
                                  >
                                    <span class="persona-avatar xs" style={{ background: nsp?.color || '#334155' }}>
                                      {(n.label || tx('专', 'E')).slice(0, 1)}
                                    </span>
                                    <span style="flex:1;text-align:left;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                                      {n.label}
                                    </span>
                                    <span class={`pill ${linked ? 'pill-accent' : 'pill-soft'}`} style="font-size:10px;">
                                      {linked ? tx('✓ 已连', '✓ Connected') : tx('+ 连线', '+ Connect')}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}
                        <div class="quick-wire-section">
                          <div class="quick-wire-sub">{tx('新增角色并立即连到需求输入', 'Add and connect a role to the start node')}</div>
                          <div class="add-expert-list" style="max-height:150px;">
                            {store.specialists.value
                              .filter((s) => !s.isMetaInterviewer)
                              .map((sp) => (
                                <button
                                  key={sp.id}
                                  type="button"
                                  class="add-expert-row"
                                  onClick={() => quickWireFromStart({ specialistId: sp.id })}
                                >
                                  <span class="persona-avatar xs" style={{ background: sp.color }}>
                                    {(sp.personaName || sp.name).slice(0, 1)}
                                  </span>
                                  <span style="flex:1;text-align:left;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                                    + {sp.personaName || sp.name}
                                  </span>
                                  <span class="engine-tag">{store.formatEngineLabel(sp.engine)}</span>
                                </button>
                              ))}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {!isRunView && selectedExpertNode.value && (
                  <div class="canvas-quick-wire-bar">
                    <span class="quick-wire-node-tag" title={selectedExpertNode.value.label}>
                      🎯 {selectedExpertNode.value.label}
                    </span>
                    <button
                      class={`btn btn-sm ${wireMenuKind.value === 'serial' ? 'btn-primary' : ''}`}
                      title={tx('串联下一个角色（A → B）', 'Connect the next role (A → B)')}
                      onClick={() =>
                        (wireMenuKind.value = wireMenuKind.value === 'serial' ? null : 'serial')
                      }
                    >
                      {tx('→ 串联下个', '→ Add next')}
                    </button>
                    <button
                      class={`btn btn-sm ${wireMenuKind.value === 'parallel' ? 'btn-primary' : ''}`}
                      title={tx('并联同级角色（共享上下游连线）', 'Add a parallel role with the same connections')}
                      onClick={() =>
                        (wireMenuKind.value = wireMenuKind.value === 'parallel' ? null : 'parallel')
                      }
                    >
                      {tx('⑂ 并联同级', '⑂ Add parallel')}
                    </button>
                    <button
                      class={`btn btn-sm ${wireMenuKind.value === 'review' ? 'btn-warning' : ''}`}
                      title={tx('一键建立「提交评审 + 失败打回返工」双向闭环', 'Connect a reviewer and create a return path')}
                      onClick={() =>
                        (wireMenuKind.value = wireMenuKind.value === 'review' ? null : 'review')
                      }
                    >
                      {tx('↩ 评审闭环', '↩ Add review loop')}
                    </button>
                    {!isDirectRoleMode.value && (
                      <button
                        class={`btn btn-sm ${
                          wf.edges.some(
                            (e) =>
                              e.source === START_NODE_ID &&
                              e.target === selectedExpertNode.value!.id &&
                              e.kind !== 'loop_on_fail',
                          )
                            ? 'btn-accent'
                            : ''
                        }`}
                        title={tx('切换是否由「需求输入起点」直接触发该角色', 'Toggle direct connection from the start node')}
                        onClick={toggleStartTriggerForSelected}
                      >
                        {wf.edges.some(
                          (e) =>
                            e.source === START_NODE_ID &&
                            e.target === selectedExpertNode.value!.id &&
                            e.kind !== 'loop_on_fail',
                        )
                          ? tx('📌 已连起点', '📌 Start connected')
                          : tx('📌 连到起点', '📌 Connect start')}
                      </button>
                    )}

                    {wireMenuKind.value && (
                      <div class="quick-wire-popover">
                        <div class="section-label" style="display:flex;justify-content:space-between;align-items:center;">
                          <span>
                            {wireMenuKind.value === 'serial'
                              ? tx('选择要串联到下游的角色（A → B）', 'Choose the downstream role (A → B)')
                              : wireMenuKind.value === 'parallel'
                                ? tx('选择要与当前角色并联的角色（A ∥ B）', 'Choose the parallel role (A ∥ B)')
                                : tx('选择评审把关角色（一键建 A → 评审 ⇢ A 闭环）', 'Choose the reviewer (A → reviewer ⇢ A)')}
                          </span>
                          <button
                            class="btn btn-sm"
                            style="padding:1px 6px;font-size:10.5px;"
                            onClick={() => (wireMenuKind.value = null)}
                          >
                            {tx('关', 'Close')}
                          </button>
                        </div>
                        {wf.nodes.filter((n) => n.id !== selectedExpertNode.value!.id).length > 0 && (
                          <div class="quick-wire-section">
                            <div class="quick-wire-sub">{tx('画布已有节点', 'Canvas nodes')}</div>
                            <div class="add-expert-list" style="max-height:140px;">
                              {wf.nodes
                                .filter((n) => n.id !== selectedExpertNode.value!.id)
                                .map((n) => {
                                  const nsp = spMap.value.get(n.specialistId);
                                  return (
                                    <button
                                      key={n.id}
                                      type="button"
                                      class="add-expert-row"
                                      onClick={() => {
                                        if (wireMenuKind.value === 'serial') quickWireSerial({ nodeId: n.id });
                                        else if (wireMenuKind.value === 'parallel') quickWireParallel({ nodeId: n.id });
                                        else quickWireReviewLoop({ nodeId: n.id });
                                      }}
                                    >
                                      <span class="persona-avatar xs" style={{ background: nsp?.color || '#334155' }}>
                                        {(n.label || tx('专', 'E')).slice(0, 1)}
                                      </span>
                                      <span style="flex:1;text-align:left;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                                        {n.label}
                                      </span>
                                      <span class="pill pill-soft" style="font-size:10px;">
                                        {tx('连线', 'Connect')}
                                      </span>
                                    </button>
                                  );
                                })}
                            </div>
                          </div>
                        )}
                        <div class="quick-wire-section">
                          <div class="quick-wire-sub">{tx('新增角色并立即连线', 'Add and connect a role')}</div>
                          <div class="add-expert-list" style="max-height:150px;">
                            {store.specialists.value
                              .filter((s) => !s.isMetaInterviewer)
                              .map((sp) => (
                                <button
                                  key={sp.id}
                                  type="button"
                                  class="add-expert-row"
                                  onClick={() => {
                                    if (wireMenuKind.value === 'serial') quickWireSerial({ specialistId: sp.id });
                                    else if (wireMenuKind.value === 'parallel') quickWireParallel({ specialistId: sp.id });
                                    else quickWireReviewLoop({ specialistId: sp.id });
                                  }}
                                >
                                  <span class="persona-avatar xs" style={{ background: sp.color }}>
                                    {(sp.personaName || sp.name).slice(0, 1)}
                                  </span>
                                  <span style="flex:1;text-align:left;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                                    + {sp.personaName || sp.name}
                                  </span>
                                  <span class="engine-tag">{store.formatEngineLabel(sp.engine)}</span>
                                </button>
                              ))}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                <VueFlow
                  nodes={flowNodes.value}
                  edges={flowEdges.value}
                  nodesDraggable={!isRunView}
                  nodesConnectable={!isRunView}
                  connectOnClick={!isRunView}
                  connectionRadius={44}
                  edgesUpdatable={!isRunView}
                  edgeUpdaterRadius={24}
                  connectionLineType={ConnectionLineType.Bezier}
                  connectionLineStyle={{ stroke: '#2563eb', strokeWidth: 2.4, strokeDasharray: '6 4' }}
                  fit-view-on-init
                  onConnect={onConnect}
                  onConnectStart={onConnectStart}
                  onConnectEnd={onConnectEnd}
                  onClickConnectStart={onConnectStart}
                  onClickConnectEnd={onConnectEnd}
                  onEdgeUpdate={onEdgeUpdate}
                  onEdgeClick={onEdgeClick}
                  onNodeDragStop={onNodeDragStop}
                  onNodeClick={({ node }) => {
                    selectedId.value = node.id;
                    selectedEdgeId.value = null;
                    wireMenuKind.value = null;
                  }}
                  onPaneClick={() => {
                    selectedEdgeId.value = null;
                    wireMenuKind.value = null;
                    connectingFrom.value = null;
                  }}
                >
                  {{
                    'edge-guild': (edgeProps: any) => {
                      const d = edgeProps.data || {};
                      const [path, labelX, labelY] = getBezierPath({
                        sourceX: edgeProps.sourceX,
                        sourceY: edgeProps.sourceY,
                        sourcePosition: edgeProps.sourcePosition,
                        targetX: edgeProps.targetX,
                        targetY: edgeProps.targetY,
                        targetPosition: edgeProps.targetPosition,
                      });
                      const isLoop = Boolean(d.isLoop);
                      const isStartEdge = Boolean(d.isStartEdge);
                      const isSelected = Boolean(d.isSelected);
                      const isFlowing = Boolean(d.isFlowing);
                      const strokeColor = d.strokeColor || '#94a3b8';

                      return (
                        <g class={`guild-edge-group ${isFlowing ? 'is-flowing' : ''} ${isSelected ? 'is-selected' : ''}`}>
                          <BaseEdge
                            id={edgeProps.id}
                            path={path}
                            markerEnd={edgeProps.markerEnd}
                            interactionWidth={26}
                            style={{
                              stroke: strokeColor,
                              strokeWidth: isSelected ? 3 : isFlowing ? 2.5 : 1.8,
                              strokeDasharray: isLoop
                                ? '6 4'
                                : isFlowing
                                  ? '7 5'
                                  : undefined,
                            }}
                          />
                          {isFlowing && (
                            <circle r="4.5" fill={isLoop ? '#d97706' : '#2563eb'} class="guild-edge-particle">
                              <animateMotion {...({ dur: '1.25s', repeatCount: 'indefinite', path } as any)} />
                            </circle>
                          )}
                          <EdgeLabelRenderer>
                            <div
                              class={`guild-edge-label-wrap nodrag nopan ${isSelected ? 'selected' : ''}`}
                              style={{
                                transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
                              }}
                              onClick={(e) => {
                                e.stopPropagation();
                                selectedEdgeId.value = edgeProps.id;
                              }}
                            >
                              {isSelected ? (
                                <div class="guild-edge-pill-actions">
                                  {!isStartEdge && (
                                    <button
                                      type="button"
                                      class={`guild-edge-mini-btn ${isLoop ? 'warn' : ''}`}
                                      title={tx('切换顺流 / 评审打回返工', 'Switch between a forward connection and a review return')}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        toggleEdgeKindById(edgeProps.id);
                                      }}
                                    >
                                      {isLoop ? tx('↩ 打回', '↩ Return') : tx('→ 顺流', '→ Forward')}
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    class="guild-edge-mini-btn danger"
                                    title={tx('删除此连线', 'Delete this connection')}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      void requestRemoveEdge(edgeProps.id);
                                    }}
                                  >
                                    {tx('✕ 删除', '✕ Delete')}
                                  </button>
                                </div>
                              ) : (
                                <div class={`guild-edge-chip ${isLoop ? 'loop' : ''} ${isFlowing ? 'flowing' : ''}`}>
                                  {d.label && <span class="guild-edge-chip-text">{d.label}</span>}
                                  {!isRunView && (
                                    <button
                                      type="button"
                                      class="guild-edge-quick-del"
                                      title={tx('点击删除连线', 'Click to delete the connection')}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        void requestRemoveEdge(edgeProps.id);
                                      }}
                                    >
                                      ×
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>
                          </EdgeLabelRenderer>
                        </g>
                      );
                    },
                    'node-start': ({ data }: { data: any }) => (
                      <div
                        class={`start-input-node ${data.selected ? 'selected' : ''} ${data.isConnectSource ? 'is-connect-source' : ''}`}
                      >
                        <div class="start-node-head">
                          <span>{tx('📌 需求输入（起点）', '📌 Requirement input')}</span>
                          {data.isRunView ? (
                            <span class="pill pill-accent tabular" style="font-size:10px;padding:1px 6px;">
                              {data.activeRunsCount > 0 ? tx(`进行中 ×${data.activeRunsCount}`, `Active ×${data.activeRunsCount}`) : tx('运行态', 'Run mode')}
                            </span>
                          ) : (
                            <button
                              class="btn btn-sm btn-primary"
                              style="padding:2px 8px;font-size:11px;"
                              onClick={(e) => {
                                e.stopPropagation();
                                viewMode.value = 'run';
                                selectedId.value = START_NODE_ID;
                              }}
                            >
                              {tx('▶ 去发起', '▶ Launch')}
                            </button>
                          )}
                        </div>
                        <div class="start-node-preview">
                          {data.requirement?.trim()
                            ? data.requirement.trim().slice(0, 76)
                            : data.isRunView
                              ? tx('点击此处在右侧发起新需求（支持并发多次触发）…', 'Select to start another run in the right-hand panel…')
                              : tx('点击此处配置需求起点与下级连线…', 'Select to configure the start node and its connections…')}
                        </div>
                        <div class="start-node-repo">{data.targetRepo || tx('未指定工作区', 'No workspace selected')}</div>
                        <div class="start-node-footer">
                          <span>
                            {data.linkedCount > 0
                              ? tx(`🔗 已连 ${data.linkedCount} 个下级角色`, `🔗 Connected roles: ${data.linkedCount}`)
                              : tx('未显式连下级（拖拽或点击右侧蓝点连线）', 'No outgoing connections. Drag or click the blue handle to connect.')}
                          </span>
                        </div>
                        {!data.isRunView && (
                          <Handle
                            type="source"
                            position={Position.Right}
                            class="guild-handle guild-handle-source"
                          />
                        )}
                      </div>
                    ),
                    'node-expert': ({ data }: { data: any }) => {
                      const cfg = data.config as DagNodeConfig;
                      const sp = data.specialist;
                      const rn = data.runNode as NodeRunRecord | undefined;
                      const isWorking = rn?.status === 'running';
                      const statusCls = rn?.status ? `status-${rn.status}` : '';
                      const streamBuf =
                        isWorking && run ? store.nodeStreamMap[`${run.id}:${cfg.id}`] : null;
                      const liveText = (streamBuf?.response || streamBuf?.thinking || '').trim();
                      const liveTail = liveText.length > 140 ? `…${liveText.slice(-140)}` : liveText;
                      const liveStage = streamBuf?.response
                        ? tx('✍ 实时输出', '✍ Live output')
                        : streamBuf?.thinking
                          ? tx('🧠 思考推演', '🧠 Reasoning')
                          : tx('⏳ 引擎启动中', '⏳ Starting engine');

                      return (
                        <div
                          class={`expert-node ${data.selected ? 'selected' : ''} ${cfg.enabled ? '' : 'disabled'} ${statusCls} ${data.isConnectTarget ? 'is-connect-target' : ''} ${data.isConnectSource ? 'is-connect-source' : ''}`}
                        >
                          <Handle
                            type="target"
                            position={Position.Left}
                            class={`guild-handle guild-handle-target ${data.isRunView ? 'is-hidden' : ''}`}
                          />
                          <div class="expert-node-stripe" style={{ background: sp?.color || '#334155' }} />
                          <div class="expert-node-body">
                            <div class="expert-node-head">
                              <span class="expert-node-title">{cfg.label}</span>
                              {isWorking ? (
                                <span class="node-working-badge">
                                  <span class="live-pulse-dot" />
                                  {tx('工作中', 'Working')}
                                </span>
                              ) : (
                                cfg.requireApproval && <span class="pill pill-checkpoint">{tx('⚑ 把关', '⚑ Approval')}</span>
                              )}
                            </div>
                            <div class="expert-node-meta">
                              <span class="expert-node-role">
                                {sp ? `${sp.personaName || sp.name} · v${sp.version}` : cfg.specialistId}
                              </span>
                              <span class="engine-tag">{store.formatEngineLabel(sp?.engine || 'primary')}</span>
                            </div>

                            {isWorking && (
                              <div class="expert-node-stream">
                                <div class="expert-node-stream-head">
                                  <span>{liveStage}</span>
                                  <span class="tabular">
                                    {rn?.startedAt
                                      ? `${Math.max(0, Math.floor((nowTick.value - Date.parse(rn.startedAt)) / 1000))}s`
                                      : '0s'}
                                  </span>
                                </div>
                                <div class="expert-node-stream-body">
                                  {liveTail || tx('正在连接本地引擎并读取上下文…', 'Connecting to the engine and loading context…')}
                                  <span class="stream-cursor">▍</span>
                                </div>
                              </div>
                            )}

                            <div class="expert-node-footer">
                              <span style="display:inline-flex;align-items:center;gap:5px;">
                                {isWorking && <span class="live-pulse-dot sm" />}
                                {rn?.status ? statusLabels.value[rn.status] || rn.status : tx('就绪', 'Ready')}
                                {rn?.humanEdited ? tx(' · ✎已调优', ' · ✎ Revised') : ''}
                              </span>
                              <span class="tabular">
                                {isWorking && rn?.startedAt
                                  ? `${Math.max(0, Math.floor((nowTick.value - Date.parse(rn.startedAt)) / 1000))}s`
                                  : rn?.durationMs
                                    ? `${(rn.durationMs / 1000).toFixed(1)}s`
                                    : cfg.optional
                                      ? tx('可选', 'Optional')
                                      : tx('必经', 'Required')}
                              </span>
                            </div>
                          </div>
                          <Handle
                            type="source"
                            position={Position.Right}
                            class={`guild-handle guild-handle-source ${data.isRunView ? 'is-hidden' : ''}`}
                          />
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
                {!isRunView && connectingFrom.value && (
                  <div class="canvas-connect-banner">
                    <span>
                      {tx(
                        `🔗 正在从「${getNodeDisplayName(connectingFrom.value.nodeId)}」连线：拖到高亮圆点自动吸附，或直接点击目标高亮圆点完成连接`,
                        `🔗 Connecting from “${getNodeDisplayName(connectingFrom.value.nodeId)}”. Drop on or click a highlighted handle to connect.`,
                      )}
                    </span>
                  </div>
                )}
                {!isRunView && selectedEdge.value ? (
                  <div class="canvas-edge-hint" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;background:var(--bg-surface);border:1px solid var(--border-strong);color:var(--text-primary);padding:7px 10px;border-radius:8px;box-shadow:var(--shadow-raised);">
                    <strong style="font-size:12px;">
                      🔗{' '}
                      {selectedEdge.value.source === START_NODE_ID
                        ? tx('📌 需求输入起点', '📌 Start node')
                        : wf.nodes.find((n) => n.id === selectedEdge.value!.source)?.label ||
                          selectedEdge.value.source}
                      {selectedEdge.value.kind === 'loop_on_fail' ? ' ⇢ ' : ' → '}
                      {wf.nodes.find((n) => n.id === selectedEdge.value!.target)?.label || selectedEdge.value.target}
                    </strong>
                    {selectedEdge.value.source !== START_NODE_ID && (
                      <button
                        class={`btn btn-sm ${selectedEdge.value.kind === 'loop_on_fail' ? 'btn-warning' : ''}`}
                        onClick={toggleSelectedEdgeKind}
                      >
                        {selectedEdge.value.kind === 'loop_on_fail' ? tx('↩ 打回返工线（点切顺流）', '↩ Review return (switch to forward)') : tx('→ 顺序流转线（点切打回）', '→ Forward (switch to review return)')}
                      </button>
                    )}
                    {selectedEdge.value.kind === 'loop_on_fail' && (
                      <input
                        class="input"
                        style="width:210px;padding:3px 7px;font-size:11.5px;"
                        value={selectedEdge.value.condition || ''}
                        placeholder={tx('打回触发条件（如：架构错误打回 A）', 'Return condition (e.g. architecture issues)')}
                        onInput={(e) => (selectedEdge.value!.condition = (e.target as HTMLInputElement).value)}
                        onBlur={() => persistWorkflow(false)}
                      />
                    )}
                    <Popconfirm
                      title={tx('确认删除这条连线吗？', 'Delete this connection?')}
                      okText={tx('确认删除', 'Delete')}
                      cancelText={tx('取消', 'Cancel')}
                      okType="danger"
                      onConfirm={() => removeEdge(selectedEdge.value!.id)}
                    >
                      <Button size="small" danger>
                        {tx('🗑 删除连线', '🗑 Delete connection')}
                      </Button>
                    </Popconfirm>
                    <Button size="small" onClick={() => (selectedEdgeId.value = null)}>
                      {tx('完成', 'Done')}
                    </Button>
                  </div>
                ) : (
                  <div class="canvas-edge-hint">
                    {isRunView
                      ? tx('运行工作台（画布锁定防误触）：点击左侧队列切换并发运行，点击节点审阅产物或把关；调整连线请切至「🛠 流程编排」', 'The canvas is locked in run mode. Select a run from the queue or a node to review output. Open Edit workflow to change connections.')
                      : tx('流程编排模式：新增角色默认不自动连线；点击起点或角色可用上方快捷栏一键连线，点击连线可删除或切打回', 'Use the shortcuts on the selected node to connect it or select a connection to edit or delete it.')}
                  </div>
                )}
              </div>
            )}

            {/* Right Wide Workspace: Requirement Composer (when Start selected) OR Wide Artifact Review */}
            {selectedExpertNode.value ? (
              <ArtifactReviewPanel
                workflow={wf}
                node={selectedExpertNode.value}
                specialist={spMap.value.get(selectedExpertNode.value.specialistId)}
                run={isRunView ? run : null}
                runNode={isRunView ? run?.nodes[selectedExpertNode.value.id] || null : null}
                fullscreen={artifactFullscreen.value}
                onSave-workflow={() => persistWorkflow(true)}
                onRemove-node={removeNode}
                onRerun-from-node={(nid) => launchRun('live', 'from_node', nid)}
                onToggle-fullscreen={() => (artifactFullscreen.value = !artifactFullscreen.value)}
              />
            ) : isDirectRoleMode.value ? (
              <aside class="artifact-review-panel">
                <div class="arp-header">
                  <div>
                    <strong style="font-size:14.5px;">{tx('🎯 直达角色模式（发起新运行）', '🎯 Start a direct run')}</strong>
                    <div style="font-size:11.5px;color:var(--text-muted);">
                      {tx('无需填写固定需求发起台，支持多次并发触发；各次运行在左侧运行队列独立隔离', 'Launch directly from the first role. Concurrent runs appear separately in the left queue.')}
                    </div>
                  </div>
                  {activeRunsCount > 0 && (
                    <span class="pill pill-candidate tabular">● {tx(`${activeRunsCount} 条进行中`, `${activeRunsCount} active`)}</span>
                  )}
                </div>
                <div class="arp-body" style="display:flex;flex-direction:column;gap:14px;">
                  {wf.nodes.length === 0 ? (
                    <div class="empty-card">
                      {tx('请先切至「🛠 流程编排」点击「+ 添加专家」或「⚡ 并行评估组」添加角色节点。', 'Add an expert or a parallel review group in Edit workflow first.')}
                    </div>
                  ) : (
                    <>
                      <label class="field-mini">
                        <span>{tx('可选补充说明（留空则直接按首节点角色职责运行）', 'Additional instructions (optional)')}</span>
                        <textarea
                          class="textarea"
                          rows={4}
                          value={requirement.value}
                          placeholder={tx('留空即可直接启动；如需临时附带一句上下文也可在此输入…', 'Describe any extra context for this run…')}
                          onInput={(e) => (requirement.value = (e.target as HTMLTextAreaElement).value)}
                        />
                      </label>
                      <div class="field-mini">
                        <span>{tx('全局兜底工作目录（选填，节点默认优先继承上游/角色默认目录）', 'Fallback working directory (optional)')}</span>
                        <DirectoryPicker
                          modelValue={targetRepo.value}
                          onUpdate:modelValue={(v) => (targetRepo.value = v)}
                        />
                      </div>
                      <div style="display:flex;justify-content:flex-end;">
                        <button
                          class="btn btn-primary"
                          style="padding:9px 20px;font-size:13.5px;"
                          disabled={runningBusy.value}
                          onClick={() => launchRun('live')}
                        >
                          {runningBusy.value
                            ? tx('启动中…', 'Starting…')
                            : activeRunsCount > 0
                              ? tx('▶ 并发启动新运行', '▶ Start another run')
                              : tx('▶ 直接启动执行', '▶ Start run')}
                        </button>
                      </div>
                    </>
                  )}
                </div>
              </aside>
            ) : (
              <aside class="artifact-review-panel">
                <div class="arp-header">
                  <div>
                    <strong style="font-size:14.5px;">
                      {isRunView ? tx('🚀 发起新需求运行', '🚀 Start a run') : tx('📌 需求输入起点配置', '📌 Configure the start node')}
                    </strong>
                    <div style="font-size:11.5px;color:var(--text-muted);">
                      {isRunView
                        ? tx('支持随时并发发起多条需求（Ctrl + Enter 立即启动），旧任务在左侧队列独立继续运行', 'Start concurrent runs at any time (Ctrl + Enter). Existing runs continue in the left queue.')
                        : tx('配置需求输入连接的下级角色；也可直接填写需求一键启动进入运行工作台', 'Connect the start node to roles or enter a requirement and start the workflow.')}
                    </div>
                  </div>
                  <span class="pill pill-soft tabular">{tx(`${requirement.value.length} 字`, `${requirement.value.length} characters`)}</span>
                </div>

                <div class="arp-body" style="display:flex;flex-direction:column;gap:14px;">
                  {/* Downstream Links Config — prominent in Editor mode, compact in Run mode */}
                  {!isRunView && wf.nodes.length > 0 && (
                    <div class="contract-preview-card" style="padding:10px;display:flex;flex-direction:column;gap:6px;">
                      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                        <span class="section-label" style="margin:0;">
                          {tx('🔗 需求输入下级连线（点击即连/断开，与角色节点一致）', '🔗 Start connections (click to connect or disconnect)')}
                        </span>
                        <span style="font-size:11px;color:var(--text-muted);">
                          {startLinkedTargets.value.size > 0
                            ? tx(`已连 ${startLinkedTargets.value.size} 个下级`, `Connected roles: ${startLinkedTargets.value.size}`)
                            : tx('未连线时默认从所有无上游节点启动', 'Without connections, all nodes with no upstream dependency start.')}
                        </span>
                      </div>
                      <div style="display:flex;flex-wrap:wrap;gap:6px;">
                        {wf.nodes.map((node) => {
                          const connected = startLinkedTargets.value.has(node.id);
                          return (
                            <button
                              key={node.id}
                              type="button"
                              class={`btn btn-sm ${connected ? 'btn-primary' : ''}`}
                              onClick={() => toggleStartEdge(node.id)}
                            >
                              {connected ? '✓ → ' : '+ → '}
                              {node.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <label class="field-mini" style="flex:1;display:flex;flex-direction:column;">
                    <span>{tx('本次要交付的任务需求 *', 'Task requirement *')}</span>
                    <textarea
                      class="textarea composer-big-textarea"
                      value={requirement.value}
                      placeholder={
                        tx('直接描述你要解决的问题或目标结果…\n\n支持粘贴：\n- 背景与业务目标\n- 报错堆栈 / 接口契约\n- 明确的约束条件与验收标准', 'Describe the problem or outcome…\n\nInclude any relevant:\n- Context and goals\n- Stack traces or API contracts\n- Constraints and acceptance criteria')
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
                    <span>{tx('工作区', 'Workspace')}</span>
                    <DirectoryPicker
                      modelValue={targetRepo.value}
                      onUpdate:modelValue={(v) => (targetRepo.value = v)}
                    />
                  </div>

                  <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding-top:6px;">
                    <span style="font-size:12px;color:var(--text-muted);">
                      {activeRunsCount > 0
                        ? tx(`当前已有 ${activeRunsCount} 条运行在进行中，启动新需求将独立并发执行`, `${activeRunsCount} active runs. The new run will execute independently.`)
                        : tx(`将按当前编排顺序驱动 ${wf.nodes.filter((n) => n.enabled).length} 位专家协作并自动留档`, `This workflow will run ${wf.nodes.filter((n) => n.enabled).length} experts in order and archive their outputs.`)}
                    </span>
                    <Button
                      type="primary"
                      size="large"
                      loading={runningBusy.value}
                      onClick={() => launchRun('live')}
                    >
                      {activeRunsCount > 0 ? tx('▶ 并发启动新运行', '▶ Start another run') : tx('▶ 启动执行当前流程', '▶ Run workflow')}
                    </Button>
                  </div>
                </div>
              </aside>
            )}
          </div>

          {/* Parallel Evaluation Group Wizard Modal (Ant Design Vue) */}
          <Modal
            open={parallelModalOpen.value}
            title={tx('⚡ 一键插入「多角色并行 + 汇总评估」拓扑', '⚡ Insert parallel workers and reviewer')}
            width={560}
            centered
            okText={tx('⚡ 一键生成并自动排布', '⚡ Add and arrange')}
            cancelText={tx('取消', 'Cancel')}
            okButtonProps={{
              disabled: parallelWorkerIds.value.length < 2 || !parallelEvalId.value,
            }}
            onOk={insertParallelEvalGroup}
            onCancel={() => (parallelModalOpen.value = false)}
          >
            <div style="display:flex;flex-direction:column;gap:14px;padding-top:6px;">
              <div style="font-size:12px;color:var(--text-muted);">
                {tx('所选并行角色将同时独立执行同一任务（盲态隔离互不干扰），完成后统一交给评估角色对比总结', 'Parallel roles work independently on the same task. The reviewer compares and summarizes their outputs.')}
              </div>
              <div>
                <div class="section-label">{tx('1. 勾选并行执行的角色（至少 2 位，如 A / B / C）', '1. Select at least two parallel workers')}</div>
                <div style="display:flex;flex-wrap:wrap;gap:6px;">
                  {store.specialists.value
                    .filter((s) => !s.isMetaInterviewer)
                    .map((sp) => {
                      const checked = parallelWorkerIds.value.includes(sp.id);
                      return (
                        <Button
                          key={sp.id}
                          size="small"
                          type={checked ? 'primary' : 'default'}
                          onClick={() => toggleParallelWorker(sp.id)}
                        >
                          {checked ? '✓ ' : '+ '}
                          {sp.personaName || sp.name} ({store.formatEngineLabel(sp.engine)})
                        </Button>
                      );
                    })}
                </div>
              </div>
              <div class="field-mini">
                <span>{tx('2. 选择汇总评估角色（如 D，自动开启多方案对比评估模式）', '2. Select the reviewer')}</span>
                <Select
                  style="width:100%;"
                  value={parallelEvalId.value}
                  onUpdate:value={(v: unknown) => (parallelEvalId.value = String(v || ''))}
                  options={store.specialists.value
                    .filter((s) => !s.isMetaInterviewer)
                    .map((sp) => ({
                      value: sp.id,
                      label: `${sp.personaName || sp.name} (${store.formatEngineLabel(sp.engine)})`,
                    }))}
                />
              </div>
            </div>
          </Modal>
        </div>
      );
    };
  },
});
