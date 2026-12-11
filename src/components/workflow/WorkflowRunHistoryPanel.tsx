import {
  Button,
  Checkbox,
  Empty,
  Input,
  Popconfirm,
  Select,
  Spin,
  Tag,
  Tooltip,
} from 'ant-design-vue';
import { computed, defineComponent, ref } from 'vue';
import type { DagWorkflow, WorkflowRunRecord } from '../../../shared/types';

type RunStatusFilter = 'all' | 'active' | 'action' | 'passed' | 'failed_or_aborted';

const RUN_STATUS_META: Record<string, { label: string; color: string }> = {
  running: { label: '执行中', color: 'processing' },
  waiting_input: { label: '待补资源', color: 'warning' },
  waiting_approval: { label: '待审校', color: 'warning' },
  passed: { label: '已通过', color: 'success' },
  degraded: { label: '降级', color: 'orange' },
  failed: { label: '失败', color: 'error' },
  aborted: { label: '已中止', color: 'default' },
};

function isActiveStatus(status: WorkflowRunRecord['status']): boolean {
  return status === 'running' || status === 'waiting_approval' || status === 'waiting_input';
}

function statusPriority(status: WorkflowRunRecord['status']): number {
  if (status === 'waiting_input' || status === 'waiting_approval') return 0;
  if (status === 'running') return 1;
  return 2;
}

function formatCompactTime(iso?: string): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export const WorkflowRunHistoryPanel = defineComponent({
  name: 'WorkflowRunHistoryPanel',
  props: {
    workflow: { type: Object as () => DagWorkflow, required: true },
    runs: { type: Array as () => WorkflowRunRecord[], required: true },
    loading: { type: Boolean, default: false },
    activeRunId: { type: String as () => string | null, default: null },
    latestRunId: { type: String as () => string | null, default: null },
    sidebarMode: { type: Boolean, default: false },
  },
  emits: ['select-run', 'inspect-node', 'reuse-requirement', 'refresh', 'new-run', 'abort-run'],
  setup(props, { emit }) {
    const keyword = ref('');
    const statusFilter = ref<RunStatusFilter>('all');
    const hideDryRun = ref(false);

    const activeCount = computed(
      () => props.runs.filter((r) => isActiveStatus(r.status)).length,
    );
    const actionCount = computed(
      () =>
        props.runs.filter(
          (r) => r.status === 'waiting_approval' || r.status === 'waiting_input',
        ).length,
    );

    const filteredRuns = computed(() => {
      const q = keyword.value.trim().toLowerCase();
      const matched = props.runs.filter((run) => {
        if (hideDryRun.value && run.executionMode === 'dry_run') return false;
        if (statusFilter.value === 'active' && !isActiveStatus(run.status)) return false;
        if (
          statusFilter.value === 'action' &&
          run.status !== 'waiting_approval' &&
          run.status !== 'waiting_input'
        ) {
          return false;
        }
        if (
          statusFilter.value === 'passed' &&
          run.status !== 'passed' &&
          run.status !== 'degraded'
        ) {
          return false;
        }
        if (
          statusFilter.value === 'failed_or_aborted' &&
          run.status !== 'failed' &&
          run.status !== 'aborted'
        ) {
          return false;
        }
        if (q) {
          const hay = [run.requirement, run.id, run.targetRepo].join(' ').toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });

      return [...matched].sort((a, b) => {
        const pa = statusPriority(a.status);
        const pb = statusPriority(b.status);
        if (pa !== pb) return pa - pb;
        return (b.startedAt || '').localeCompare(a.startedAt || '');
      });
    });

    return () => (
      <div class={`wf-run-history-wrap ${props.sidebarMode ? 'is-sidebar' : ''}`}>
        {props.sidebarMode && (
          <div class="run-queue-header">
            <div style="display:flex;align-items:center;gap:6px;min-width:0;">
              <strong style="font-size:13px;white-space:nowrap;">运行记录</strong>
              {activeCount.value > 0 && (
                <Tag color="processing" style="margin:0;font-size:11px;line-height:18px;">
                  {activeCount.value} 进行中
                </Tag>
              )}
              {actionCount.value > 0 && (
                <Tag color="warning" style="margin:0;font-size:11px;line-height:18px;">
                  {actionCount.value} 待处理
                </Tag>
              )}
            </div>
            <Button type="primary" size="small" onClick={() => emit('new-run')}>
              + 新需求
            </Button>
          </div>
        )}

        {/* Compact Search & Status Filter */}
        <div class="wf-run-history-filters">
          <div style="display:flex;gap:6px;align-items:center;">
            <Input
              size="small"
              allowClear
              value={keyword.value}
              placeholder="搜索需求标题…"
              onUpdate:value={(v: string) => (keyword.value = v)}
            />
            <Button
              size="small"
              loading={props.loading}
              title="刷新运行记录"
              onClick={() => emit('refresh')}
            >
              ↻
            </Button>
          </div>

          <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
            <Select
              size="small"
              style="width:112px;"
              value={statusFilter.value}
              onUpdate:value={(v: unknown) => (statusFilter.value = (v as RunStatusFilter) || 'all')}
              options={[
                { value: 'all', label: `全部 (${props.runs.length})` },
                { value: 'action', label: `待处理 (${actionCount.value})` },
                { value: 'active', label: `进行中 (${activeCount.value})` },
                { value: 'passed', label: '已通过' },
                { value: 'failed_or_aborted', label: '失败/中止' },
              ]}
            />
            <Checkbox
              checked={hideDryRun.value}
              onUpdate:checked={(v: boolean) => (hideDryRun.value = v)}
            >
              <span style="font-size:11.5px;color:var(--text-secondary);">隐藏模拟</span>
            </Checkbox>
          </div>
        </div>

        {/* Ultra-Compact 2-Line Run Rows */}
        <div class={props.sidebarMode ? 'run-queue-scroll' : ''}>
          {props.loading && props.runs.length === 0 ? (
            <div style="padding:28px 0;text-align:center;">
              <Spin size="small" />
            </div>
          ) : filteredRuns.value.length === 0 ? (
            <div style="padding:20px 8px;">
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={props.runs.length === 0 ? '暂无运行记录' : '无匹配记录'}
              />
            </div>
          ) : (
            <div class="run-compact-list">
              {filteredRuns.value.map((run) => {
                const meta = RUN_STATUS_META[run.status] || { label: run.status, color: 'default' };
                const nodes = Object.values(run.nodes || {});
                const doneCount = nodes.filter(
                  (n) => n.status === 'passed' || n.status === 'degraded',
                ).length;
                const isSelected = props.activeRunId === run.id;
                const isRunningNow = isActiveStatus(run.status);
                const isNeedsAction =
                  run.status === 'waiting_approval' || run.status === 'waiting_input';
                const titleText =
                  (run.requirement || '').trim().split(/\r?\n/)[0] || '（无标题需求）';

                return (
                  <div
                    key={run.id}
                    class={`run-compact-row ${isSelected ? 'is-active' : ''} ${isNeedsAction ? 'is-attention' : ''}`}
                    onClick={() => emit('select-run', run.id)}
                  >
                    <div class="run-compact-top">
                      <Tooltip title={run.requirement || titleText} placement="right">
                        <span class="run-compact-title">{titleText}</span>
                      </Tooltip>
                      <Tag
                        color={meta.color}
                        style="margin:0;font-size:10.5px;line-height:17px;padding:0 5px;flex-shrink:0;"
                      >
                        {meta.label}
                      </Tag>
                    </div>
                    <div class="run-compact-meta">
                      <span class="tabular">
                        {formatCompactTime(run.startedAt)}
                        {nodes.length > 0 ? ` · ${doneCount}/${nodes.length}` : ''}
                        {run.executionMode === 'dry_run' ? ' · 模拟' : ''}
                      </span>
                      <span
                        class="run-compact-ops"
                        onClick={(e: Event) => e.stopPropagation()}
                      >
                        <Button
                          type="link"
                          size="small"
                          style="padding:0 4px;height:18px;font-size:11px;"
                          onClick={() => emit('reuse-requirement', run)}
                        >
                          复用
                        </Button>
                        {isRunningNow && (
                          <Popconfirm
                            title="确认终止这条正在进行的运行吗？"
                            okText="确认终止"
                            cancelText="取消"
                            okType="danger"
                            onConfirm={() => emit('abort-run', run.id)}
                          >
                            <Button
                              type="link"
                              danger
                              size="small"
                              style="padding:0 4px;height:18px;font-size:11px;"
                            >
                              终止
                            </Button>
                          </Popconfirm>
                        )}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    );
  },
});
