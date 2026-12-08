import { computed, defineComponent, onBeforeUnmount, ref } from 'vue';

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

function resolveStageHint(elapsedMs: number): string {
  const sec = elapsedMs / 1000;
  if (sec < 3) return '正在唤醒本地 Agent 引擎…';
  if (sec < 15) return '正在阅读上下文与深度推理…';
  if (sec < 45) return '正在生成结构化交付结果…';
  return '仍在深度推理中，请耐心等待或随时点击取消…';
}

export const AgentLoadingBanner = defineComponent({
  name: 'AgentLoadingBanner',
  props: {
    active: { type: Boolean, required: true },
    label: { type: String, default: 'Agent 处理中' },
    elapsedMs: { type: Number, default: 0 },
    lastRecord: { type: Object as () => AgentTimingRecord | null, default: null },
    history: { type: Array as () => AgentTimingRecord[], default: () => [] },
    cancellable: { type: Boolean, default: true },
    compact: { type: Boolean, default: false },
  },
  emits: ['cancel'],
  setup(props, { emit }) {
    const showHistory = ref(false);

    return () => {
      if (props.active) {
        const sec = (props.elapsedMs / 1000).toFixed(1);
        return (
          <div class={`agent-loading-banner ${props.compact ? 'is-compact' : ''}`} role="status" aria-live="polite">
            <div class="alb-top">
              <div style="display:flex;align-items:center;gap:8px;min-width:0;">
                <span class="alb-pulse-dot" />
                <strong style="font-size:12.5px;">{props.label}</strong>
                <span class="alb-stage">{resolveStageHint(props.elapsedMs)}</span>
              </div>
              <div style="display:flex;align-items:center;gap:8px;flex-shrink:0;">
                <span class="pill pill-checkpoint tabular">⏱ {sec}s</span>
                {props.cancellable && (
                  <button
                    type="button"
                    class="btn btn-sm btn-danger"
                    style="padding:2px 8px;font-size:11px;"
                    onClick={() => emit('cancel')}
                  >
                    取消
                  </button>
                )}
              </div>
            </div>
            <div class="alb-progress-track">
              <div class="alb-progress-bar" />
            </div>
          </div>
        );
      }

      if (!props.lastRecord) return null;
      const r = props.lastRecord;
      const statusText =
        r.status === 'ok' ? '完成' : r.status === 'cancelled' ? '已取消' : '异常';
      return (
        <div class="agent-timing-strip tabular">
          <span>
            ⏱ 最近调用「{r.label}」{statusText} · 耗时{' '}
            <strong>{(r.durationMs / 1000).toFixed(1)}s</strong>（{r.finishedAt}）
          </span>
          {props.history.length > 1 && (
            <button
              type="button"
              class="btn btn-sm"
              style="padding:1px 6px;font-size:10.5px;"
              onClick={() => (showHistory.value = !showHistory.value)}
            >
              {showHistory.value ? '收起记录' : `耗时记录 (${props.history.length})`}
            </button>
          )}
          {showHistory.value && props.history.length > 1 && (
            <div class="alb-history-list">
              {props.history.map((item, idx) => (
                <div key={idx} class="alb-history-row">
                  <span>{item.finishedAt} · {item.label}</span>
                  <span>
                    {(item.durationMs / 1000).toFixed(1)}s（
                    {item.status === 'ok' ? '成功' : item.status === 'cancelled' ? '取消' : '失败'}）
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
