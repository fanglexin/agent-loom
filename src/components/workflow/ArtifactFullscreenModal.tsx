import { Button, Checkbox, Input, Modal, Segmented, Space, Tag } from 'ant-design-vue';
import { computed, defineComponent, ref } from 'vue';
import type { DagNodeConfig, NodeRunRecord, SpecialistProfile } from '../../../shared/types';
import { memoryApi } from '../../api/memoryApi';
import { workflowsApi } from '../../api/workflowsApi';
import { useGuildStore } from '../../composables/useGuildStore';
import { tx } from '../../i18n';
import { MarkdownView } from '../common/MarkdownView';

interface ReplyLogItem {
  id: string;
  kind: 'revise' | 'correction' | 'approve';
  text: string;
  resultNote: string;
  at: string;
}

function getStatusMeta(status: string): { label: string; color: string } {
  switch (status) {
    case 'pending':
      return { label: tx('待执行', 'Pending'), color: 'default' };
    case 'running':
      return { label: tx('执行中', 'Running'), color: 'processing' };
    case 'awaiting_input':
      return { label: tx('待补资源', 'Needs Input'), color: 'warning' };
    case 'awaiting_approval':
      return { label: tx('待审校把关', 'Awaiting Approval'), color: 'warning' };
    case 'rejected_by_peer':
      return { label: tx('返工中', 'Reworking'), color: 'warning' };
    case 'passed':
      return { label: tx('已通过', 'Passed'), color: 'success' };
    case 'degraded':
      return { label: tx('降级', 'Degraded'), color: 'orange' };
    case 'failed':
      return { label: tx('失败', 'Failed'), color: 'error' };
    case 'aborted':
      return { label: tx('已中止', 'Aborted'), color: 'default' };
    default:
      return { label: status, color: 'default' };
  }
}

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
      store.showToast(tx('已复制 Markdown 内容到剪贴板', 'Markdown copied to clipboard'));
    }

    async function submitCorrectionOnly(noteOverride?: string) {
      const text = (noteOverride ?? replyText.value).trim();
      if (text.length < 2) {
        store.showToast(tx('请输入具体的纠错建议', 'Please enter specific correction feedback'));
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
            resultNote: tx(
              '已沉淀到该角色经验库（未重跑当前节点）',
              'Saved to this role’s evolution log (node not re-run)',
            ),
            at: nowClock(),
          },
          ...replyLogs.value,
        ];
        if (!noteOverride) replyText.value = '';
        store.showToast(tx('已将纠错建议沉淀至角色经验库', 'Correction saved to role experience library'));
      } catch (err) {
        store.showToast(tx(`提交纠错失败：${(err as Error).message}`, `Failed to submit correction: ${(err as Error).message}`));
      } finally {
        busy.value = '';
      }
    }

    async function submitReplyAndRevise() {
      const text = replyText.value.trim();
      if (text.length < 2) {
        store.showToast(tx('请输入对当前产物的回复或修订要求', 'Please enter your reply or revision instructions'));
        return;
      }
      if (!props.runId) {
        store.showToast(tx('当前节点尚无运行记录，无法修订', 'No run record for this node yet; cannot revise'));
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
              resultNote: tx(
                '已打回当前角色按你的回复重新生成（左侧将实时更新）',
                'Sent back to specialist to regenerate with your feedback (updates live on left)',
              ),
              at: nowClock(),
            },
            ...replyLogs.value,
          ];
          store.showToast(tx('已发回当前角色按回复意见重新生成', 'Sent back to specialist for regeneration'));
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
              resultNote: tx(
                '已按你的回复修订并保存新版本（原版已留存）',
                'Revised and saved new version based on your reply (original archived)',
              ),
              at: nowClock(),
            },
            ...replyLogs.value,
          ];
          emit('updated', {
            content: refined.finalContent,
            handoff: refined.finalHandoff,
          });
          store.showToast(tx('已按你的回复生成修订版并更新产物', 'Revised artifact generated and saved'));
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
        store.showToast(tx(`修订失败：${(err as Error).message}`, `Revision failed: ${(err as Error).message}`));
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
            text: replyText.value.trim() || tx('审校通过', 'Approved'),
            resultNote: tx('已确认放行，流程继续流转下一步', 'Approved; workflow continuing to next step'),
            at: nowClock(),
          },
          ...replyLogs.value,
        ];
        replyText.value = '';
        store.showToast(tx('已确认放行，流程进入下一阶段', 'Approved; proceeding to next stage'));
      } catch (err) {
        store.showToast(tx(`放行失败：${(err as Error).message}`, `Approval failed: ${(err as Error).message}`));
      } finally {
        busy.value = '';
      }
    }

    return () => {
      const sp = props.specialist;
      const statusMeta = props.runNode?.status ? getStatusMeta(props.runNode.status) : null;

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
                    {(sp?.personaName || sp?.name || tx('专', 'A')).slice(0, 1)}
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
                      {tx('已修订定稿', 'Human Edited')}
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
                      { value: 'deliverable', label: tx('最终产物', 'Deliverable') },
                      { value: 'handoff', label: tx('下游交接', 'Handoff') },
                    ]}
                  />
                  <Segmented
                    size="small"
                    value={renderMode.value}
                    onUpdate:value={(v: unknown) => (renderMode.value = v as 'preview' | 'source')}
                    options={[
                      { value: 'preview', label: tx('MD 预览', 'Preview') },
                      { value: 'source', label: tx('源码', 'Source') },
                    ]}
                  />
                  <Button size="small" disabled={!displayedText.value} onClick={copyText}>
                    {tx('复制 MD', 'Copy MD')}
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
                  emptyText={tx('该节点暂无可预览的产物内容', 'No artifact content available for preview')}
                />
              ) : (
                <pre class="afm-source-pre">{displayedText.value || tx('（暂无内容）', '(No content)')}</pre>
              )}
            </div>

            {/* Right (~32%): Correction & Reply Panel */}
            <div class="afm-reply-pane">
              <div class="afm-reply-head">
                <strong style="font-size:13.5px;">{tx('💬 产物纠偏与回复', '💬 Artifact Feedback & Reply')}</strong>
                <div style="font-size:11.5px;color:var(--text-muted);margin-top:2px;">
                  {tx(
                    '边看全文边纠偏：可追问让角色按回复重新修订，或直接提纠错沉淀到角色经验库',
                    'Review while refining: reply to have the role revise the artifact, or log feedback to its experience library',
                  )}
                </div>
              </div>

              <div class="afm-reply-thread">
                {props.runNode?.humanEditNote && (
                  <div class="afm-reply-bubble is-history">
                    <div class="afm-reply-bubble-meta">
                      <Tag color="blue" style="margin:0;font-size:10.5px;">{tx('上次调优批注', 'Last Edit Note')}</Tag>
                    </div>
                    <div class="afm-reply-bubble-text">{props.runNode.humanEditNote}</div>
                  </div>
                )}

                {replyLogs.value.length === 0 ? (
                  <div class="afm-reply-empty">
                    {tx('在下方输入你对左侧产物的修改意见、补充约束或纠错建议：', 'Enter revision notes, extra constraints, or corrections below:')}
                    <ul>
                      <li>
                        <strong>{tx('回复并修订', 'Reply & Revise')}</strong>
                        {tx('：让角色基于你的回复直接修订更新一版', ': ask the role to produce a revised version')}
                      </li>
                      <li>
                        <strong>{tx('提纠错入经验库', 'Log Feedback Only')}</strong>
                        {tx('：不重跑节点，沉淀经验让下次不再犯', ': record the lesson without re-running this node')}
                      </li>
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
                            ? tx('追问修订', 'Revised')
                            : item.kind === 'approve'
                              ? tx('已放行', 'Approved')
                              : tx('纠错入库', 'Logged')}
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
                  placeholder={tx(
                    '输入对当前产物的纠偏意见或追问要求…（Ctrl + Enter 回复并修订）',
                    'Enter feedback or revision instructions… (Ctrl+Enter to reply & revise)',
                  )}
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
                      {tx('修订同时沉淀到角色经验库', 'Also save feedback to role experience library')}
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
                      {props.isAwaitingApproval
                        ? tx('回复并让角色重做', 'Reply & Redo')
                        : tx('回复并修订产物', 'Reply & Revise')}
                    </Button>
                    <Button
                      loading={busy.value === 'correction'}
                      onClick={() => submitCorrectionOnly()}
                    >
                      {tx('仅提纠错入库', 'Log Feedback Only')}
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
                      {tx('✓ 审校通过，放行下一步', '✓ Approve & Continue')}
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
