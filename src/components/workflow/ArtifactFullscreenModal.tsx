import { Button, Checkbox, Input, Modal, Segmented, Space, Tag } from 'ant-design-vue';
import { computed, defineComponent, ref } from 'vue';
import type { DagNodeConfig, NodeRunRecord, SpecialistProfile } from '../../../shared/types';
import { memoryApi } from '../../api/memoryApi';
import { workflowsApi } from '../../api/workflowsApi';
import { useGuildStore } from '../../composables/useGuildStore';
import { MarkdownView } from '../common/MarkdownView';

interface ReplyLogItem {
  id: string;
  kind: 'revise' | 'correction' | 'approve';
  text: string;
  resultNote: string;
  at: string;
}

const STATUS_META: Record<string, { label: string; color: string }> = {
  pending: { label: '待执行', color: 'default' },
  running: { label: '执行中', color: 'processing' },
  awaiting_input: { label: '待补资源', color: 'warning' },
  awaiting_approval: { label: '待审校把关', color: 'warning' },
  rejected_by_peer: { label: '返工中', color: 'warning' },
  passed: { label: '已通过', color: 'success' },
  degraded: { label: '降级', color: 'orange' },
  failed: { label: '失败', color: 'error' },
  aborted: { label: '已中止', color: 'default' },
};

export const ArtifactFullscreenModal = defineComponent({
  name: 'ArtifactFullscreenModal',
  props: {
    open: { type: Boolean, required: true },
    workflowId: { type: String, required: true },
    runId: { type: String as () => string | null, default: null },
    node: { type: Object as () => DagNodeConfig, required: true },
    specialist: { type: Object as () => SpecialistProfile | undefined, default: undefined },
    runNode: { type: Object as () => NodeRunRecord | null, default: null },
    content: { type: String, default: '' },
    handoff: { type: String, default: '' },
    isRunning: { type: Boolean, default: false },
    isAwaitingApproval: { type: Boolean, default: false },
  },
  emits: ['close', 'updated'],
  setup(props, { emit }) {
    const store = useGuildStore();
    const docSection = ref<'deliverable' | 'handoff'>('deliverable');
    const renderMode = ref<'preview' | 'source'>('preview');
    const replyText = ref('');
    const alsoSaveCorrection = ref(false);
    const busy = ref<'' | 'revise' | 'correction' | 'approve'>('');
    const replyLogs = ref<ReplyLogItem[]>([]);

    const displayedText = computed(() =>
      docSection.value === 'handoff' ? props.handoff : props.content,
    );

    function nowClock(): string {
      const d = new Date();
      const pad = (n: number) => String(n).padStart(2, '0');
      return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
    }

    function copyText() {
      if (!displayedText.value) return;
      void navigator.clipboard?.writeText(displayedText.value);
      store.showToast('已复制 Markdown 内容到剪贴板');
    }

    async function submitCorrectionOnly(noteOverride?: string) {
      const text = (noteOverride ?? replyText.value).trim();
      if (text.length < 2) {
        store.showToast('请输入具体的纠错建议');
        return;
      }
      busy.value = 'correction';
      try {
        await memoryApi.createCorrection({
          specialistId: props.node.specialistId,
          source: 'dag_node_feedback',
          sourceRefId: `${props.runId || props.workflowId}/${props.node.id}`,
          rawFeedback: text,
          contextExcerpt: (props.content || '').slice(0, 240),
        });
        await store.refreshMemory();
        replyLogs.value = [
          {
            id: `c-${Date.now()}`,
            kind: 'correction',
            text,
            resultNote: '已沉淀到该角色经验库（未重跑当前节点）',
            at: nowClock(),
          },
          ...replyLogs.value,
        ];
        if (!noteOverride) replyText.value = '';
        store.showToast('已将纠错建议沉淀至角色经验库');
      } catch (err) {
        store.showToast(`提交纠错失败：${(err as Error).message}`);
      } finally {
        busy.value = '';
      }
    }

    async function submitReplyAndRevise() {
      const text = replyText.value.trim();
      if (text.length < 2) {
        store.showToast('请输入对当前产物的回复或修订要求');
        return;
      }
      if (!props.runId) {
        store.showToast('当前节点尚无运行记录，无法修订');
        return;
      }

      busy.value = 'revise';
      try {
        if (props.isAwaitingApproval) {
          // Node is paused at checkpoint -> send back to specialist to regenerate with feedback
          await workflowsApi.submitCheckpoint(props.runId, {
            action: 'revise',
            nodeId: props.node.id,
            feedback: text,
          });
          replyLogs.value = [
            {
              id: `r-${Date.now()}`,
              kind: 'revise',
              text,
              resultNote: '已打回当前角色按你的回复重新生成（左侧将实时更新）',
              at: nowClock(),
            },
            ...replyLogs.value,
          ];
          store.showToast('已发回当前角色按回复意见重新生成');
        } else {
          // Node already finished -> AI refines deliverable according to user's reply & saves as final
          const refined = await workflowsApi.refineSummaryWithAi(props.runId, props.node.id, text);
          await workflowsApi.saveRefinedArtifact(props.runId, props.node.id, {
            finalContent: refined.finalContent,
            finalHandoff: refined.finalHandoff,
            humanEditNote: text,
          });
          replyLogs.value = [
            {
              id: `r-${Date.now()}`,
              kind: 'revise',
              text,
              resultNote: '已按你的回复修订并保存新版本（原版已留存）',
              at: nowClock(),
            },
            ...replyLogs.value,
          ];
          emit('updated', {
            content: refined.finalContent,
            handoff: refined.finalHandoff,
          });
          store.showToast('已按你的回复生成修订版并更新产物');
        }

        if (alsoSaveCorrection.value) {
          await memoryApi.createCorrection({
            specialistId: props.node.specialistId,
            source: 'dag_node_feedback',
            sourceRefId: `${props.runId}/${props.node.id}`,
            rawFeedback: text,
            contextExcerpt: (props.content || '').slice(0, 240),
          });
          await store.refreshMemory();
        }
        replyText.value = '';
      } catch (err) {
        store.showToast(`修订失败：${(err as Error).message}`);
      } finally {
        busy.value = '';
      }
    }

    async function approveFromModal() {
      if (!props.runId || !props.isAwaitingApproval) return;
      busy.value = 'approve';
      try {
        await workflowsApi.submitCheckpoint(props.runId, {
          action: 'approve',
          nodeId: props.node.id,
          feedback: replyText.value.trim() || undefined,
        });
        replyLogs.value = [
          {
            id: `a-${Date.now()}`,
            kind: 'approve',
            text: replyText.value.trim() || '审校通过',
            resultNote: '已确认放行，流程继续流转下一步',
            at: nowClock(),
          },
          ...replyLogs.value,
        ];
        replyText.value = '';
        store.showToast('已确认放行，流程进入下一阶段');
      } catch (err) {
        store.showToast(`放行失败：${(err as Error).message}`);
      } finally {
        busy.value = '';
      }
    }

    return () => {
      const sp = props.specialist;
      const statusMeta = props.runNode?.status
        ? STATUS_META[props.runNode.status] || { label: props.runNode.status, color: 'default' }
        : null;

      return (
        <Modal
          open={props.open}
          width="94vw"
          centered
          footer={null}
          destroyOnClose={false}
          wrapClassName="artifact-fullscreen-modal"
          onCancel={() => emit('close')}
          v-slots={{
            title: () => (
              <div class="afm-header">
                <div style="display:flex;align-items:center;gap:8px;min-width:0;">
                  <span class="persona-avatar sm" style={{ background: sp?.color || '#334155' }}>
                    {(sp?.personaName || sp?.name || '专').slice(0, 1)}
                  </span>
                  <strong style="font-size:15px;">{props.node.label}</strong>
                  {sp && <Tag style="margin:0;">{sp.personaName || sp.name}</Tag>}
                  {statusMeta && (
                    <Tag color={statusMeta.color} style="margin:0;">
                      {statusMeta.label}
                    </Tag>
                  )}
                  {props.runNode?.humanEdited && (
                    <Tag color="blue" style="margin:0;">
                      已修订定稿
                    </Tag>
                  )}
                </div>

                <Space size={8} style="margin-right:28px;">
                  <Segmented
                    size="small"
                    value={docSection.value}
                    onUpdate:value={(v: unknown) =>
                      (docSection.value = v as 'deliverable' | 'handoff')
                    }
                    options={[
                      { value: 'deliverable', label: '最终产物' },
                      { value: 'handoff', label: '下游交接' },
                    ]}
                  />
                  <Segmented
                    size="small"
                    value={renderMode.value}
                    onUpdate:value={(v: unknown) => (renderMode.value = v as 'preview' | 'source')}
                    options={[
                      { value: 'preview', label: 'MD 预览' },
                      { value: 'source', label: '源码' },
                    ]}
                  />
                  <Button size="small" disabled={!displayedText.value} onClick={copyText}>
                    复制 MD
                  </Button>
                </Space>
              </div>
            ),
          }}
        >
          <div class="afm-split">
            {/* Left (~68%): Full-height Markdown Preview / Source */}
            <div class="afm-doc-pane">
              {renderMode.value === 'preview' ? (
                <MarkdownView
                  content={displayedText.value}
                  streaming={props.isRunning}
                  emptyText="该节点暂无可预览的产物内容"
                />
              ) : (
                <pre class="afm-source-pre">{displayedText.value || '（暂无内容）'}</pre>
              )}
            </div>

            {/* Right (~32%): Correction & Reply Panel */}
            <div class="afm-reply-pane">
              <div class="afm-reply-head">
                <strong style="font-size:13.5px;">💬 产物纠偏与回复</strong>
                <div style="font-size:11.5px;color:var(--text-muted);margin-top:2px;">
                  边看全文边纠偏：可追问让角色按回复重新修订，或直接提纠错沉淀到角色经验库
                </div>
              </div>

              <div class="afm-reply-thread">
                {props.runNode?.humanEditNote && (
                  <div class="afm-reply-bubble is-history">
                    <div class="afm-reply-bubble-meta">
                      <Tag color="blue" style="margin:0;font-size:10.5px;">上次调优批注</Tag>
                    </div>
                    <div class="afm-reply-bubble-text">{props.runNode.humanEditNote}</div>
                  </div>
                )}

                {replyLogs.value.length === 0 ? (
                  <div class="afm-reply-empty">
                    在下方输入你对左侧产物的修改意见、补充约束或纠错建议：
                    <ul>
                      <li><strong>回复并修订</strong>：让角色基于你的回复直接修订更新一版</li>
                      <li><strong>提纠错入经验库</strong>：不重跑节点，沉淀经验让下次不再犯</li>
                    </ul>
                  </div>
                ) : (
                  replyLogs.value.map((item) => (
                    <div key={item.id} class="afm-reply-bubble">
                      <div class="afm-reply-bubble-meta">
                        <Tag
                          color={
                            item.kind === 'revise'
                              ? 'processing'
                              : item.kind === 'approve'
                                ? 'success'
                                : 'purple'
                          }
                          style="margin:0;font-size:10.5px;"
                        >
                          {item.kind === 'revise'
                            ? '追问修订'
                            : item.kind === 'approve'
                              ? '已放行'
                              : '纠错入库'}
                        </Tag>
                        <span class="tabular" style="font-size:11px;color:var(--text-muted);">
                          {item.at}
                        </span>
                      </div>
                      <div class="afm-reply-bubble-text">{item.text}</div>
                      <div class="afm-reply-bubble-res">{item.resultNote}</div>
                    </div>
                  ))
                )}
              </div>

              <div class="afm-reply-composer">
                <Input.TextArea
                  rows={4}
                  value={replyText.value}
                  placeholder="输入对当前产物的纠偏意见或追问要求…（Ctrl + Enter 回复并修订）"
                  onUpdate:value={(v: string) => (replyText.value = v)}
                  onKeydown={(e: KeyboardEvent) => {
                    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                      void submitReplyAndRevise();
                    }
                  }}
                />

                <div style="display:flex;align-items:center;justify-content:space-between;margin:8px 0;">
                  <Checkbox
                    checked={alsoSaveCorrection.value}
                    onUpdate:checked={(v: boolean) => (alsoSaveCorrection.value = v)}
                  >
                    <span style="font-size:12px;color:var(--text-secondary);">
                      修订同时沉淀到角色经验库
                    </span>
                  </Checkbox>
                </div>

                <div style="display:flex;flex-direction:column;gap:8px;">
                  <div style="display:flex;gap:8px;">
                    <Button
                      type="primary"
                      style="flex:1;"
                      loading={busy.value === 'revise'}
                      disabled={props.isRunning || !props.runId}
                      onClick={submitReplyAndRevise}
                    >
                      {props.isAwaitingApproval ? '回复并让角色重做' : '回复并修订产物'}
                    </Button>
                    <Button
                      loading={busy.value === 'correction'}
                      onClick={() => submitCorrectionOnly()}
                    >
                      仅提纠错入库
                    </Button>
                  </div>

                  {props.isAwaitingApproval && (
                    <Button
                      type="primary"
                      ghost
                      block
                      loading={busy.value === 'approve'}
                      onClick={approveFromModal}
                    >
                      ✓ 审校通过，放行下一步
                    </Button>
                  )}
                </div>
              </div>
            </div>
          </div>
        </Modal>
      );
    };
  },
});
