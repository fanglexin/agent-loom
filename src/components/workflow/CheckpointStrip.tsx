import { computed, defineComponent } from 'vue';
import type { DagWorkflow, NodeRunRecord, SpecialistProfile, WorkflowRunRecord } from '../../../shared/types';
import { tx } from '../../i18n';

function getStatusBadge(status: string): { label: string; cls: string } {
  switch (status) {
    case 'pending':
      return { label: tx('排队中', 'Queued'), cls: 'pill-soft' };
    case 'running':
      return { label: tx('执行中', 'Running'), cls: 'pill-candidate' };
    case 'awaiting_approval':
      return { label: tx('等你拍板', 'Awaiting Approval'), cls: 'pill-checkpoint' };
    case 'passed':
      return { label: tx('已确认放行', 'Approved'), cls: 'pill-hired' };
    case 'degraded':
      return { label: tx('降级放行', 'Degraded'), cls: 'pill-probation' };
    case 'failed':
      return { label: tx('失败', 'Failed'), cls: 'pill-rejected' };
    case 'aborted':
      return { label: tx('已中止', 'Aborted'), cls: 'pill-rejected' };
    case 'skipped':
      return { label: tx('已跳过', 'Skipped'), cls: 'pill-soft' };
    default:
      return { label: tx('待启动', 'Idle'), cls: 'pill-soft' };
  }
}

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
            <strong>{tx('关键节点人工确认信息', 'Human Approval Checkpoints')}</strong>
            <span class="checkpoint-count tabular">
              {nodes.length > 0
                ? tx(`${nodes.length} 个把关点`, `${nodes.length} checkpoint${nodes.length > 1 ? 's' : ''}`)
                : tx('当前流程未设把关点', 'No checkpoints configured')}
            </span>
          </div>

          <div class="checkpoint-pipeline">
            {nodes.length === 0 ? (
              <span style="color:var(--text-muted);font-size:12px;">
                {tx(
                  '选中画布中任意专家节点，在右侧勾选「关键节点：执行后暂停等我确认」即可启用人工把关',
                  'Select any specialist node on the canvas and toggle approval gate on the right to enable human review',
                )}
              </span>
            ) : (
              nodes.map((node, idx) => {
                const sp = spMap.value.get(node.specialistId);
                const runNode: NodeRunRecord | undefined = runForThisWf?.nodes[node.id];
                const st = runNode?.status || 'idle';
                const badge = getStatusBadge(st);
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
                        {runNode?.revisionCount
                          ? tx(` · 修订×${runNode.revisionCount}`, ` · rev ×${runNode.revisionCount}`)
                          : ''}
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
