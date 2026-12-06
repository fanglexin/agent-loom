import { computed, defineComponent } from 'vue';
import type { DagWorkflow, NodeRunRecord, SpecialistProfile, WorkflowRunRecord } from '../../../shared/types';

const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  idle: { label: '待启动', cls: 'pill-soft' },
  pending: { label: '排队中', cls: 'pill-soft' },
  running: { label: '执行中', cls: 'pill-candidate' },
  awaiting_approval: { label: '等你拍板', cls: 'pill-checkpoint' },
  passed: { label: '已确认放行', cls: 'pill-hired' },
  degraded: { label: '降级放行', cls: 'pill-probation' },
  failed: { label: '失败', cls: 'pill-rejected' },
  aborted: { label: '已中止', cls: 'pill-rejected' },
  skipped: { label: '已跳过', cls: 'pill-soft' },
};

export const CheckpointStrip = defineComponent({
  name: 'CheckpointStrip',
  props: {
    workflow: { type: Object as () => DagWorkflow | null, default: null },
    latestRun: { type: Object as () => WorkflowRunRecord | null, default: null },
    specialists: { type: Array as () => SpecialistProfile[], required: true },
  },
  emits: ['focus-node'],
  setup(props, { emit }) {
    const spMap = computed(() => new Map(props.specialists.map((s) => [s.id, s])));

    const checkpointNodes = computed(() => {
      if (!props.workflow) return [];
      return props.workflow.nodes.filter((n) => n.enabled && n.requireApproval);
    });

    return () => {
      const nodes = checkpointNodes.value;
      const run = props.latestRun;
      const runForThisWf = run && props.workflow && run.workflowId === props.workflow.id ? run : null;

      return (
        <div class={`checkpoint-strip ${runForThisWf?.status === 'waiting_approval' ? 'is-attention' : ''}`}>
          <div class="checkpoint-strip-label">
            <span class="checkpoint-flag-icon">⚑</span>
            <strong>关键节点人工确认信息</strong>
            <span class="checkpoint-count tabular">
              {nodes.length > 0 ? `${nodes.length} 个把关点` : '当前流程未设把关点'}
            </span>
          </div>

          <div class="checkpoint-pipeline">
            {nodes.length === 0 ? (
              <span style="color:var(--text-muted);font-size:12px;">
                选中画布中任意专家节点，在右侧勾选「关键节点：执行后暂停等我确认」即可启用人工把关
              </span>
            ) : (
              nodes.map((node, idx) => {
                const sp = spMap.value.get(node.specialistId);
                const runNode: NodeRunRecord | undefined = runForThisWf?.nodes[node.id];
                const st = runNode?.status || 'idle';
                const badge = STATUS_BADGE[st] || STATUS_BADGE.idle;
                return (
                  <div key={node.id} class="checkpoint-step-wrap">
                    <button
                      type="button"
                      class={`checkpoint-pill-card ${st === 'awaiting_approval' ? 'is-waiting' : ''}`}
                      onClick={() => emit('focus-node', node.id)}
                    >
                      <span class="cp-index tabular">#{idx + 1}</span>
                      <span class="cp-title">{node.label}</span>
                      <span class="cp-persona">{sp?.personaName || sp?.name || node.specialistId}</span>
                      <span class={`pill ${badge.cls}`}>
                        {badge.label}
                        {runNode?.revisionCount ? ` · 修订×${runNode.revisionCount}` : ''}
                      </span>
                    </button>
                    {idx < nodes.length - 1 && <span class="cp-arrow">→</span>}
                  </div>
                );
              })
            )}
          </div>
        </div>
      );
    };
  },
});
