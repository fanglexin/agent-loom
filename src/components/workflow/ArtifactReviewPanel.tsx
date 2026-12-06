import { computed, defineComponent, ref, watch } from 'vue';
import type {
  DagNodeConfig,
  DagWorkflow,
  NodeRunRecord,
  SpecialistProfile,
  WorkflowRunRecord,
} from '../../../shared/types';
import { artifactsApi } from '../../api/artifactsApi';
import { memoryApi } from '../../api/memoryApi';
import { workflowsApi } from '../../api/workflowsApi';
import { useGuildStore } from '../../composables/useGuildStore';
import { MarkdownView } from '../common/MarkdownView';
import { ResourceRequestCard } from '../common/ResourceRequestCard';

const STATUS_LABEL: Record<string, string> = {
  pending: '待执行',
  running: '执行中',
  awaiting_input: '待补资源',
  awaiting_approval: '待审校把关',
  rejected_by_peer: '被打回返工',
  passed: '已通过',
  failed: '失败',
  degraded: '降级',
  skipped: '跳过',
  aborted: '已中止',
};

export const ArtifactReviewPanel = defineComponent({
  name: 'ArtifactReviewPanel',
  props: {
    workflow: { type: Object as () => DagWorkflow, required: true },
    node: { type: Object as () => DagNodeConfig, required: true },
    specialist: { type: Object as () => SpecialistProfile | undefined, default: undefined },
    run: { type: Object as () => WorkflowRunRecord | null, default: null },
    runNode: { type: Object as () => NodeRunRecord | null, default: null },
    fullscreen: { type: Boolean, default: false },
  },
  emits: ['save-workflow', 'remove-node', 'rerun-from-node', 'toggle-fullscreen'],
  setup(props, { emit }) {
    const store = useGuildStore();
    const settingsOpen = ref(false);
    const contentTab = ref<'deliverable' | 'handoff' | 'trace'>('deliverable');
    const editingArtifact = ref(false);

    const fullContent = ref('');
    const fullHandoff = ref('');
    const editContent = ref('');
    const editHandoff = ref('');
    const editNote = ref('');
    const approvalFeedback = ref('');
    const quickFeedback = ref('');
    const busy = ref('');

    const moduleArtifactCount = ref(0);

    const moduleKey = computed(
      () => props.node.moduleKey?.trim() || `${props.workflow.id}:${props.node.id}`,
    );

    const moduleLessonCount = computed(
      () =>
        store.lessons.value.filter(
          (l) =>
            l.moduleKey === moduleKey.value &&
            (l.tier === 'soft' || l.tier === 'promoted_hard_gate'),
        ).length,
    );

    const liveBuffer = computed(() => {
      if (!props.run) return null;
      return store.nodeStreamMap[`${props.run.id}:${props.node.id}`] || null;
    });

    async function loadFullArtifact() {
      if (!props.run || !props.runNode) {
        fullContent.value = '';
        fullHandoff.value = '';
        return;
      }
      try {
        const res = await workflowsApi.getArtifact(props.run.id, props.node.id);
        fullContent.value = res.content;
        fullHandoff.value = res.handoff;
      } catch {
        fullContent.value = props.runNode.outputPreview || '';
        fullHandoff.value = props.runNode.finalHandoff || '';
      }
    }

    async function loadModuleStats() {
      try {
        const items = await artifactsApi.list({ moduleKey: moduleKey.value, limit: 20 });
        moduleArtifactCount.value = items.length;
      } catch {
        moduleArtifactCount.value = 0;
      }
    }

    watch(
      () => [props.run?.id, props.node.id, props.runNode?.status, props.runNode?.finishedAt, props.runNode?.humanEdited],
      () => {
        void loadFullArtifact();
      },
      { immediate: true },
    );

    watch(
      () => moduleKey.value,
      () => {
        void loadModuleStats();
      },
      { immediate: true },
    );

    function startHumanRefine() {
      editContent.value = fullContent.value || props.runNode?.outputPreview || '';
      editHandoff.value = fullHandoff.value || props.runNode?.finalHandoff || '';
      editNote.value = props.runNode?.humanEditNote || '';
      editingArtifact.value = true;
    }

    async function aiDistillSummary() {
      if (!props.run || !editNote.value.trim()) {
        store.showToast('请先填写 1–2 句调优批注，再让 AI 帮你整理定稿与交接包');
        return;
      }
      busy.value = 'ai-refine';
      try {
        const res = await workflowsApi.refineSummaryWithAi(props.run.id, props.node.id, editNote.value.trim());
        editContent.value = res.finalContent;
        editHandoff.value = res.finalHandoff;
        store.showToast('✨ 已按你的批注生成调优定稿与交接包，审阅无误即可保存或放行');
      } catch (err) {
        store.showToast(`AI 整理失败：${(err as Error).message}`);
      } finally {
        busy.value = '';
      }
    }

    async function saveRefinedOnly() {
      if (!props.run) return;
      busy.value = 'save-refine';
      try {
        await workflowsApi.saveRefinedArtifact(props.run.id, props.node.id, {
          finalContent: editContent.value,
          finalHandoff: editHandoff.value,
          humanEditNote: editNote.value.trim() || '人工调优定稿',
        });
        fullContent.value = editContent.value;
        fullHandoff.value = editHandoff.value;
        editingArtifact.value = false;
        await store.refreshRuns();
        await store.refreshArtifactCounts();
        store.showToast('💾 已保存人工调优定稿（AI 原版已自动留档备份）');
      } catch (err) {
        store.showToast(`保存失败：${(err as Error).message}`);
      } finally {
        busy.value = '';
      }
    }

    async function submitCheckpoint(action: 'approve' | 'revise' | 'abort') {
      if (!props.run) return;
      if (action === 'revise' && approvalFeedback.value.trim().length < 2) {
        store.showToast('打回重做时请写明修改意见');
        return;
      }
      busy.value = action;
      try {
        await workflowsApi.submitCheckpoint(props.run.id, {
          action,
          feedback: approvalFeedback.value.trim() || undefined,
          finalContent: action === 'approve' && editingArtifact.value ? editContent.value : undefined,
          finalHandoff: action === 'approve' && editingArtifact.value ? editHandoff.value : undefined,
          humanEditNote: action === 'approve' && editingArtifact.value ? editNote.value.trim() : undefined,
        });
        editingArtifact.value = false;
        approvalFeedback.value = '';
        store.showToast(
          action === 'approve'
            ? '✅ 已放行定稿，流转至下一位专家'
            : action === 'revise'
              ? '🔄 已带意见打回当前专家重做'
              : '⏹ 已终止当前运行',
        );
      } catch (err) {
        store.showToast(`提交失败：${(err as Error).message}`);
      } finally {
        busy.value = '';
      }
    }

    async function submitResourceSupply(payload: {
      resourceResponse?: Record<string, unknown>;
      useDefaultAssumptions?: boolean;
      note?: string;
    }) {
      if (!props.run) return;
      busy.value = 'resources';
      try {
        await workflowsApi.submitCheckpoint(props.run.id, {
          action: 'provide_resources',
          resourceResponse: payload.resourceResponse,
          useDefaultAssumptions: payload.useDefaultAssumptions,
          feedback: payload.note,
        });
        store.showToast('📦 已提交资源，专家继续产出最终结果');
      } catch (err) {
        store.showToast(`提交失败：${(err as Error).message}`);
      } finally {
        busy.value = '';
      }
    }

    async function submitQuickCorrection() {
      if (quickFeedback.value.trim().length < 4) {
        store.showToast('请输入至少 4 个字符的具体纠错说明');
        return;
      }
      try {
        await memoryApi.createCorrection({
          specialistId: props.node.specialistId,
          source: 'dag_node_feedback',
          sourceRefId: `${props.run?.id || props.workflow.id}/${props.node.id}`,
          rawFeedback: quickFeedback.value.trim(),
          contextExcerpt: (fullContent.value || '').slice(0, 220),
        });
        quickFeedback.value = '';
        await store.refreshMemory();
      } catch (err) {
        store.showToast(`提交失败：${(err as Error).message}`);
      }
    }

    function copyDeliverable() {
      const text = contentTab.value === 'handoff' ? fullHandoff.value : fullContent.value;
      if (!text) return;
      void navigator.clipboard?.writeText(text);
      store.showToast('已复制 Markdown 到剪贴板');
    }

    return () => {
      const node = props.node;
      const sp = props.specialist;
      const rn = props.runNode;
      const isRunning = rn?.status === 'running';
      const isAwaitingInput = rn?.status === 'awaiting_input' && rn.pendingResourceRequest;
      const isAwaitingApproval = rn?.status === 'awaiting_approval';
      const displayedBody = isRunning && liveBuffer.value?.response
        ? liveBuffer.value.response
        : fullContent.value || rn?.outputPreview || '';

      return (
        <aside class={`artifact-review-panel ${props.fullscreen ? 'is-fullscreen' : ''}`}>
          {/* Ultra-Compact 1-Line Header (leaves 80%+ vertical space for artifact!) */}
          <div class="arp-header">
            <div style="display:flex;align-items:center;gap:8px;min-width:0;flex:1;">
              <div class="persona-avatar sm" style={{ background: sp?.color || '#334155' }}>
                {(sp?.personaName || sp?.name || '专').slice(0, 1)}
              </div>
              <div style="min-width:0;">
                <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                  <strong style="font-size:13.5px;">{node.label}</strong>
                  <span class="engine-tag">{sp?.engine || '-'}</span>
                  {rn && (
                    <span class={`pill ${rn.status === 'passed' ? 'pill-hired' : rn.status === 'failed' ? 'pill-rejected' : rn.status === 'awaiting_approval' || rn.status === 'awaiting_input' ? 'pill-checkpoint' : 'pill-soft'} tabular`}>
                      {STATUS_LABEL[rn.status] || rn.status}
                      {rn.durationMs ? ` · ${(rn.durationMs / 1000).toFixed(1)}s` : ''}
                    </span>
                  )}
                  {rn?.humanEdited && <span class="pill pill-hard">✎ 已人工调优</span>}
                </div>
              </div>
            </div>

            <div style="display:flex;align-items:center;gap:5px;flex-shrink:0;">
              <button
                class={`btn btn-sm ${node.requireApproval ? 'btn-warning' : ''}`}
                title="切换是否为关键把关节点"
                onClick={() => {
                  node.requireApproval = !node.requireApproval;
                  emit('save-workflow');
                }}
              >
                ⚑ {node.requireApproval ? '已设把关' : '设把关'}
              </button>
              <button
                class={`btn btn-sm ${settingsOpen.value ? 'btn-primary' : ''}`}
                onClick={() => (settingsOpen.value = !settingsOpen.value)}
              >
                ⚙ 设置
              </button>
              <button
                class="btn btn-sm"
                title="打开宽屏滑动抽屉单独向这位专家提问"
                onClick={() => store.openConsultDrawer(node.specialistId, props.run?.targetRepo)}
              >
                💬 单聊
              </button>
              <button
                class="btn btn-sm"
                title={props.fullscreen ? '退出放大' : '放大全屏看产物'}
                onClick={() => emit('toggle-fullscreen')}
              >
                {props.fullscreen ? '收起' : '⤢ 放大'}
              </button>
            </div>
          </div>

          {/* Collapsible Compact Node Settings (collapsed by default!) */}
          {settingsOpen.value && (
            <div class="arp-settings-drawer">
              <div class="form-grid-2">
                <label class="field-mini">
                  <span>节点名称</span>
                  <input
                    class="input"
                    value={node.label}
                    onInput={(e) => (node.label = (e.target as HTMLInputElement).value)}
                  />
                </label>
                <label class="field-mini">
                  <span>指派专家（换人自动继承本模块经验与产物）</span>
                  <select
                    class="select"
                    value={node.specialistId}
                    onChange={(e) => {
                      node.specialistId = (e.target as HTMLSelectElement).value;
                      emit('save-workflow');
                    }}
                  >
                    {store.specialists.value
                      .filter((s) => !s.isMetaInterviewer)
                      .map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.personaName || s.name} ({s.engineConfigured === false ? '待配引擎' : s.engine})
                        </option>
                      ))}
                  </select>
                </label>
                <label class="field-mini">
                  <span>责任模块标识（moduleKey，换专家共享记忆）</span>
                  <input
                    class="input"
                    value={node.moduleKey || ''}
                    placeholder={moduleKey.value}
                    onInput={(e) => (node.moduleKey = (e.target as HTMLInputElement).value)}
                  />
                </label>
                <label class="field-mini">
                  <span>互审打回最多自动返工轮次（防死循环）</span>
                  <input
                    class="input tabular"
                    type="number"
                    min={1}
                    max={5}
                    value={node.maxRejectLoops ?? 2}
                    onInput={(e) =>
                      (node.maxRejectLoops = Math.max(1, Math.min(5, Number((e.target as HTMLInputElement).value) || 2)))
                    }
                  />
                </label>
              </div>

              <div class="module-inherit-banner">
                <label class="check-row">
                  <input
                    type="checkbox"
                    checked={node.inheritModuleContext !== false}
                    onChange={(e) => (node.inheritModuleContext = (e.target as HTMLInputElement).checked)}
                  />
                  <span>
                    继承本模块历史资产：当前模块已沉淀{' '}
                    <strong>{moduleLessonCount.value} 条共享经验</strong> +{' '}
                    <strong>{moduleArtifactCount.value} 份历史产物</strong>，对当前负责人透明开放
                  </span>
                </label>
              </div>

              <div style="display:flex;gap:12px;flex-wrap:wrap;">
                <label class="check-row">
                  <input
                    type="checkbox"
                    checked={node.enabled}
                    onChange={(e) => (node.enabled = (e.target as HTMLInputElement).checked)}
                  />
                  <span>启用节点</span>
                </label>
                <label class="check-row">
                  <input
                    type="checkbox"
                    checked={Boolean(node.optional)}
                    onChange={(e) => (node.optional = (e.target as HTMLInputElement).checked)}
                  />
                  <span>允许降级不阻塞下游</span>
                </label>
              </div>

              <label class="field-mini">
                <span>节点补充指令（可选）</span>
                <textarea
                  class="textarea"
                  rows={2}
                  value={node.customInstruction || ''}
                  onInput={(e) => (node.customInstruction = (e.target as HTMLTextAreaElement).value)}
                />
              </label>

              <div style="display:flex;justify-content:space-between;gap:8px;">
                <div style="display:flex;gap:6px;">
                  <button class="btn btn-sm btn-primary" onClick={() => emit('save-workflow')}>
                    保存节点设置
                  </button>
                  <button class="btn btn-sm" onClick={() => emit('rerun-from-node', node.id)}>
                    ▶ 从此节点起执行
                  </button>
                </div>
                <button class="btn btn-sm btn-danger" onClick={() => emit('remove-node', node.id)}>
                  移除该节点
                </button>
              </div>
            </div>
          )}

          {/* Artifact Viewer Toolbar */}
          <div class="arp-subbar">
            <div style="display:flex;gap:4px;">
              <button
                class={`arp-tab ${contentTab.value === 'deliverable' ? 'active' : ''}`}
                onClick={() => (contentTab.value = 'deliverable')}
              >
                📄 最终产物（面向用户）
              </button>
              <button
                class={`arp-tab ${contentTab.value === 'handoff' ? 'active' : ''}`}
                onClick={() => (contentTab.value = 'handoff')}
              >
                🤝 下游专家交接包
              </button>
              <button
                class={`arp-tab ${contentTab.value === 'trace' ? 'active' : ''}`}
                onClick={() => (contentTab.value = 'trace')}
              >
                🧠 思考与打回记录
                {(rn?.peerRejectHistory?.length || 0) > 0 && (
                  <span class="nav-badge tabular">{rn!.peerRejectHistory!.length}</span>
                )}
              </button>
            </div>
            <div style="display:flex;gap:5px;">
              {rn && !isRunning && (
                <button
                  class={`btn btn-sm ${editingArtifact.value ? 'btn-accent' : ''}`}
                  onClick={() => (editingArtifact.value ? (editingArtifact.value = false) : startHumanRefine())}
                >
                  {editingArtifact.value ? '退出编辑' : '✏️ 人工调优定稿'}
                </button>
              )}
              <button class="btn btn-sm" onClick={copyDeliverable} disabled={!fullContent.value}>
                复制
              </button>
            </div>
          </div>

          {/* 80%+ Main Scrollable Artifact Body */}
          <div class="arp-body">
            {rn?.error && (
              <div class="arp-error-callout">
                <strong>⚠ 执行异常提示：</strong> {rn.error}
              </div>
            )}

            {isAwaitingInput && rn?.pendingResourceRequest && (
              <div style="margin-bottom:12px;">
                <ResourceRequestCard
                  request={rn.pendingResourceRequest}
                  busy={busy.value === 'resources'}
                  onSubmit={(p) => submitResourceSupply(p)}
                  onAssume={(p) => submitResourceSupply({ useDefaultAssumptions: true, note: p.note })}
                />
              </div>
            )}

            {editingArtifact.value ? (
              <div class="refine-editor-wrap">
                <div class="refine-ai-bar">
                  <input
                    class="input"
                    style="flex:1;"
                    value={editNote.value}
                    placeholder="输入调优批注（如：删掉过度设计的缓存层，明确给出 SQL 字段变更清单）"
                    onInput={(e) => (editNote.value = (e.target as HTMLInputElement).value)}
                  />
                  <button
                    class="btn btn-sm btn-accent"
                    disabled={busy.value === 'ai-refine'}
                    onClick={aiDistillSummary}
                  >
                    {busy.value === 'ai-refine' ? 'AI 整理中…' : '✨ AI 按批注整理定稿'}
                  </button>
                </div>

                <label class="field-mini">
                  <span>最终交付产物正文（Markdown，原版将自动保留为 .raw.md）</span>
                  <textarea
                    class="textarea"
                    style="min-height:240px;font-family:var(--font-mono);font-size:12px;"
                    value={editContent.value}
                    onInput={(e) => (editContent.value = (e.target as HTMLTextAreaElement).value)}
                  />
                </label>

                <label class="field-mini">
                  <span>给下一位专家的交接包（下游专家将直接据此接力）</span>
                  <textarea
                    class="textarea"
                    rows={4}
                    value={editHandoff.value}
                    onInput={(e) => (editHandoff.value = (e.target as HTMLTextAreaElement).value)}
                  />
                </label>

                <div style="display:flex;gap:8px;flex-wrap:wrap;">
                  {!isAwaitingApproval && (
                    <>
                      <button
                        class="btn btn-sm btn-primary"
                        disabled={busy.value === 'save-refine'}
                        onClick={saveRefinedOnly}
                      >
                        💾 保存定稿并留档
                      </button>
                      <button
                        class="btn btn-sm btn-success"
                        onClick={async () => {
                          await saveRefinedOnly();
                          emit('rerun-from-node', node.id);
                        }}
                      >
                        ▶ 保存并基于此定稿续跑下游
                      </button>
                    </>
                  )}
                </div>
              </div>
            ) : contentTab.value === 'deliverable' ? (
              <>
                {!rn && sp?.outputContract && (
                  <div class="contract-preview-card">
                    <div class="section-label">本专家目标结果契约（尚未执行）</div>
                    <div>
                      <strong>给用户看：</strong>
                      {sp.outputContract.userGoal}
                    </div>
                    <div style="margin-top:4px;">
                      <strong>给下位专家：</strong>
                      {sp.outputContract.nextSpecialistGoal}
                    </div>
                  </div>
                )}
                <MarkdownView
                  content={displayedBody}
                  streaming={isRunning}
                  variant="answer"
                  emptyText="该节点尚未执行。点击左侧画布的「📌 需求输入起点」填写需求并启动流程即可看到完整产物。"
                />
              </>
            ) : contentTab.value === 'handoff' ? (
              <MarkdownView
                content={fullHandoff.value || rn?.finalHandoff || ''}
                variant="answer"
                emptyText="暂无下游交接摘要（执行完成后自动生成，也可点击「✏️ 人工调优定稿」自定义交接包）"
              />
            ) : (
              <div style="display:flex;flex-direction:column;gap:12px;">
                {(rn?.peerRejectHistory || []).length > 0 && (
                  <div class="peer-reject-box">
                    <div class="section-label" style="color:var(--danger);">
                      ↩ 专家互审打回记录（共 {rn!.peerRejectHistory!.length} 次）
                    </div>
                    {rn!.peerRejectHistory!.map((entry, idx) => (
                      <div key={idx} class="peer-reject-item">
                        <div>
                          <strong>第 {entry.round} 轮 · 来自「{entry.fromLabel}」</strong>：{entry.reason}
                        </div>
                        <ul style="margin:4px 0 0;padding-left:18px;font-size:12px;">
                          {entry.requiredFixes.map((f, i) => (
                            <li key={i}>{f}</li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                )}
                <MarkdownView
                  content={liveBuffer.value?.thinking || ''}
                  streaming={isRunning}
                  variant="thinking"
                  emptyText="（无实时思考流记录）"
                />
              </div>
            )}
          </div>

          {/* Inline Approval / Arbitration Bar right below full artifact */}
          {isAwaitingApproval && (
            <div class="arp-approval-footer">
              {rn?.humanFeedback && (
                <div style="font-size:12px;color:#92400e;margin-bottom:6px;font-weight:550;">
                  {rn.humanFeedback}
                </div>
              )}
              <div style="display:flex;gap:6px;margin-bottom:8px;">
                <input
                  class="input"
                  value={approvalFeedback.value}
                  placeholder="可选补充指示；如需打回重做请填写具体修改意见…"
                  onInput={(e) => (approvalFeedback.value = (e.target as HTMLInputElement).value)}
                />
              </div>
              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                <button
                  class="btn btn-sm btn-success"
                  disabled={Boolean(busy.value)}
                  onClick={() => submitCheckpoint('approve')}
                >
                  ✅ {editingArtifact.value ? '以调优定稿放行，流转下一步' : '审校通过，流转下一步'}
                </button>
                <button
                  class="btn btn-sm btn-warning"
                  disabled={Boolean(busy.value)}
                  onClick={() => submitCheckpoint('revise')}
                >
                  🔄 打回重做
                </button>
                <button
                  class="btn btn-sm btn-danger"
                  disabled={Boolean(busy.value)}
                  onClick={() => submitCheckpoint('abort')}
                >
                  ⏹ 终止
                </button>
              </div>
            </div>
          )}

          {/* Compact 1-Line Quick Correction Footer */}
          {!isAwaitingApproval && (
            <div class="arp-quick-feedback">
              <input
                class="input"
                value={quickFeedback.value}
                placeholder="💬 发现产物偏差？记一句纠偏（先总结优化，绝不私自注入）"
                onInput={(e) => (quickFeedback.value = (e.target as HTMLInputElement).value)}
                onKeydown={(e) => {
                  if (e.key === 'Enter') void submitQuickCorrection();
                }}
              />
              <button class="btn btn-sm btn-warning" onClick={submitQuickCorrection}>
                纠偏
              </button>
            </div>
          )}
        </aside>
      );
    };
  },
});
