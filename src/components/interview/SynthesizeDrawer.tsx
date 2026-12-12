import { defineComponent, reactive, ref, watch } from 'vue';
import type { EngineType, SpecialistProfile, SynthesizePreview } from '../../../shared/types';
import { specialistsApi } from '../../api/specialistsApi';
import { useGuildStore } from '../../composables/useGuildStore';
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
        store.showToast('请先在面试历史中勾选至少 1 条记录');
        return;
      }
      busy.value = 'preview';
      try {
        const res = await synthTimer.run(
          dryRun ? '快速结构化融合预览' : 'AI 总结优化预览',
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
        commitForm.specialtyTagsText = res.recommendedSpecialtyTags.join('，');
        commitForm.systemPrompt = res.nextSystemPrompt;
        commitForm.saveDraftLesson = Boolean(res.suggestedDraftLesson);
      } catch (err) {
        if ((err as Error).name === 'AbortError') {
          store.showToast('已取消融合预览');
        } else {
          store.showToast(`AI 融合预览失败：${(err as Error).message}`);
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
          `✨ 已孵化「${res.specialist.personaName || res.specialist.name}」${res.workflow ? `并加入流程「${res.workflow.name}」` : ''}${res.draftLesson ? '（不满意点已存为草案，暂未注入）' : ''}`,
          4500,
        );
        emit('committed', res);
      } catch (err) {
        store.showToast(`落库失败：${(err as Error).message}`);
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
                  ✨ 面试融合 / 定向优化孵化下一代（已选 {props.selectedAttemptIds.length} 条记录）
                </div>
                <div class="drawer-sub">
                  单条记录可定向修补不满意点；多条记录可跨引擎/跨角色融合优点，审阅后一键入编指定流程
                </div>
              </div>
              <button class="btn btn-sm" onClick={() => emit('close')}>
                关闭
              </button>
            </div>

            <div class="drawer-body" style="display:flex;flex-direction:column;gap:12px;">
              <label class="field-mini">
                <span>写下你的融合 / 改进诉求（满意哪里、哪里不满意要改什么）</span>
                <textarea
                  class="textarea"
                  rows={3}
                  value={instruction.value}
                  placeholder="例如：保留方案 A 的整体分层和落地清晰度，吸收方案 B 的并发锁与边界挑刺，去掉废话并强制给出量化回滚表"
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
                    ? `AI 总结中… ${(synthTimer.elapsedMs.value / 1000).toFixed(1)}s`
                    : '✨ AI 总结优化预览'}
                </button>
                <button class="btn" disabled={busy.value === 'preview'} onClick={() => runPreview(true)}>
                  ⚡ 快速结构化预览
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
                    <div class="section-label">融合与优化摘要</div>
                    <p style="margin:0 0 6px;">{preview.value.summary}</p>
                    <div style="font-size:12px;color:var(--success);">
                      保留亮点：{preview.value.keptStrengths.join('；')}
                    </div>
                    <div style="font-size:12px;color:var(--warning);margin-top:3px;">
                      修补短板：{preview.value.fixedWeaknesses.join('；')}
                    </div>
                  </div>

                  <div class="form-grid-2">
                    <label class="field-mini">
                      <span>落位方式</span>
                      <select
                        class="select"
                        value={commitForm.mode}
                        onChange={(e) => (commitForm.mode = (e.target as HTMLSelectElement).value as any)}
                      >
                        <option value="upgrade_in_place">原地升级当前角色至 v+1</option>
                        <option value="create_new">孵化为全新独立角色（新老并存）</option>
                      </select>
                    </label>
                    <label class="field-mini">
                      <span>挂载引擎</span>
                      <select
                        class="select"
                        value={commitForm.engine}
                        onChange={(e) => (commitForm.engine = (e.target as HTMLSelectElement).value as EngineType)}
                      >
                        <option value="primary">
                          ★ 跟随主 Agent{store.primaryEngine.value ? ` (${store.primaryEngine.value.displayName})` : ''}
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
                      <span>新一代花名（可随时修改）</span>
                      <input
                        class="input"
                        value={commitForm.personaName}
                        onInput={(e) => (commitForm.personaName = (e.target as HTMLInputElement).value)}
                      />
                    </label>
                    <label class="field-mini">
                      <span>专长标签（逗号分隔）</span>
                      <input
                        class="input"
                        value={commitForm.specialtyTagsText}
                        onInput={(e) => (commitForm.specialtyTagsText = (e.target as HTMLInputElement).value)}
                      />
                    </label>
                  </div>

                  <label class="field-mini">
                    <span>新一代 System Prompt（可直接微调）</span>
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
                      <span>🚀 落库后立即加入指定任务流程</span>
                    </label>
                    {commitForm.addToWorkflow && (
                      <div class="form-grid-2" style="margin-top:8px;">
                        <label class="field-mini">
                          <span>目标任务流程</span>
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
                          <span>接在哪个节点后（可选）</span>
                          <select
                            class="select"
                            value={commitForm.afterNodeId}
                            onChange={(e) => (commitForm.afterNodeId = (e.target as HTMLSelectElement).value)}
                          >
                            <option value="">追加至画布末尾</option>
                            {(targetWf?.nodes || []).map((n) => (
                              <option key={n.id} value={n.id}>
                                接在「{n.label}」之后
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
                          <span>设为「⚑ 关键把关节点」（执行后暂停等你审校调优）</span>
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
                        📝 将本次改进点存为「待决定草案（draft）」（绝不自动注入 Prompt）
                      </span>
                    </label>
                  )}
                </>
              )}
            </div>

            <div class="drawer-footer" style="display:flex;justify-content:flex-end;gap:8px;">
              <button class="btn" onClick={() => emit('close')}>
                取消
              </button>
              <button
                class="btn btn-primary"
                disabled={!preview.value || busy.value === 'commit'}
                onClick={handleCommit}
              >
                {busy.value === 'commit' ? '提交中…' : '✅ 确认孵化并落位'}
              </button>
            </div>
          </aside>
        </div>
      );
    };
  },
});
