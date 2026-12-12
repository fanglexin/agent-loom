import { defineComponent, reactive, ref, watch } from 'vue';
import type { EngineType, SpecialistProfile, SynthesizePreview } from '../../../shared/types';
import { specialistsApi } from '../../api/specialistsApi';
import { useGuildStore } from '../../composables/useGuildStore';
import { t, tx } from '../../i18n';
import { AgentLoadingBanner, useAgentTaskTimer } from '../common/AgentLoadingBanner';

export const SynthesizeDrawer = defineComponent({
  name: 'SynthesizeDrawer',
  props: {
    open: { type: Boolean, required: true },
    primarySpecialist: { type: Object as () => SpecialistProfile | null, default: null },
    selectedAttemptIds: { type: Array as () => string[], required: true },
  },
  emits: ['close', 'committed'],
  setup(props, { emit }) {
    const store = useGuildStore();
    const instruction = ref('');
    const preview = ref<SynthesizePreview | null>(null);
    const busy = ref('');
    const synthTimer = useAgentTaskTimer();

    const commitForm = reactive({
      mode: 'upgrade_in_place' as 'upgrade_in_place' | 'create_new',
      personaName: '',
      name: '',
      engine: 'primary' as EngineType,
      specialtyTagsText: '',
      systemPrompt: '',
      addToWorkflow: true,
      workflowId: '',
      afterNodeId: '',
      requireApproval: true,
      moduleKey: '',
      saveDraftLesson: false,
    });

    watch(
      () => props.open,
      (isOpen) => {
        if (!isOpen) return;
        preview.value = null;
        instruction.value = '';
        commitForm.workflowId = store.workflows.value[0]?.id || '';
        commitForm.afterNodeId = '';
      },
    );

    async function runPreview(dryRun = false) {
      if (props.selectedAttemptIds.length === 0) {
        store.showToast(tx('请先在面试历史中勾选至少 1 条记录', 'Select at least 1 attempt from history first'));
        return;
      }
      busy.value = 'preview';
      try {
        const res = await synthTimer.run(
          dryRun
            ? tx('快速结构化融合预览', 'Quick structured synthesis preview')
            : tx('AI 总结优化预览', 'AI synthesis preview'),
          (signal) =>
            specialistsApi.synthesizePreview(
              {
                sourceAttemptIds: props.selectedAttemptIds,
                instruction: instruction.value.trim(),
                dryRun,
              },
              signal,
            ),
        );
        preview.value = res;
        commitForm.personaName = res.recommendedPersonaName;
        commitForm.name = res.recommendedName;
        commitForm.engine = res.recommendedEngine;
        commitForm.specialtyTagsText = res.recommendedSpecialtyTags.join(tx('，', ', '));
        commitForm.systemPrompt = res.nextSystemPrompt;
        commitForm.saveDraftLesson = Boolean(res.suggestedDraftLesson);
      } catch (err) {
        if ((err as Error).name === 'AbortError') {
          store.showToast(tx('已取消融合预览', 'Synthesis preview cancelled'));
        } else {
          store.showToast(
            tx(`AI 融合预览失败：${(err as Error).message}`, `AI synthesis preview failed: ${(err as Error).message}`),
          );
        }
      } finally {
        busy.value = '';
      }
    }

    async function handleCommit() {
      if (!preview.value || !props.primarySpecialist) return;
      busy.value = 'commit';
      try {
        const res = await specialistsApi.synthesizeCommit({
          mode: commitForm.mode,
          targetSpecialistId: props.primarySpecialist.id,
          sourceAttemptIds: preview.value.sourceAttemptIds,
          personaName: commitForm.personaName.trim(),
          name: commitForm.name.trim(),
          engine: commitForm.engine,
          specialtyTags: commitForm.specialtyTagsText
            .split(/[,，、|]/)
            .map((s) => s.trim())
            .filter(Boolean),
          systemPrompt: commitForm.systemPrompt,
          outputContract: preview.value.recommendedOutputContract,
          summary: preview.value.summary,
          addToWorkflow:
            commitForm.addToWorkflow && commitForm.workflowId
              ? {
                  workflowId: commitForm.workflowId,
                  afterNodeId: commitForm.afterNodeId || undefined,
                  moduleKey: commitForm.moduleKey.trim() || undefined,
                  requireApproval: commitForm.requireApproval,
                }
              : undefined,
          saveDraftLesson:
            commitForm.saveDraftLesson && preview.value.suggestedDraftLesson
              ? preview.value.suggestedDraftLesson
              : undefined,
        });
        await Promise.all([
          store.refreshSpecialists(),
          store.refreshWorkflows(),
          store.refreshMemory(),
          store.refreshStorage(),
        ]);
        store.showToast(
          tx(
            `✨ 已孵化「${res.specialist.personaName || res.specialist.name}」${res.workflow ? `并加入流程「${res.workflow.name}」` : ''}${res.draftLesson ? '（不满意点已存为草案，暂未注入）' : ''}`,
            `✨ Synthesized "${res.specialist.personaName || res.specialist.name}"${res.workflow ? ` and added to workflow "${res.workflow.name}"` : ''}${res.draftLesson ? ' (gaps saved as draft, not injected)' : ''}`,
          ),
          4500,
        );
        emit('committed', res);
      } catch (err) {
        store.showToast(tx(`落库失败：${(err as Error).message}`, `Commit failed: ${(err as Error).message}`));
      } finally {
        busy.value = '';
      }
    }

    return () => {
      if (!props.open) return null;
      const targetWf = store.workflows.value.find((w) => w.id === commitForm.workflowId);

      return (
        <div
          class="drawer-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) emit('close');
          }}
        >
          <aside class="drawer-panel" style="width:min(680px, 95vw);">
            <div class="drawer-header">
              <div>
                <div class="drawer-title">
                  {tx(
                    `✨ 面试融合 / 定向优化孵化下一代（已选 ${props.selectedAttemptIds.length} 条记录）`,
                    `✨ Interview Synthesis / Next-Gen Evolution (${props.selectedAttemptIds.length} selected)`,
                  )}
                </div>
                <div class="drawer-sub">
                  {tx(
                    '单条记录可定向修补不满意点；多条记录可跨引擎/跨角色融合优点，审阅后一键入编指定流程',
                    'Fix specific gaps from a single attempt, or blend strengths across engines/roles and enroll directly into a workflow',
                  )}
                </div>
              </div>
              <button class="btn btn-sm" onClick={() => emit('close')}>
                {t('common.close')}
              </button>
            </div>

            <div class="drawer-body" style="display:flex;flex-direction:column;gap:12px;">
              <label class="field-mini">
                <span>
                  {tx(
                    '写下你的融合 / 改进诉求（满意哪里、哪里不满意要改什么）',
                    'Synthesis / Improvement Goals (what to keep, what to fix)',
                  )}
                </span>
                <textarea
                  class="textarea"
                  rows={3}
                  value={instruction.value}
                  placeholder={tx(
                    '例如：保留方案 A 的整体分层和落地清晰度，吸收方案 B 的并发锁与边界挑刺，去掉废话并强制给出量化回滚表',
                    'e.g., Keep Plan A’s layering and clarity, adopt Plan B’s concurrency locking and edge-case checks, remove fluff, and require a rollback matrix',
                  )}
                  onInput={(e) => (instruction.value = (e.target as HTMLTextAreaElement).value)}
                />
              </label>

              <div style="display:flex;gap:8px;">
                <button
                  class="btn btn-primary"
                  disabled={busy.value === 'preview'}
                  onClick={() => runPreview(false)}
                >
                  {busy.value === 'preview'
                    ? tx(
                        `AI 总结中… ${(synthTimer.elapsedMs.value / 1000).toFixed(1)}s`,
                        `Synthesizing… ${(synthTimer.elapsedMs.value / 1000).toFixed(1)}s`,
                      )
                    : tx('✨ AI 总结优化预览', '✨ AI Synthesis Preview')}
                </button>
                <button class="btn" disabled={busy.value === 'preview'} onClick={() => runPreview(true)}>
                  {tx('⚡ 快速结构化预览', '⚡ Quick Structured Preview')}
                </button>
              </div>

              <AgentLoadingBanner
                active={synthTimer.active.value}
                label={synthTimer.activeLabel.value}
                elapsedMs={synthTimer.elapsedMs.value}
                lastRecord={synthTimer.lastRecord.value}
                history={synthTimer.history.value}
                variant="inline"
                onCancel={synthTimer.cancel}
              />

              {preview.value && (
                <>
                  <div class="contract-preview-card">
                    <div class="section-label">{tx('融合与优化摘要', 'Synthesis Summary')}</div>
                    <p style="margin:0 0 6px;">{preview.value.summary}</p>
                    <div style="font-size:12px;color:var(--success);">
                      {tx(
                        `保留亮点：${preview.value.keptStrengths.join('；')}`,
                        `Strengths Kept: ${preview.value.keptStrengths.join('; ')}`,
                      )}
                    </div>
                    <div style="font-size:12px;color:var(--warning);margin-top:3px;">
                      {tx(
                        `修补短板：${preview.value.fixedWeaknesses.join('；')}`,
                        `Weaknesses Fixed: ${preview.value.fixedWeaknesses.join('; ')}`,
                      )}
                    </div>
                  </div>

                  <div class="form-grid-2">
                    <label class="field-mini">
                      <span>{tx('落位方式', 'Deployment Mode')}</span>
                      <select
                        class="select"
                        value={commitForm.mode}
                        onChange={(e) => (commitForm.mode = (e.target as HTMLSelectElement).value as any)}
                      >
                        <option value="upgrade_in_place">
                          {tx('原地升级当前角色至 v+1', 'Upgrade current role in-place (v+1)')}
                        </option>
                        <option value="create_new">
                          {tx('孵化为全新独立角色（新老并存）', 'Spawn as a new standalone role')}
                        </option>
                      </select>
                    </label>
                    <label class="field-mini">
                      <span>{tx('挂载引擎', 'Engine')}</span>
                      <select
                        class="select"
                        value={commitForm.engine}
                        onChange={(e) => (commitForm.engine = (e.target as HTMLSelectElement).value as EngineType)}
                      >
                        <option value="primary">
                          ★ {t('common.followPrimary')}
                          {store.primaryEngine.value ? ` (${store.primaryEngine.value.displayName})` : ''}
                        </option>
                        {store.configurableEngines.value.map((eng) => (
                          <option key={eng.engine} value={eng.engine}>
                            {eng.available ? '● ' : '○ '}
                            {eng.displayName}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label class="field-mini">
                      <span>{tx('新一代角色名称（可随时修改）', 'Next-Gen Role Name')}</span>
                      <input
                        class="input"
                        value={commitForm.personaName}
                        onInput={(e) => (commitForm.personaName = (e.target as HTMLInputElement).value)}
                      />
                    </label>
                    <label class="field-mini">
                      <span>{tx('专长标签（逗号分隔）', 'Specialty Tags (comma-separated)')}</span>
                      <input
                        class="input"
                        value={commitForm.specialtyTagsText}
                        onInput={(e) => (commitForm.specialtyTagsText = (e.target as HTMLInputElement).value)}
                      />
                    </label>
                  </div>

                  <label class="field-mini">
                    <span>{tx('新一代 System Prompt（可直接微调）', 'Next-Gen System Prompt (editable)')}</span>
                    <textarea
                      class="textarea"
                      rows={6}
                      value={commitForm.systemPrompt}
                      onInput={(e) => (commitForm.systemPrompt = (e.target as HTMLTextAreaElement).value)}
                    />
                  </label>

                  {/* Optional: Immediately join a workflow */}
                  <div class="hard-gate-toggle-box">
                    <label class="check-row" style="font-weight:600;">
                      <input
                        type="checkbox"
                        checked={commitForm.addToWorkflow}
                        onChange={(e) => (commitForm.addToWorkflow = (e.target as HTMLInputElement).checked)}
                      />
                      <span>{tx('🚀 落库后立即加入指定任务流程', '🚀 Enroll into a workflow immediately after commit')}</span>
                    </label>
                    {commitForm.addToWorkflow && (
                      <div class="form-grid-2" style="margin-top:8px;">
                        <label class="field-mini">
                          <span>{tx('目标任务流程', 'Target Workflow')}</span>
                          <select
                            class="select"
                            value={commitForm.workflowId}
                            onChange={(e) => (commitForm.workflowId = (e.target as HTMLSelectElement).value)}
                          >
                            {store.workflows.value.map((w) => (
                              <option key={w.id} value={w.id}>
                                {w.name}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label class="field-mini">
                          <span>{tx('接在哪个节点后（可选）', 'Insert After Node (Optional)')}</span>
                          <select
                            class="select"
                            value={commitForm.afterNodeId}
                            onChange={(e) => (commitForm.afterNodeId = (e.target as HTMLSelectElement).value)}
                          >
                            <option value="">{tx('追加至画布末尾', 'Append to end of canvas')}</option>
                            {(targetWf?.nodes || []).map((n) => (
                              <option key={n.id} value={n.id}>
                                {tx(`接在「${n.label}」之后`, `After "${n.label}"`)}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label class="check-row" style="grid-column:1 / -1;">
                          <input
                            type="checkbox"
                            checked={commitForm.requireApproval}
                            onChange={(e) =>
                              (commitForm.requireApproval = (e.target as HTMLInputElement).checked)
                            }
                          />
                          <span>
                            {tx(
                              '设为「⚑ 关键把关节点」（执行后暂停等你审校调优）',
                              'Mark as "⚑ Approval Gate" (pause after run for your review)',
                            )}
                          </span>
                        </label>
                      </div>
                    )}
                  </div>

                  {preview.value.suggestedDraftLesson && (
                    <label class="check-row">
                      <input
                        type="checkbox"
                        checked={commitForm.saveDraftLesson}
                        onChange={(e) => (commitForm.saveDraftLesson = (e.target as HTMLInputElement).checked)}
                      />
                      <span>
                        {tx(
                          '📝 将本次改进点存为「待决定草案（draft）」（绝不自动注入 Prompt）',
                          '📝 Save improvement points as a draft lesson (never auto-injected into prompt)',
                        )}
                      </span>
                    </label>
                  )}
                </>
              )}
            </div>

            <div class="drawer-footer" style="display:flex;justify-content:flex-end;gap:8px;">
              <button class="btn" onClick={() => emit('close')}>
                {t('common.cancel')}
              </button>
              <button
                class="btn btn-primary"
                disabled={!preview.value || busy.value === 'commit'}
                onClick={handleCommit}
              >
                {busy.value === 'commit' ? t('common.submitting') : tx('✅ 确认孵化并落位', '✅ Confirm & Deploy')}
              </button>
            </div>
          </aside>
        </div>
      );
    };
  },
});
