import { Button, Drawer, Input, InputNumber, Modal, Pagination, Popconfirm, Select, Switch, Tag } from 'ant-design-vue';
import {
  Archive,
  ArchiveRestore,
  CheckCircle2,
  Clock,
  FolderOpen,
  Layers,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Square,
  XCircle,
  Zap,
} from 'lucide-vue-next';
import { computed, defineComponent, onMounted, ref } from 'vue';
import type { PromptMode, WorkflowRunRecord } from '../../shared/types';
import { missionsApi, type DecomposedSubtaskDraft } from '../api/missionsApi';
import { fsApi } from '../api/scheduleApi';
import { pickDirectoryNativeBridge } from '../utils/nativeBridge';
import { workflowsApi } from '../api/workflowsApi';
import { useGuildStore } from '../composables/useGuildStore';
import { t, tx } from '../i18n';

export const MissionControlView = defineComponent({
  name: 'MissionControlView',
  setup() {
    const store = useGuildStore();

    const recentDirs = ref<string[]>([]);
    const dispatchModalOpen = ref(false);
    const dispatchTab = ref<'single' | 'batch'>('single');
    const submitting = ref(false);
    const decomposing = ref(false);

    // Single / shared form fields
    const selectedTargetType = ref<'specialist' | 'workflow'>('specialist');
    const selectedSpecialistId = ref<string>('');
    const selectedWorkflowId = ref<string>('');
    const targetRepo = ref<string>('');
    const title = ref<string>('');
    const requirement = ref<string>('');
    const promptMode = ref<PromptMode>('native');
    const executionMode = ref<'live' | 'dry_run'>('live');
    const bypassApprovals = ref<boolean>(true);
    const verificationEnabled = ref<boolean>(false);
    const verificationCommandsText = ref<string>('pnpm typecheck\npnpm test');
    const runHardGates = ref<boolean>(true);
    const maxAutoFixRounds = ref<number>(3);

    // Batch / AI Decompose state
    const batchLinesText = ref<string>('');
    const bigGoalText = ref<string>('');
    const decomposedDrafts = ref<DecomposedSubtaskDraft[]>([]);

    // Detail drawer
    const inspectingRunId = ref<string>('');
    const inspectingRun = computed(
      () =>
        store.runs.value.find((r) => r.id === inspectingRunId.value) ||
        archivedRuns.value.find((r) => r.id === inspectingRunId.value) ||
        null,
    );

    // Per-column pagination
    const COLUMN_PAGE_SIZE = 10;
    const colPage = ref({
      queued: 1,
      active: 1,
      review: 1,
      blocked: 1,
    });

    function getPagedColumn(items: WorkflowRunRecord[], key: keyof typeof colPage.value) {
      const totalPages = Math.max(1, Math.ceil(items.length / COLUMN_PAGE_SIZE));
      const page = Math.min(colPage.value[key], totalPages);
      if (page !== colPage.value[key]) {
        colPage.value[key] = page;
      }
      const start = (page - 1) * COLUMN_PAGE_SIZE;
      return {
        page,
        items: items.slice(start, start + COLUMN_PAGE_SIZE),
      };
    }

    // Archived drawer & server-side pagination
    const archivedDrawerOpen = ref(false);
    const archivedLoading = ref(false);
    const archivedRuns = ref<WorkflowRunRecord[]>([]);
    const archivedTotal = ref(0);
    const archivedPage = ref(1);
    const archivedPageSize = ref(10);
    const archivedQuery = ref('');
    const archivedStatusFilter = ref<'all' | 'passed' | 'failed_or_aborted'>('all');

    const queuedRuns = computed(() =>
      store.runs.value
        .filter((r) => !r.archivedAt && r.status === 'queued')
        .sort((a, b) => (b.priority || 0) - (a.priority || 0)),
    );
    const activeRuns = computed(() =>
      store.runs.value.filter((r) => !r.archivedAt && (r.status === 'running' || r.status === 'verifying')),
    );
    const readyForReviewRuns = computed(() =>
      store.runs.value.filter(
        (r) => !r.archivedAt && (r.status === 'waiting_approval' || r.status === 'passed'),
      ),
    );
    const blockedRuns = computed(() =>
      store.runs.value.filter(
        (r) =>
          !r.archivedAt &&
          (r.status === 'waiting_input' ||
            r.status === 'failed' ||
            r.status === 'degraded' ||
            r.status === 'aborted'),
      ),
    );

    const archivablePassedCount = computed(
      () => readyForReviewRuns.value.filter((r) => r.status === 'passed').length,
    );
    const archivableBlockedCount = computed(
      () =>
        blockedRuns.value.filter(
          (r) => r.status === 'failed' || r.status === 'degraded' || r.status === 'aborted',
        ).length,
    );

    async function loadInitial(): Promise<void> {
      try {
        recentDirs.value = await fsApi.recentDirs();
        if (!targetRepo.value && recentDirs.value.length > 0) {
          targetRepo.value = recentDirs.value[0];
        }
      } catch {
        // ignore
      }
      const sp =
        store.specialists.value.find((s) => !s.isMetaInterviewer && s.hireStatus === 'hired') ||
        store.specialists.value.find((s) => !s.isMetaInterviewer) ||
        store.specialists.value[0];
      if (!selectedSpecialistId.value && sp) {
        selectedSpecialistId.value = sp.id;
      }
      if (!selectedWorkflowId.value && store.workflows.value.length > 0) {
        selectedWorkflowId.value = store.workflows.value[0].id;
      }
      await Promise.all([store.refreshRuns(), store.refreshMissionQueue(), refreshArchivedCount()]);
    }

    async function refreshArchivedCount(): Promise<void> {
      try {
        const res = await missionsApi.listRunsPaged({ archived: 'only', limit: 1, offset: 0 });
        archivedTotal.value = res.total;
      } catch {
        // ignore
      }
    }

    async function loadArchivedRuns(resetPage = false): Promise<void> {
      if (resetPage) archivedPage.value = 1;
      archivedLoading.value = true;
      try {
        const res = await missionsApi.listRunsPaged({
          archived: 'only',
          q: archivedQuery.value.trim() || undefined,
          status: archivedStatusFilter.value,
          limit: archivedPageSize.value,
          offset: (archivedPage.value - 1) * archivedPageSize.value,
        });
        archivedRuns.value = res.items;
        archivedTotal.value = res.total;
      } catch (err) {
        store.showToast(tx(`加载归档记录失败：${(err as Error).message}`, `Failed to load archived runs: ${(err as Error).message}`));
      } finally {
        archivedLoading.value = false;
      }
    }

    onMounted(() => {
      void loadInitial();
    });

    async function handlePickDir(): Promise<void> {
      try {
        const res = await pickDirectoryNativeBridge(targetRepo.value || undefined);
        if (res.error) {
          store.showToast(res.error);
          return;
        }
        if (!res.cancelled && res.path) {
          targetRepo.value = res.path;
          recentDirs.value = await fsApi.recentDirs();
          // Auto-load saved verification profile for this directory if any
          const profile = await missionsApi.getProjectVerificationProfile(res.path);
          if (profile?.verification) {
            verificationEnabled.value = Boolean(profile.verification.enabled);
            verificationCommandsText.value = (profile.verification.commands || []).join('\n');
            runHardGates.value = Boolean(profile.verification.runHardGates);
            maxAutoFixRounds.value = profile.verification.maxAutoFixRounds ?? 3;
            if (profile.defaultPromptMode) promptMode.value = profile.defaultPromptMode;
          }
        }
      } catch (err) {
        store.showToast(tx(`选择目录失败：${(err as Error).message}`, `Failed to pick directory: ${(err as Error).message}`));
      }
    }

    function buildVerificationPayload() {
      const commands = verificationCommandsText.value
        .split(/\r?\n/)
        .map((c) => c.trim())
        .filter(Boolean);
      if (!verificationEnabled.value || (commands.length === 0 && !runHardGates.value)) {
        return undefined;
      }
      return {
        enabled: true,
        commands,
        runHardGates: runHardGates.value,
        maxAutoFixRounds: Math.max(0, Math.min(10, Number(maxAutoFixRounds.value ?? 3))),
      };
    }

    async function handleSaveProjectProfile(): Promise<void> {
      if (!targetRepo.value.trim()) {
        store.showToast(tx('请先填写目标项目目录', 'Please specify a target project directory first'));
        return;
      }
      try {
        await missionsApi.saveProjectVerificationProfile({
          projectRepo: targetRepo.value.trim(),
          verification: buildVerificationPayload() || {
            enabled: false,
            commands: [],
            runHardGates: false,
            maxAutoFixRounds: Number(maxAutoFixRounds.value ?? 3),
          },
          defaultPromptMode: promptMode.value,
        });
        store.showToast(tx('已保存为该目录的默认验收配置', 'Saved as default verification profile for this directory'));
      } catch (err) {
        store.showToast(tx(`保存失败：${(err as Error).message}`, `Save failed: ${(err as Error).message}`));
      }
    }

    async function handleDispatchSingle(): Promise<void> {
      if (!requirement.value.trim()) {
        store.showToast(tx('请填写任务目标或需求内容', 'Please enter task goal or requirements'));
        return;
      }
      submitting.value = true;
      try {
        await missionsApi.dispatch({
          workflowId: selectedTargetType.value === 'workflow' ? selectedWorkflowId.value : undefined,
          specialistId: selectedTargetType.value === 'specialist' ? selectedSpecialistId.value : undefined,
          title: title.value.trim() || undefined,
          requirement: requirement.value.trim(),
          targetRepo: targetRepo.value.trim(),
          executionMode: executionMode.value,
          promptMode: promptMode.value,
          verification: buildVerificationPayload(),
          bypassApprovals: bypassApprovals.value,
        });
        requirement.value = '';
        title.value = '';
        dispatchModalOpen.value = false;
        store.showToast(tx('任务已加入并发调度队列', 'Task added to concurrent dispatch queue'));
        await Promise.all([store.refreshRuns(), store.refreshMissionQueue()]);
      } catch (err) {
        store.showToast(tx(`派发失败：${(err as Error).message}`, `Dispatch failed: ${(err as Error).message}`));
      } finally {
        submitting.value = false;
      }
    }

    async function handleAiDecompose(): Promise<void> {
      if (bigGoalText.value.trim().length < 4) {
        store.showToast(tx('请先输入大目标描述', 'Please enter a high-level goal first'));
        return;
      }
      decomposing.value = true;
      try {
        const res = await missionsApi.decomposeGoal({
          goal: bigGoalText.value.trim(),
          targetRepo: targetRepo.value.trim() || undefined,
          maxTasks: 8,
          dryRun: executionMode.value === 'dry_run',
        });
        decomposedDrafts.value = res.subtasks;
        store.showToast(
          tx(
            `已拆解出 ${res.subtasks.length} 个独立子任务，确认后可一键入队`,
            `Decomposed into ${res.subtasks.length} independent subtask(s); review and enqueue`,
          ),
        );
      } catch (err) {
        store.showToast(tx(`拆解失败：${(err as Error).message}`, `Decompose failed: ${(err as Error).message}`));
      } finally {
        decomposing.value = false;
      }
    }

    async function handleDispatchBatch(): Promise<void> {
      const itemsFromLines = batchLinesText.value
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
        .map((line, i) => ({
          title: tx(`批量任务 #${i + 1}`, `Batch Task #${i + 1}`),
          requirement: line,
          targetRepo: targetRepo.value.trim(),
        }));

      const items =
        decomposedDrafts.value.length > 0
          ? decomposedDrafts.value.map((d) => ({
              title: d.title,
              requirement: d.requirement,
              targetRepo: d.targetRepo || targetRepo.value.trim(),
            }))
          : itemsFromLines;

      if (items.length === 0) {
        store.showToast(tx('请先输入多行任务，或使用 AI 拆解生成子任务', 'Enter multi-line tasks or use AI Decompose first'));
        return;
      }

      submitting.value = true;
      try {
        const res = await missionsApi.dispatchBatch({
          items,
          specialistId: selectedTargetType.value === 'specialist' ? selectedSpecialistId.value : undefined,
          targetRepo: targetRepo.value.trim(),
          executionMode: executionMode.value,
          promptMode: promptMode.value,
          verification: buildVerificationPayload(),
          bypassApprovals: bypassApprovals.value,
        });
        batchLinesText.value = '';
        bigGoalText.value = '';
        decomposedDrafts.value = [];
        dispatchModalOpen.value = false;
        store.showToast(
          tx(
            `已将 ${res.runs.length} 个任务批量加入调度队列`,
            `Enqueued ${res.runs.length} task(s) into dispatch queue`,
          ),
        );
        await Promise.all([store.refreshRuns(), store.refreshMissionQueue()]);
      } catch (err) {
        store.showToast(tx(`批量派发失败：${(err as Error).message}`, `Batch dispatch failed: ${(err as Error).message}`));
      } finally {
        submitting.value = false;
      }
    }

    async function togglePauseQueue(): Promise<void> {
      try {
        if (store.missionQueue.value.paused) {
          store.missionQueue.value = await missionsApi.resumeQueue();
          store.showToast(tx('已恢复并发派发', 'Resumed concurrent dispatch'));
        } else {
          store.missionQueue.value = await missionsApi.pauseQueue();
          store.showToast(
            tx(
              '已暂停新任务派发（运行中的任务不受影响）',
              'Paused new task dispatch (running tasks are unaffected)',
            ),
          );
        }
      } catch (err) {
        store.showToast(tx(`操作失败：${(err as Error).message}`, `Operation failed: ${(err as Error).message}`));
      }
    }

    async function handleCancelQueued(runId: string, e: Event): Promise<void> {
      e.stopPropagation();
      try {
        await missionsApi.cancelQueued(runId);
        store.showToast(tx('已取消排队', 'Removed from queue'));
        await Promise.all([store.refreshRuns(), store.refreshMissionQueue()]);
      } catch (err) {
        store.showToast(tx(`取消失败：${(err as Error).message}`, `Cancel failed: ${(err as Error).message}`));
      }
    }

    async function handlePrioritize(runId: string, e: Event): Promise<void> {
      e.stopPropagation();
      try {
        await missionsApi.prioritize(runId);
        store.showToast(tx('已置顶优先调度', 'Moved to front of queue'));
        await store.refreshRuns();
      } catch (err) {
        store.showToast(tx(`置顶失败：${(err as Error).message}`, `Prioritize failed: ${(err as Error).message}`));
      }
    }

    async function handleAbortRun(runId: string, e?: Event): Promise<void> {
      e?.stopPropagation();
      try {
        await workflowsApi.abortRun(runId);
        store.showToast(tx('已发送中止指令', 'Abort signal sent'));
        await store.refreshRuns();
      } catch (err) {
        store.showToast(tx(`中止失败：${(err as Error).message}`, `Abort failed: ${(err as Error).message}`));
      }
    }

    async function handleArchiveRun(runId: string, archived: boolean, e?: Event): Promise<void> {
      e?.stopPropagation();
      try {
        await missionsApi.archiveRun(runId, archived);
        if (archived) {
          store.runs.value = store.runs.value.filter((r) => r.id !== runId);
          if (inspectingRunId.value === runId) inspectingRunId.value = '';
          store.showToast(tx('已归档任务', 'Task archived'));
        } else {
          await store.refreshRuns();
          store.showToast(tx('已恢复任务到看板', 'Task restored to board'));
        }
        await refreshArchivedCount();
        if (archivedDrawerOpen.value) {
          await loadArchivedRuns();
        }
      } catch (err) {
        store.showToast(tx(`归档操作失败：${(err as Error).message}`, `Archive operation failed: ${(err as Error).message}`));
      }
    }

    async function handleArchiveCompleted(
      statuses: Array<'passed' | 'failed' | 'degraded' | 'aborted'>,
    ): Promise<void> {
      try {
        const res = await missionsApi.archiveCompleted(statuses);
        store.showToast(
          tx(`已归档 ${res.archivedCount} 条任务`, `Archived ${res.archivedCount} task(s)`),
        );
        await Promise.all([store.refreshRuns(), refreshArchivedCount()]);
        if (archivedDrawerOpen.value) {
          await loadArchivedRuns();
        }
      } catch (err) {
        store.showToast(tx(`批量归档失败：${(err as Error).message}`, `Batch archive failed: ${(err as Error).message}`));
      }
    }

    async function handleRetryRun(runId: string, e?: Event): Promise<void> {
      e?.stopPropagation();
      try {
        await missionsApi.retryRun(runId);
        store.showToast(tx('已重新入队执行', 'Re-enqueued task'));
        await Promise.all([store.refreshRuns(), store.refreshMissionQueue()]);
      } catch (err) {
        store.showToast(tx(`重试入队失败：${(err as Error).message}`, `Retry failed: ${(err as Error).message}`));
      }
    }

    function isTerminalStatus(status: WorkflowRunRecord['status']): boolean {
      return status === 'passed' || status === 'failed' || status === 'degraded' || status === 'aborted';
    }

    function renderRunCard(run: WorkflowRunRecord) {
      const nodes = Object.values(run.nodes || {});
      const totalVerifyRounds = nodes.reduce((sum, n) => sum + (n.verificationRounds?.length || 0), 0);
      const allVerifiedPass =
        totalVerifyRounds > 0 && nodes.some((n) => n.verificationPassed === true) && run.status !== 'failed';
      const repoLabel = run.targetRepo
        ? run.targetRepo.split(/[\\/]/).filter(Boolean).pop() || run.targetRepo
        : tx('通用目录', 'General');

      return (
        <div
          key={run.id}
          onClick={() => (inspectingRunId.value = run.id)}
          style="background:var(--bg-surface);border:1px solid var(--border-hairline);border-radius:10px;padding:12px;cursor:pointer;display:flex;flex-direction:column;gap:8px;transition:border-color 0.15s;"
        >
          <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
            <span style="font-weight:600;font-size:13px;color:var(--text-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
              {run.workflowName}
            </span>
            <div style="display:flex;gap:4px;flex-shrink:0;">
              <Tag color={run.promptMode === 'structured' ? 'blue' : 'green'} style="margin:0;font-size:11px;">
                {run.promptMode === 'structured' ? tx('契约', 'Structured') : tx('原生', 'Native')}
              </Tag>
              {run.executionMode === 'dry_run' && (
                <Tag color="default" style="margin:0;font-size:11px;">
                  {tx('演练', 'Dry Run')}
                </Tag>
              )}
            </div>
          </div>

          <div style="font-size:12px;color:var(--text-secondary);line-height:1.45;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;">
            {run.requirement}
          </div>

          <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;font-size:11px;color:var(--text-muted);">
            <span title={run.targetRepo} style="display:inline-flex;align-items:center;gap:4px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
              <FolderOpen size={12} /> {repoLabel}
            </span>
            <span class="tabular">{run.startedAt.slice(11, 19)}</span>
          </div>

          {run.status === 'queued' && run.queueReason && (
            <div style="font-size:11px;color:var(--warning);background:var(--warning-soft);border:1px solid var(--warning-ring);border-radius:6px;padding:4px 8px;">
              ⏳ {run.queueReason}
            </div>
          )}

          {totalVerifyRounds > 0 && (
            <div
              style={`font-size:11px;border-radius:6px;padding:4px 8px;display:flex;align-items:center;gap:5px;${
                allVerifiedPass
                  ? 'background:var(--success-soft);color:var(--success);border:1px solid color-mix(in srgb, var(--success) 35%, transparent);'
                  : 'background:var(--danger-soft);color:var(--danger);border:1px solid color-mix(in srgb, var(--danger) 35%, transparent);'
              }`}
            >
              <ShieldCheck size={12} />
              <span>
                {allVerifiedPass
                  ? tx(`自动验收通过（${totalVerifyRounds} 轮）`, `Verified (${totalVerifyRounds} round${totalVerifyRounds > 1 ? 's' : ''})`)
                  : tx(`自动验收中/失败（已跑 ${totalVerifyRounds} 轮）`, `Verifying/Failed (${totalVerifyRounds} round${totalVerifyRounds > 1 ? 's' : ''})`)}
              </span>
            </div>
          )}

          <div style="display:flex;align-items:center;justify-content:flex-end;gap:6px;padding-top:2px;flex-wrap:wrap;">
            {run.status === 'queued' && (
              <>
                <Button size="small" onClick={(e: Event) => handlePrioritize(run.id, e)}>
                  {tx('置顶', 'Prioritize')}
                </Button>
                <Button size="small" danger onClick={(e: Event) => handleCancelQueued(run.id, e)}>
                  {tx('取消排队', 'Dequeue')}
                </Button>
              </>
            )}
            {(run.status === 'running' || run.status === 'verifying') && (
              <Button size="small" danger onClick={(e: Event) => handleAbortRun(run.id, e)}>
                <Square size={11} style="margin-right:3px;" /> {tx('中止', 'Abort')}
              </Button>
            )}
            {(run.status === 'waiting_approval' || run.status === 'waiting_input') && (
              <Button
                size="small"
                type="primary"
                onClick={(e: Event) => {
                  e.stopPropagation();
                  store.openWorkflowDetail(run.workflowId, run.pendingApprovalNodeId, { runId: run.id, mode: 'run' });
                }}
              >
                {run.status === 'waiting_approval' ? tx('去把关', 'Review') : tx('去处理', 'Resolve')}
              </Button>
            )}
            {isTerminalStatus(run.status) && (
              <>
                <Button size="small" onClick={(e: Event) => handleRetryRun(run.id, e)}>
                  <RotateCcw size={11} style="margin-right:3px;vertical-align:-1px;" />
                  {run.status === 'passed' ? tx('再跑', 'Re-run') : tx('重试', 'Retry')}
                </Button>
                <Button size="small" onClick={(e: Event) => handleArchiveRun(run.id, true, e)}>
                  <Archive size={11} style="margin-right:3px;vertical-align:-1px;" />
                  {tx('归档', 'Archive')}
                </Button>
              </>
            )}
          </div>
        </div>
      );
    }

    return () => {
      const q = store.missionQueue.value;
      const run = inspectingRun.value;

      return (
        <div style="flex:1;min-width:0;width:100%;height:100%;display:flex;flex-direction:column;background:var(--bg-canvas);overflow:hidden;">
          {/* Header & Engine Concurrency Bar */}
          <div style="padding:16px 20px;background:var(--bg-surface);border-bottom:1px solid var(--border-hairline);display:flex;flex-direction:column;gap:12px;">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
              <div>
                <div style="font-size:18px;font-weight:700;color:var(--text-primary);display:flex;align-items:center;gap:8px;">
                  <Layers size={18} />
                  <span>{tx('总控看板（Mission Control）', 'Mission Control')}</span>
                  <Tag color="green" style="margin:0;font-weight:500;">
                    {tx('默认 Native 原生模式 · 并发调度', 'Native Mode · Concurrent Dispatch')}
                  </Tag>
                </div>
                <div style="font-size:12px;color:var(--text-muted);margin-top:2px;">
                  {tx(
                    '批量派发同/多目录任务 · 引擎并发池限流 + 同目录写防撞锁 · 确定性验收自动自修闭环',
                    'Batch-dispatch across repos · Engine concurrency pools + directory write locks · Deterministic verification & auto-fix loop',
                  )}
                </div>
              </div>

              <div style="display:flex;align-items:center;gap:8px;">
                <Button
                  onClick={() => {
                    dispatchTab.value = 'single';
                    dispatchModalOpen.value = true;
                  }}
                  type="primary"
                >
                  <Plus size={14} style="margin-right:4px;vertical-align:-2px;" /> {tx('速派任务', 'Quick Dispatch')}
                </Button>
                <Button
                  onClick={() => {
                    dispatchTab.value = 'batch';
                    dispatchModalOpen.value = true;
                  }}
                >
                  <Zap size={14} style="margin-right:4px;vertical-align:-2px;" /> {tx('批量 / AI 拆解入队', 'Batch / AI Decompose')}
                </Button>
                <Button onClick={togglePauseQueue}>
                  {q.paused ? (
                    <>
                      <Play size={14} style="margin-right:4px;vertical-align:-2px;" /> {tx('恢复派发', 'Resume Queue')}
                    </>
                  ) : (
                    <>
                      <Pause size={14} style="margin-right:4px;vertical-align:-2px;" /> {tx('暂停派发', 'Pause Queue')}
                    </>
                  )}
                </Button>
                <Button
                  onClick={() => {
                    archivedDrawerOpen.value = true;
                    void loadArchivedRuns(true);
                  }}
                >
                  <Archive size={14} style="margin-right:4px;vertical-align:-2px;" />{' '}
                  {tx('已归档', 'Archived')}
                  {archivedTotal.value > 0 ? ` (${archivedTotal.value})` : ''}
                </Button>
                <Button
                  onClick={() => {
                    void Promise.all([store.refreshRuns(), store.refreshMissionQueue(), refreshArchivedCount()]);
                  }}
                  title={tx('刷新看板', 'Refresh board')}
                >
                  <RefreshCw size={14} />
                </Button>
              </div>
            </div>

            {/* Live Engine Concurrency Slots */}
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <span style="font-size:12px;color:var(--text-secondary);font-weight:500;">
                {tx('引擎并发槽位：', 'Engine Concurrency Slots:')}
              </span>
              {q.engineSlots.map((slot) => (
                <span
                  key={slot.engine}
                  class="tabular"
                  style={`font-size:12px;padding:3px 10px;border-radius:999px;border:1px solid ${
                    slot.active >= slot.maxConcurrency ? 'var(--warning-ring)' : 'var(--border-hairline)'
                  };background:${slot.active >= slot.maxConcurrency ? 'var(--warning-soft)' : 'var(--bg-subtle)'};color:var(--text-primary);`}
                >
                  {slot.displayName} <strong>{slot.active}/{slot.maxConcurrency}</strong>
                </span>
              ))}
              <span
                class="tabular"
                style="font-size:12px;padding:3px 10px;border-radius:999px;background:var(--accent-soft);color:var(--accent);border:1px solid color-mix(in srgb, var(--accent) 32%, transparent);"
              >
                {tx('排队中', 'Queued')} <strong>{q.queuedCount}</strong> · {tx('执行中', 'Running')}{' '}
                <strong>{q.runningCount}</strong>
              </span>
              {q.lockedDirectories.length > 0 && (
                <span
                  class="tabular"
                  style="font-size:12px;padding:3px 10px;border-radius:999px;background:var(--warning-soft);color:var(--warning);border:1px solid var(--warning-ring);"
                >
                  {tx('目录写锁', 'Write Locks')} <strong>{q.lockedDirectories.length}</strong>
                </span>
              )}
              {q.paused && <Tag color="orange">{tx('派发已暂停', 'Dispatch Paused')}</Tag>}
            </div>
          </div>

          {/* 4-Column Kanban Board */}
          <div style="flex:1;overflow:auto;padding:16px 20px;display:grid;grid-template-columns:repeat(4, minmax(260px, 1fr));gap:14px;align-items:start;">
            {/* Col 1: Queued */}
            {(() => {
              const paged = getPagedColumn(queuedRuns.value, 'queued');
              return (
                <div style="background:var(--bg-subtle);border:1px solid var(--border-hairline);border-radius:12px;padding:12px;display:flex;flex-direction:column;gap:10px;min-height:360px;">
                  <div style="display:flex;align-items:center;justify-content:space-between;font-weight:600;font-size:13px;color:var(--text-primary);">
                    <span style="display:inline-flex;align-items:center;gap:6px;">
                      <Clock size={14} style="color:var(--warning);" /> {tx('排队中（Queued）', 'Queued')}
                    </span>
                    <span class="nav-badge tabular">{queuedRuns.value.length}</span>
                  </div>
                  {queuedRuns.value.length === 0 ? (
                    <div style="font-size:12px;color:var(--text-muted);text-align:center;padding:24px 8px;">
                      {tx('暂无排队任务', 'No queued tasks')}
                    </div>
                  ) : (
                    <>
                      {paged.items.map(renderRunCard)}
                      {queuedRuns.value.length > COLUMN_PAGE_SIZE && (
                        <div style="display:flex;justify-content:center;padding-top:4px;">
                          <Pagination
                            simple
                            size="small"
                            current={paged.page}
                            pageSize={COLUMN_PAGE_SIZE}
                            total={queuedRuns.value.length}
                            onChange={(p: number) => (colPage.value.queued = p)}
                          />
                        </div>
                      )}
                    </>
                  )}
                </div>
              );
            })()}

            {/* Col 2: Running & Verifying */}
            {(() => {
              const paged = getPagedColumn(activeRuns.value, 'active');
              return (
                <div style="background:var(--bg-subtle);border:1px solid var(--border-hairline);border-radius:12px;padding:12px;display:flex;flex-direction:column;gap:10px;min-height:360px;">
                  <div style="display:flex;align-items:center;justify-content:space-between;font-weight:600;font-size:13px;color:var(--text-primary);">
                    <span style="display:inline-flex;align-items:center;gap:6px;">
                      <Sparkles size={14} style="color:var(--accent);" /> {tx('执行与自检中', 'Running & Verifying')}
                    </span>
                    <span class="nav-badge tabular">{activeRuns.value.length}</span>
                  </div>
                  {activeRuns.value.length === 0 ? (
                    <div style="font-size:12px;color:var(--text-muted);text-align:center;padding:24px 8px;">
                      {tx('暂无运行中任务', 'No active tasks')}
                    </div>
                  ) : (
                    <>
                      {paged.items.map(renderRunCard)}
                      {activeRuns.value.length > COLUMN_PAGE_SIZE && (
                        <div style="display:flex;justify-content:center;padding-top:4px;">
                          <Pagination
                            simple
                            size="small"
                            current={paged.page}
                            pageSize={COLUMN_PAGE_SIZE}
                            total={activeRuns.value.length}
                            onChange={(p: number) => (colPage.value.active = p)}
                          />
                        </div>
                      )}
                    </>
                  )}
                </div>
              );
            })()}

            {/* Col 3: Ready for Review / Passed */}
            {(() => {
              const paged = getPagedColumn(readyForReviewRuns.value, 'review');
              return (
                <div style="background:var(--bg-subtle);border:1px solid var(--border-hairline);border-radius:12px;padding:12px;display:flex;flex-direction:column;gap:10px;min-height:360px;">
                  <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;font-weight:600;font-size:13px;color:var(--text-primary);">
                    <span style="display:inline-flex;align-items:center;gap:6px;">
                      <CheckCircle2 size={14} style="color:var(--success);" /> {tx('待我验收 / 已通过', 'Review / Passed')}
                    </span>
                    <div style="display:inline-flex;align-items:center;gap:6px;">
                      {archivablePassedCount.value > 0 && (
                        <Popconfirm
                          title={tx(
                            `确定归档全部 ${archivablePassedCount.value} 条已通过任务？`,
                            `Archive all ${archivablePassedCount.value} passed tasks?`,
                          )}
                          onConfirm={() => handleArchiveCompleted(['passed'])}
                        >
                          <Button size="small" type="text" style="font-size:11px;padding:0 6px;height:22px;">
                            <Archive size={11} style="margin-right:3px;vertical-align:-1px;" />
                            {tx('归档已通过', 'Archive Passed')}
                          </Button>
                        </Popconfirm>
                      )}
                      <span class="nav-badge tabular">{readyForReviewRuns.value.length}</span>
                    </div>
                  </div>
                  {readyForReviewRuns.value.length === 0 ? (
                    <div style="font-size:12px;color:var(--text-muted);text-align:center;padding:24px 8px;">
                      {tx('暂无已完成任务', 'No completed tasks')}
                    </div>
                  ) : (
                    <>
                      {paged.items.map(renderRunCard)}
                      {readyForReviewRuns.value.length > COLUMN_PAGE_SIZE && (
                        <div style="display:flex;justify-content:center;padding-top:4px;">
                          <Pagination
                            simple
                            size="small"
                            current={paged.page}
                            pageSize={COLUMN_PAGE_SIZE}
                            total={readyForReviewRuns.value.length}
                            onChange={(p: number) => (colPage.value.review = p)}
                          />
                        </div>
                      )}
                    </>
                  )}
                </div>
              );
            })()}

            {/* Col 4: Blocked / Failed */}
            {(() => {
              const paged = getPagedColumn(blockedRuns.value, 'blocked');
              return (
                <div style="background:var(--bg-subtle);border:1px solid var(--border-hairline);border-radius:12px;padding:12px;display:flex;flex-direction:column;gap:10px;min-height:360px;">
                  <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;font-weight:600;font-size:13px;color:var(--text-primary);">
                    <span style="display:inline-flex;align-items:center;gap:6px;">
                      <XCircle size={14} style="color:var(--danger);" /> {tx('卡住需介入', 'Blocked / Failed')}
                    </span>
                    <div style="display:inline-flex;align-items:center;gap:6px;">
                      {archivableBlockedCount.value > 0 && (
                        <Popconfirm
                          title={tx(
                            `确定归档全部 ${archivableBlockedCount.value} 条失败/中止任务？`,
                            `Archive all ${archivableBlockedCount.value} failed/aborted tasks?`,
                          )}
                          onConfirm={() => handleArchiveCompleted(['failed', 'degraded', 'aborted'])}
                        >
                          <Button size="small" type="text" style="font-size:11px;padding:0 6px;height:22px;">
                            <Archive size={11} style="margin-right:3px;vertical-align:-1px;" />
                            {tx('归档异常', 'Archive Failed')}
                          </Button>
                        </Popconfirm>
                      )}
                      <span class="nav-badge tabular">{blockedRuns.value.length}</span>
                    </div>
                  </div>
                  {blockedRuns.value.length === 0 ? (
                    <div style="font-size:12px;color:var(--text-muted);text-align:center;padding:24px 8px;">
                      {tx('无异常卡住任务', 'No blocked tasks')}
                    </div>
                  ) : (
                    <>
                      {paged.items.map(renderRunCard)}
                      {blockedRuns.value.length > COLUMN_PAGE_SIZE && (
                        <div style="display:flex;justify-content:center;padding-top:4px;">
                          <Pagination
                            simple
                            size="small"
                            current={paged.page}
                            pageSize={COLUMN_PAGE_SIZE}
                            total={blockedRuns.value.length}
                            onChange={(p: number) => (colPage.value.blocked = p)}
                          />
                        </div>
                      )}
                    </>
                  )}
                </div>
              );
            })()}
          </div>

          {/* Dispatch / Batch Modal */}
          <Modal
            open={dispatchModalOpen.value}
            onUpdate:open={(v: boolean) => (dispatchModalOpen.value = v)}
            title={
              dispatchTab.value === 'single'
                ? tx('速派任务入队', 'Quick Dispatch Task')
                : tx('批量 / AI 拆解任务入队', 'Batch / AI Decompose Dispatch')
            }
            width={680}
            footer={null}
          >
            <div style="display:flex;flex-direction:column;gap:12px;padding-top:4px;">
              <div style="display:flex;gap:8px;">
                <Button
                  type={dispatchTab.value === 'single' ? 'primary' : 'default'}
                  size="small"
                  onClick={() => (dispatchTab.value = 'single')}
                >
                  {tx('单条速派', 'Single Task')}
                </Button>
                <Button
                  type={dispatchTab.value === 'batch' ? 'primary' : 'default'}
                  size="small"
                  onClick={() => (dispatchTab.value = 'batch')}
                >
                  {tx('批量粘贴 / AI 拆解', 'Batch / AI Decompose')}
                </Button>
              </div>

              {/* Target directory */}
              <div>
                <div style="font-size:12px;font-weight:600;margin-bottom:4px;">
                  {tx('目标工作目录（支持同目录或不同目录）', 'Target Workspace Directory')}
                </div>
                <div style="display:flex;gap:8px;">
                  <Input
                    value={targetRepo.value}
                    onUpdate:value={(v: string) => (targetRepo.value = v)}
                    placeholder={tx(
                      '例如 D:\\projects\\my-app（可留空做通用调研）',
                      'e.g. D:\\projects\\my-app (optional for general research)',
                    )}
                  />
                  <Button onClick={handlePickDir}>{tx('选择目录', 'Browse')}</Button>
                </div>
                {recentDirs.value.length > 0 && (
                  <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px;">
                    {recentDirs.value.slice(0, 4).map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => (targetRepo.value = d)}
                        style="font-size:11px;padding:2px 8px;border-radius:6px;border:1px solid var(--border-hairline);background:var(--bg-subtle);cursor:pointer;color:var(--text-secondary);"
                      >
                        {d.split(/[\\/]/).filter(Boolean).pop() || d}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Executor & Prompt Mode */}
              <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:10px;">
                <div>
                  <div style="font-size:12px;font-weight:600;margin-bottom:4px;">{tx('派发对象', 'Dispatch Target')}</div>
                  <Select
                    value={selectedTargetType.value}
                    onUpdate:value={(v: any) => (selectedTargetType.value = v)}
                    style="width:100%;"
                    options={[
                      { label: tx('直派单个角色', 'Single Role'), value: 'specialist' },
                      { label: tx('执行已有流程', 'Existing Workflow'), value: 'workflow' },
                    ]}
                  />
                </div>
                <div>
                  <div style="font-size:12px;font-weight:600;margin-bottom:4px;">
                    {selectedTargetType.value === 'specialist'
                      ? tx('执行角色', 'Specialist')
                      : tx('任务流程', 'Workflow')}
                  </div>
                  {selectedTargetType.value === 'specialist' ? (
                    <Select
                      value={selectedSpecialistId.value}
                      onUpdate:value={(v: any) => (selectedSpecialistId.value = v)}
                      style="width:100%;"
                      options={store.specialists.value
                        .filter((s) => !s.isMetaInterviewer)
                        .map((s) => ({ label: s.personaName || s.name, value: s.id }))}
                    />
                  ) : (
                    <Select
                      value={selectedWorkflowId.value}
                      onUpdate:value={(v: any) => (selectedWorkflowId.value = v)}
                      style="width:100%;"
                      options={store.workflows.value.map((w) => ({ label: w.name, value: w.id }))}
                    />
                  )}
                </div>
                <div>
                  <div style="font-size:12px;font-weight:600;margin-bottom:4px;">{tx('Prompt 模式', 'Prompt Mode')}</div>
                  <Select
                    value={promptMode.value}
                    onUpdate:value={(v: any) => (promptMode.value = v)}
                    style="width:100%;"
                    options={[
                      { label: tx('Native 精简原生（推荐）', 'Native (Recommended)'), value: 'native' },
                      { label: tx('Structured 专家契约', 'Structured Contract'), value: 'structured' },
                    ]}
                  />
                </div>
              </div>

              {dispatchTab.value === 'single' ? (
                <>
                  <div>
                    <div style="font-size:12px;font-weight:600;margin-bottom:4px;">
                      {tx('任务标题（可选）', 'Task Title (Optional)')}
                    </div>
                    <Input
                      value={title.value}
                      onUpdate:value={(v: string) => (title.value = v)}
                      placeholder={tx('例如：修复登录页超时重试 Bug', 'e.g. Fix login timeout retry bug')}
                    />
                  </div>
                  <div>
                    <div style="font-size:12px;font-weight:600;margin-bottom:4px;">
                      {tx('任务需求 / 指令', 'Requirements / Instructions')}
                    </div>
                    <Input.TextArea
                      value={requirement.value}
                      onUpdate:value={(v: string) => (requirement.value = v)}
                      rows={4}
                      placeholder={tx('直接描述要完成的目标、范围和注意事项...', 'Describe the goal, scope, and constraints…')}
                    />
                  </div>
                </>
              ) : (
                <>
                  <div style="background:var(--bg-subtle);border:1px solid var(--border-hairline);border-radius:8px;padding:10px;display:flex;flex-direction:column;gap:8px;">
                    <div style="font-size:12px;font-weight:600;color:var(--text-primary);">
                      {tx('方式 A：输入大目标，AI 自动拆解为多个独立子任务', 'Option A: Enter a high-level goal for AI decomposition')}
                    </div>
                    <div style="display:flex;gap:8px;">
                      <Input
                        value={bigGoalText.value}
                        onUpdate:value={(v: string) => (bigGoalText.value = v)}
                        placeholder={tx(
                          '例如：重构用户认证模块，包含后端接口、前端表单、单测与文档更新',
                          'e.g. Refactor auth module including API, login form, unit tests, and docs',
                        )}
                      />
                      <Button loading={decomposing.value} onClick={handleAiDecompose}>
                        {tx('AI 拆解', 'AI Decompose')}
                      </Button>
                    </div>
                    {decomposedDrafts.value.length > 0 && (
                      <div style="display:flex;flex-direction:column;gap:6px;max-height:160px;overflow:auto;">
                        {decomposedDrafts.value.map((d, i) => (
                          <div
                            key={i}
                            style="background:var(--bg-surface);border:1px solid var(--border-hairline);border-radius:6px;padding:6px 8px;display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:12px;"
                          >
                            <span>
                              <strong>{d.title}</strong>: {d.requirement}
                            </span>
                            <Button
                              size="small"
                              danger
                              onClick={() => {
                                decomposedDrafts.value = decomposedDrafts.value.filter((_, idx) => idx !== i);
                              }}
                            >
                              {tx('移除', 'Remove')}
                            </Button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                  <div>
                    <div style="font-size:12px;font-weight:600;margin-bottom:4px;">
                      {tx('方式 B：直接批量粘贴（每行一条独立任务）', 'Option B: Paste batch tasks (one per line)')}
                    </div>
                    <Input.TextArea
                      value={batchLinesText.value}
                      onUpdate:value={(v: string) => (batchLinesText.value = v)}
                      rows={4}
                      placeholder={tx(
                        '给 utils/date.ts 补全边界单测\n排查并修复列表页分页重置问题\n更新 README 中的接口说明',
                        'Add edge-case unit tests for utils/date.ts\nFix pagination reset issue on list page\nUpdate API docs in README',
                      )}
                    />
                  </div>
                </>
              )}

              {/* Verification Harness Settings */}
              <div style="background:var(--bg-subtle);border:1px solid var(--border-hairline);border-radius:8px;padding:10px 12px;display:flex;flex-direction:column;gap:8px;">
                <div style="display:flex;align-items:center;justify-content:space-between;">
                  <div style="display:flex;align-items:center;gap:8px;">
                    <Switch
                      checked={verificationEnabled.value}
                      onUpdate:checked={(v: any) => (verificationEnabled.value = Boolean(v))}
                    />
                    <span style="font-size:12px;font-weight:600;">
                      {tx('开启确定性验证闭环（Verification Harness）', 'Enable Deterministic Verification Harness')}
                    </span>
                  </div>
                  <Button size="small" onClick={handleSaveProjectProfile}>
                    {tx('保存为该目录默认配置', 'Save as Directory Default')}
                  </Button>
                </div>

                {verificationEnabled.value && (
                  <>
                    <Input.TextArea
                      value={verificationCommandsText.value}
                      onUpdate:value={(v: string) => (verificationCommandsText.value = v)}
                      rows={2}
                      placeholder={tx(
                        '每行一条验收命令，例如：\npnpm typecheck\npnpm test',
                        'One verification command per line, e.g.:\npnpm typecheck\npnpm test',
                      )}
                    />
                    <div style="display:flex;align-items:center;gap:16px;flex-wrap:wrap;font-size:12px;">
                      <label style="display:inline-flex;align-items:center;gap:6px;">
                        <span>{tx('最大自动修复轮数：', 'Max auto-fix rounds:')}</span>
                        <InputNumber
                          min={0}
                          max={10}
                          size="small"
                          value={maxAutoFixRounds.value}
                          onUpdate:value={(v: any) => (maxAutoFixRounds.value = Number(v ?? 3))}
                        />
                      </label>
                      <label style="display:inline-flex;align-items:center;gap:6px;">
                        <Switch
                          size="small"
                          checked={runHardGates.value}
                          onUpdate:checked={(v: any) => (runHardGates.value = Boolean(v))}
                        />
                        <span>{tx('同时运行 Hard Gates 静态门禁', 'Also run Hard Gates static checks')}</span>
                      </label>
                    </div>
                  </>
                )}
              </div>

              <div style="display:flex;align-items:center;justify-content:space-between;padding-top:4px;">
                <div style="display:flex;align-items:center;gap:14px;font-size:12px;">
                  <label style="display:inline-flex;align-items:center;gap:6px;">
                    <Switch
                      size="small"
                      checked={bypassApprovals.value}
                      onUpdate:checked={(v: any) => (bypassApprovals.value = Boolean(v))}
                    />
                    <span>{tx('跳过中间人工审批（依赖自动验收）', 'Bypass intermediate approvals (rely on auto-verification)')}</span>
                  </label>
                  <Select
                    size="small"
                    value={executionMode.value}
                    onUpdate:value={(v: any) => (executionMode.value = v)}
                    style="width:110px;"
                    options={[
                      { label: tx('真实执行', 'Live Run'), value: 'live' },
                      { label: tx('演练模式', 'Dry Run'), value: 'dry_run' },
                    ]}
                  />
                </div>

                <div style="display:flex;gap:8px;">
                  <Button onClick={() => (dispatchModalOpen.value = false)}>{t('common.cancel')}</Button>
                  <Button
                    type="primary"
                    loading={submitting.value}
                    onClick={dispatchTab.value === 'single' ? handleDispatchSingle : handleDispatchBatch}
                  >
                    {dispatchTab.value === 'single'
                      ? tx('立即入队执行', 'Dispatch Now')
                      : tx('批量入队执行', 'Dispatch Batch')}
                  </Button>
                </div>
              </div>
            </div>
          </Modal>

          {/* Run Detail & Verification Trajectory Drawer */}
          <Drawer
            open={Boolean(run)}
            onClose={() => (inspectingRunId.value = '')}
            title={run ? `${run.workflowName} (${run.id})` : ''}
            width={640}
          >
            {run && (
              <div style="display:flex;flex-direction:column;gap:14px;">
                <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;padding-bottom:8px;border-bottom:1px solid var(--border-hairline);">
                  <div style="display:flex;gap:6px;flex-wrap:wrap;">
                    {run.status === 'queued' && (
                      <>
                        <Button size="small" onClick={(e: Event) => handlePrioritize(run.id, e)}>
                          {tx('置顶优先', 'Prioritize')}
                        </Button>
                        <Button size="small" danger onClick={(e: Event) => handleCancelQueued(run.id, e)}>
                          {tx('取消排队', 'Dequeue')}
                        </Button>
                      </>
                    )}
                    {(run.status === 'running' || run.status === 'verifying') && (
                      <Button size="small" danger onClick={(e: Event) => handleAbortRun(run.id, e)}>
                        {tx('中止运行', 'Abort')}
                      </Button>
                    )}
                    {(run.status === 'waiting_approval' || run.status === 'waiting_input') && (
                      <Button
                        size="small"
                        type="primary"
                        onClick={() =>
                          store.openWorkflowDetail(run.workflowId, run.pendingApprovalNodeId, {
                            runId: run.id,
                            mode: 'run',
                          })
                        }
                      >
                        {run.status === 'waiting_approval' ? tx('去把关', 'Review') : tx('去处理', 'Resolve')}
                      </Button>
                    )}
                    {isTerminalStatus(run.status) && (
                      <>
                        <Button size="small" onClick={(e: Event) => handleRetryRun(run.id, e)}>
                          <RotateCcw size={12} style="margin-right:4px;vertical-align:-2px;" />
                          {run.status === 'passed' ? tx('再跑一次', 'Re-run') : tx('重试入队', 'Retry')}
                        </Button>
                        {run.archivedAt ? (
                          <Button size="small" onClick={(e: Event) => handleArchiveRun(run.id, false, e)}>
                            <ArchiveRestore size={12} style="margin-right:4px;vertical-align:-2px;" />
                            {tx('恢复到看板', 'Restore')}
                          </Button>
                        ) : (
                          <Button size="small" onClick={(e: Event) => handleArchiveRun(run.id, true, e)}>
                            <Archive size={12} style="margin-right:4px;vertical-align:-2px;" />
                            {tx('归档', 'Archive')}
                          </Button>
                        )}
                      </>
                    )}
                  </div>
                  <Button
                    size="small"
                    type="link"
                    onClick={() =>
                      store.openWorkflowDetail(run.workflowId, undefined, { runId: run.id, mode: 'run' })
                    }
                  >
                    {tx('打开工作流详情 →', 'Open Workflow →')}
                  </Button>
                </div>

                <div style="background:var(--bg-subtle);border:1px solid var(--border-hairline);border-radius:8px;padding:10px 12px;font-size:12px;display:flex;flex-direction:column;gap:4px;">
                  <div>
                    <strong>{tx('状态：', 'Status: ')}</strong>
                    <Tag>{run.status}</Tag>
                    <Tag color={run.promptMode === 'structured' ? 'blue' : 'green'}>
                      {run.promptMode === 'structured' ? tx('契约', 'Structured') : tx('原生', 'Native')}
                    </Tag>
                  </div>
                  <div>
                    <strong>{tx('目标目录：', 'Workspace: ')}</strong>
                    {run.targetRepo || tx('未指定', 'Not set')}
                  </div>
                  <div>
                    <strong>{tx('需求：', 'Requirement: ')}</strong>
                    {run.requirement}
                  </div>
                </div>

                {Object.values(run.nodes || {}).map((node) => (
                  <div
                    key={node.nodeId}
                    style="border:1px solid var(--border-hairline);border-radius:8px;padding:12px;display:flex;flex-direction:column;gap:8px;"
                  >
                    <div style="display:flex;align-items:center;justify-content:space-between;">
                      <strong style="font-size:13px;">
                        {node.label} ({node.engine})
                      </strong>
                      <Tag
                        color={
                          node.status === 'passed'
                            ? 'green'
                            : node.status === 'failed'
                              ? 'red'
                              : node.status === 'verifying'
                                ? 'purple'
                                : 'blue'
                        }
                      >
                        {node.status}
                      </Tag>
                    </div>

                    {node.error && (
                      <div style="font-size:12px;color:var(--danger);background:var(--danger-soft);padding:6px 8px;border-radius:6px;">
                        {node.error}
                      </div>
                    )}

                    {node.verificationRounds && node.verificationRounds.length > 0 && (
                      <div style="display:flex;flex-direction:column;gap:6px;">
                        <div style="font-size:12px;font-weight:600;color:var(--text-primary);">
                          {tx('确定性验收轨迹：', 'Verification Trajectory:')}
                        </div>
                        {node.verificationRounds.map((vr) => (
                          <div
                            key={vr.round}
                            style={`font-size:12px;padding:8px;border-radius:6px;border:1px solid ${
                              vr.passed ? 'color-mix(in srgb, var(--success) 35%, transparent)' : 'color-mix(in srgb, var(--danger) 35%, transparent)'
                            };background:${vr.passed ? 'var(--success-soft)' : 'var(--danger-soft)'};`}
                          >
                            <div style="font-weight:600;">
                              {tx(`第 ${vr.round} 轮：`, `Round ${vr.round}: `)}
                              {vr.passed ? tx('✅ 通过', '✅ Passed') : tx('❌ 未通过', '❌ Failed')} — {vr.summary}
                            </div>
                            {vr.commands.map((c, idx) => (
                              <div key={idx} style="margin-top:4px;font-family:monospace;font-size:11px;">
                                $ {c.command} → exit={c.exitCode} ({c.durationMs}ms)
                                {!c.passed && (c.stderrTail || c.stdoutTail) && (
                                  <pre style="margin:4px 0 0;white-space:pre-wrap;max-height:140px;overflow:auto;background:var(--bg-subtle);padding:6px;border-radius:4px;">
                                    {c.stderrTail || c.stdoutTail}
                                  </pre>
                                )}
                              </div>
                            ))}
                          </div>
                        ))}
                      </div>
                    )}

                    {node.outputPreview && (
                      <pre style="margin:0;font-size:12px;white-space:pre-wrap;background:var(--bg-canvas);border:1px solid var(--border-hairline);padding:8px;border-radius:6px;max-height:240px;overflow:auto;">
                        {node.outputPreview}
                      </pre>
                    )}
                  </div>
                ))}
              </div>
            )}
          </Drawer>

          {/* Archived Runs Drawer with Server-side Pagination */}
          <Drawer
            open={archivedDrawerOpen.value}
            onClose={() => (archivedDrawerOpen.value = false)}
            title={tx(`已归档任务（${archivedTotal.value}）`, `Archived Tasks (${archivedTotal.value})`)}
            width={680}
          >
            <div style="display:flex;flex-direction:column;gap:12px;height:100%;">
              <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
                <Input
                  value={archivedQuery.value}
                  onUpdate:value={(v: string) => (archivedQuery.value = v)}
                  onPressEnter={() => void loadArchivedRuns(true)}
                  placeholder={tx('搜索任务名称、需求内容、目录或 ID...', 'Search title, requirement, repo, or ID...')}
                  allowClear
                  style="flex:1;min-width:200px;"
                />
                <Select
                  value={archivedStatusFilter.value}
                  onUpdate:value={(v: any) => {
                    archivedStatusFilter.value = v;
                    void loadArchivedRuns(true);
                  }}
                  style="width:130px;"
                  options={[
                    { label: tx('全部状态', 'All Statuses'), value: 'all' },
                    { label: tx('已通过', 'Passed'), value: 'passed' },
                    { label: tx('失败 / 中止', 'Failed / Aborted'), value: 'failed_or_aborted' },
                  ]}
                />
                <Button onClick={() => void loadArchivedRuns(true)} loading={archivedLoading.value}>
                  {tx('查询', 'Search')}
                </Button>
              </div>

              <div style="flex:1;overflow:auto;display:flex;flex-direction:column;gap:8px;">
                {archivedRuns.value.length === 0 ? (
                  <div style="text-align:center;color:var(--text-muted);padding:40px 16px;font-size:13px;">
                    {archivedLoading.value
                      ? tx('加载中...', 'Loading...')
                      : tx('暂无已归档任务', 'No archived tasks')}
                  </div>
                ) : (
                  archivedRuns.value.map((ar) => (
                    <div
                      key={ar.id}
                      style="border:1px solid var(--border-hairline);border-radius:10px;padding:12px;background:var(--bg-surface);display:flex;flex-direction:column;gap:6px;"
                    >
                      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                        <span style="font-weight:600;font-size:13px;color:var(--text-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                          {ar.workflowName}
                        </span>
                        <div style="display:flex;gap:4px;align-items:center;flex-shrink:0;">
                          <Tag color={ar.status === 'passed' ? 'green' : 'red'} style="margin:0;">
                            {ar.status}
                          </Tag>
                          <span class="tabular" style="font-size:11px;color:var(--text-muted);">
                            {ar.archivedAt ? ar.archivedAt.slice(0, 16).replace('T', ' ') : ''}
                          </span>
                        </div>
                      </div>
                      <div style="font-size:12px;color:var(--text-secondary);line-height:1.45;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;">
                        {ar.requirement}
                      </div>
                      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding-top:4px;">
                        <span style="font-size:11px;color:var(--text-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                          <FolderOpen size={11} style="margin-right:4px;vertical-align:-1px;" />
                          {ar.targetRepo || tx('通用目录', 'General')}
                        </span>
                        <div style="display:flex;gap:6px;flex-shrink:0;">
                          <Button size="small" onClick={() => (inspectingRunId.value = ar.id)}>
                            {tx('详情', 'Inspect')}
                          </Button>
                          <Button size="small" onClick={(e: Event) => handleRetryRun(ar.id, e)}>
                            <RotateCcw size={11} style="margin-right:3px;vertical-align:-1px;" />
                            {tx('再跑', 'Re-run')}
                          </Button>
                          <Button size="small" onClick={(e: Event) => handleArchiveRun(ar.id, false, e)}>
                            <ArchiveRestore size={11} style="margin-right:3px;vertical-align:-1px;" />
                            {tx('恢复', 'Restore')}
                          </Button>
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>

              <div style="display:flex;justify-content:flex-end;padding-top:8px;border-top:1px solid var(--border-hairline);">
                <Pagination
                  size="small"
                  current={archivedPage.value}
                  pageSize={archivedPageSize.value}
                  total={archivedTotal.value}
                  showSizeChanger
                  pageSizeOptions={['10', '20', '50']}
                  showTotal={(total: number) => tx(`共 ${total} 条`, `Total ${total}`)}
                  onChange={(page: number, pageSize: number) => {
                    archivedPage.value = page;
                    archivedPageSize.value = pageSize;
                    void loadArchivedRuns();
                  }}
                />
              </div>
            </div>
          </Drawer>
        </div>
      );
    };
  },
});
