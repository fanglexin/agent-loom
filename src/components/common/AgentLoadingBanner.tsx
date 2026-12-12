import { computed, defineComponent, onBeforeUnmount, ref } from 'vue';
import { t, tx } from '../../i18n';

export interface AgentTimingRecord {
  label: string;
  durationMs: number;
  status: 'ok' | 'cancelled' | 'error';
  finishedAt: string;
}

export function useAgentTaskTimer() {
  const active = ref(false);
  const activeLabel = ref('');
  const elapsedMs = ref(0);
  const history = ref<AgentTimingRecord[]>([]);
  let timer: ReturnType<typeof setInterval> | null = null;
  let controller: AbortController | null = null;

  const lastRecord = computed<AgentTimingRecord | null>(() => history.value[0] || null);

  function stopTimer() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  function cancel() {
    controller?.abort();
  }

  async function run<T>(label: string, fn: (signal: AbortSignal) => Promise<T>): Promise<T> {
    stopTimer();
    controller?.abort();
    controller = new AbortController();
    active.value = true;
    activeLabel.value = label;
    elapsedMs.value = 0;
    const t0 = Date.now();
    timer = setInterval(() => {
      elapsedMs.value = Date.now() - t0;
    }, 100);

    try {
      const result = await fn(controller.signal);
      const dur = Date.now() - t0;
      elapsedMs.value = dur;
      history.value = [
        { label, durationMs: dur, status: 'ok', finishedAt: new Date().toLocaleTimeString() },
        ...history.value.slice(0, 4),
      ];
      return result;
    } catch (err) {
      const dur = Date.now() - t0;
      const isAbort = (err as Error)?.name === 'AbortError';
      history.value = [
        {
          label,
          durationMs: dur,
          status: isAbort ? 'cancelled' : 'error',
          finishedAt: new Date().toLocaleTimeString(),
        },
        ...history.value.slice(0, 4),
      ];
      throw err;
    } finally {
      stopTimer();
      controller = null;
      active.value = false;
    }
  }

  onBeforeUnmount(() => {
    stopTimer();
    controller?.abort();
  });

  return {
    active,
    activeLabel,
    elapsedMs,
    lastRecord,
    history,
    run,
    cancel,
  };
}

function getCreationSteps(): readonly string[] {
  return [
    tx('唤醒引擎', 'Waking engine'),
    tx('深度推理', 'Deep reasoning'),
    tx('拟定草案', 'Drafting output'),
  ];
}

function resolveStageInfo(elapsedMs: number): { index: number; hint: string } {
  const sec = elapsedMs / 1000;
  if (sec < 2.5) return { index: 0, hint: tx('正在唤醒本地 Agent 引擎…', 'Waking local Agent engine…') };
  if (sec < 14) return { index: 1, hint: tx('正在阅读上下文与深度推理…', 'Reading context and reasoning…') };
  if (sec < 45) return { index: 2, hint: tx('正在生成结构化交付结果…', 'Generating structured deliverables…') };
  return {
    index: 2,
    hint: tx('仍在深度推理中，请耐心等待或随时取消…', 'Still reasoning deeply — please wait or cancel anytime…'),
  };
}

function GuildTriadMark() {
  return (
    <svg
      class="alb-triad"
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M3.2 10.8L8 4.4L12.8 10.8"
        stroke="currentColor"
        stroke-opacity="0.18"
        stroke-width="1.15"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      <circle class="alb-triad-dot d1" cx="3.2" cy="10.8" r="2" />
      <circle class="alb-triad-dot d2" cx="8" cy="4.4" r="2" />
      <circle class="alb-triad-dot d3" cx="12.8" cy="10.8" r="2" />
    </svg>
  );
}

function StepCheckIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 12 12" fill="none" aria-hidden="true">
      <path
        d="M2.5 6.2L4.9 8.6L9.5 3.6"
        stroke="currentColor"
        stroke-width="1.6"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  );
}

function RoleDraftSkeleton() {
  return (
    <div class="alb-skeleton-card" aria-hidden="true">
      <div class="alb-skel-grid-2">
        <div class="alb-skel-field">
          <div class="alb-skel-line is-label" style="width:36%;" />
          <div class="alb-skel-box" />
        </div>
        <div class="alb-skel-field">
          <div class="alb-skel-line is-label" style="width:30%;" />
          <div class="alb-skel-box" />
        </div>
      </div>
      <div class="alb-skel-field">
        <div class="alb-skel-line is-label" style="width:24%;" />
        <div class="alb-skel-box" />
      </div>
      <div class="alb-skel-panel">
        <div class="alb-skel-line is-label" style="width:42%;" />
        <div class="alb-skel-box" />
        <div class="alb-skel-box" style="width:86%;" />
      </div>
      <div class="alb-skel-pills">
        <span class="alb-skel-pill" style="width:68px;" />
        <span class="alb-skel-pill" style="width:84px;" />
        <span class="alb-skel-pill" style="width:58px;" />
        <span class="alb-skel-pill" style="width:74px;" />
      </div>
    </div>
  );
}

function WorkflowDraftSkeleton() {
  return (
    <div class="alb-skeleton-card" aria-hidden="true">
      <div class="alb-skel-flow">
        <div class="alb-skel-node" />
        <div class="alb-skel-connector" />
        <div class="alb-skel-node" />
        <div class="alb-skel-connector" />
        <div class="alb-skel-node" />
      </div>
      <div class="alb-skel-grid-2">
        <div class="alb-skel-panel">
          <div class="alb-skel-line is-label" style="width:48%;" />
          <div class="alb-skel-line" style="width:90%;" />
          <div class="alb-skel-line" style="width:68%;" />
        </div>
        <div class="alb-skel-panel">
          <div class="alb-skel-line is-label" style="width:44%;" />
          <div class="alb-skel-line" style="width:82%;" />
          <div class="alb-skel-line" style="width:62%;" />
        </div>
      </div>
    </div>
  );
}

export const AgentLoadingBanner = defineComponent({
  name: 'AgentLoadingBanner',
  props: {
    active: { type: Boolean, required: true },
    label: { type: String, default: '' },
    elapsedMs: { type: Number, default: 0 },
    lastRecord: { type: Object as () => AgentTimingRecord | null, default: null },
    history: { type: Array as () => AgentTimingRecord[], default: () => [] },
    cancellable: { type: Boolean, default: true },
    compact: { type: Boolean, default: false },
    variant: { type: String as () => 'inline' | 'creation', default: 'inline' },
    skeleton: { type: String as () => 'none' | 'role' | 'workflow', default: 'none' },
  },
  emits: ['cancel'],
  setup(props, { emit }) {
    const showHistory = ref(false);

    return () => {
      if (props.active) {
        const sec = (props.elapsedMs / 1000).toFixed(1);
        const stage = resolveStageInfo(props.elapsedMs);
        const isCreation = props.variant === 'creation';

        return (
          <div class={`alb-shell ${isCreation ? 'is-creation-shell' : ''}`} role="status" aria-live="polite">
            <div
              class={`agent-loading-banner ${isCreation ? 'is-creation' : 'is-inline'} ${
                props.compact ? 'is-compact' : ''
              }`}
            >
              <div class="alb-top">
                <div class="alb-main">
                  <GuildTriadMark />
                  <strong class="alb-label">{props.label || tx('Agent 处理中', 'Agent working')}</strong>
                  <span class="alb-sep" aria-hidden="true">·</span>
                  <span class="alb-stage-shimmer">{stage.hint}</span>
                </div>
                <div class="alb-actions">
                  <span class="alb-timer tabular">{sec}s</span>
                  {props.cancellable && (
                    <button
                      type="button"
                      class="alb-cancel-btn"
                      onClick={() => emit('cancel')}
                    >
                      {t('common.cancel')}
                    </button>
                  )}
                </div>
              </div>

              {isCreation && (
                <div class="alb-steps" aria-hidden="true">
                  {getCreationSteps().map((stepLabel, idx) => {
                    const stateClass =
                      idx < stage.index
                        ? 'is-done'
                        : idx === stage.index
                          ? 'is-active'
                          : 'is-pending';
                    return (
                      <div key={idx} class={`alb-step ${stateClass}`}>
                        <span class="alb-step-icon">
                          {idx < stage.index ? <StepCheckIcon /> : <span class="alb-step-dot" />}
                        </span>
                        <span>{stepLabel}</span>
                      </div>
                    );
                  })}
                </div>
              )}

              <div class="alb-beam-track" aria-hidden="true">
                <div class="alb-beam" />
              </div>
            </div>

            {isCreation && props.skeleton === 'role' && <RoleDraftSkeleton />}
            {isCreation && props.skeleton === 'workflow' && <WorkflowDraftSkeleton />}
          </div>
        );
      }

      if (!props.lastRecord) return null;
      const r = props.lastRecord;
      const statusText =
        r.status === 'ok'
          ? tx('完成', 'done')
          : r.status === 'cancelled'
            ? tx('已取消', 'cancelled')
            : tx('异常', 'failed');
      const statusClass =
        r.status === 'ok' ? 'is-ok' : r.status === 'cancelled' ? 'is-cancelled' : 'is-error';

      return (
        <div class="agent-timing-strip tabular">
          <div class="alb-timing-main">
            <span class={`alb-status-dot ${statusClass}`} aria-hidden="true" />
            <span>
              {tx(`最近调用「${r.label}」${statusText} · 耗时 `, `Last run "${r.label}" ${statusText} · `)}
              <strong>{(r.durationMs / 1000).toFixed(1)}s</strong>
              <span class="alb-timing-at"> · {r.finishedAt}</span>
            </span>
          </div>
          {props.history.length > 1 && (
            <button
              type="button"
              class="alb-history-toggle"
              onClick={() => (showHistory.value = !showHistory.value)}
            >
              {showHistory.value
                ? tx('收起记录', 'Hide runs')
                : tx(`记录 (${props.history.length})`, `Runs (${props.history.length})`)}
            </button>
          )}
          {showHistory.value && props.history.length > 1 && (
            <div class="alb-history-list">
              {props.history.map((item, idx) => (
                <div key={idx} class="alb-history-row">
                  <span>{item.finishedAt} · {item.label}</span>
                  <span>
                    {(item.durationMs / 1000).toFixed(1)}s ·{' '}
                    {item.status === 'ok'
                      ? tx('成功', 'OK')
                      : item.status === 'cancelled'
                        ? tx('取消', 'Cancelled')
                        : tx('失败', 'Failed')}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      );
    };
  },
});
