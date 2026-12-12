import { defineComponent } from 'vue';
import { useCorrectionFlow } from '../../composables/useCorrectionFlow';
import { useGuildStore } from '../../composables/useGuildStore';
import { t, tx } from '../../i18n';

export const CorrectionRefineBar = defineComponent({
  name: 'CorrectionRefineBar',
  setup() {
    const store = useGuildStore();
    const flow = useCorrectionFlow();

    return () => {
      const reminder = store.latestReminder.value;
      const spName = (id: string) => {
        const sp = store.specialists.value.find((s) => s.id === id);
        return sp?.personaName || sp?.name || id;
      };

      return (
        <>
          {/* Stage 1: Lightweight non-blocking reminder toast-bar */}
          {reminder && !flow.refineOpen.value && (
            <div class="correction-reminder-bar" role="status">
              <div class="cr-head">
                <span class="pill pill-checkpoint">
                  {tx('💡 检测到人工纠偏', '💡 Correction feedback detected')}
                </span>
                <span style="font-size:12px;color:var(--text-secondary);">
                  {tx('针对 ', 'For ')}
                  <strong>{spName(reminder.specialistId)}</strong>
                  {tx(' · 暂未注入任何 Prompt', ' · Not injected into any prompt yet')}
                </span>
              </div>
              <div class="cr-quote">“{reminder.rawFeedback.slice(0, 120)}”</div>
              <div class="cr-actions">
                <button
                  class="btn btn-sm btn-primary"
                  onClick={() => flow.openRefineForCorrection(reminder)}
                >
                  {tx('✨ 立即总结优化', '✨ Summarize Now')}
                </button>
                <button class="btn btn-sm" onClick={() => flow.keepInInbox()}>
                  {tx('📥 放入待整理收件箱', '📥 Save to Inbox')}
                </button>
                <button
                  class="btn btn-sm"
                  style="color:var(--text-muted);"
                  onClick={() => flow.dismissCorrection(reminder)}
                >
                  {tx('忽略', 'Dismiss')}
                </button>
              </div>
            </div>
          )}

          {/* Stage 2 & 3: Structured Summarize -> Explicit Injection Decision Drawer */}
          {flow.refineOpen.value && flow.currentCorrection.value && (
            <div
              class="drawer-backdrop"
              onClick={(e) => {
                if (e.target === e.currentTarget) flow.refineOpen.value = false;
              }}
            >
              <aside class="drawer-panel">
                <div class="drawer-header">
                  <div>
                    <div class="drawer-title">
                      {tx('先总结优化，再决定是否注入', 'Summarize First, Then Decide Injection')}
                    </div>
                    <div class="drawer-sub">
                      {tx(
                        `目标专家：${spName(flow.draftForm.specialistId)} · 必须满足「可复用 / 有实证 / 有边界」三门槛`,
                        `Target role: ${spName(flow.draftForm.specialistId)} · Must be reusable, evidenced, and bounded`,
                      )}
                    </div>
                  </div>
                  <button class="btn btn-sm" onClick={() => (flow.refineOpen.value = false)}>
                    {t('correctionBar.dismiss')}
                  </button>
                </div>

                <div class="drawer-body">
                  <div class="raw-feedback-callout">
                    <div class="section-label" style="margin-bottom:4px;">
                      {tx('原始纠错内容', 'Raw Correction Feedback')}
                    </div>
                    <div>{flow.currentCorrection.value.rawFeedback}</div>
                  </div>

                  <div style="display:flex;flex-direction:column;gap:10px;margin-top:12px;">
                    <label class="field-mini">
                      <span>{tx('经验标题 *', 'Lesson Title *')}</span>
                      <input
                        class="input"
                        value={flow.draftForm.title}
                        onInput={(e) => (flow.draftForm.title = (e.target as HTMLInputElement).value)}
                      />
                    </label>
                    <label class="field-mini">
                      <span>{tx('触发场景（什么时候容易踩坑）*', 'Trigger Scenario (when this pitfall occurs) *')}</span>
                      <input
                        class="input"
                        value={flow.draftForm.trigger}
                        onInput={(e) => (flow.draftForm.trigger = (e.target as HTMLInputElement).value)}
                      />
                    </label>
                    <label class="field-mini">
                      <span>{tx('根因分析 *', 'Root Cause *')}</span>
                      <textarea
                        class="textarea"
                        rows={2}
                        value={flow.draftForm.rootCause}
                        onInput={(e) => (flow.draftForm.rootCause = (e.target as HTMLTextAreaElement).value)}
                      />
                    </label>
                    <label class="field-mini">
                      <span>{tx('可执行优化规则（注入后专家将遵循）*', 'Actionable Rule (followed after injection) *')}</span>
                      <textarea
                        class="textarea"
                        rows={2}
                        value={flow.draftForm.rule}
                        onInput={(e) => (flow.draftForm.rule = (e.target as HTMLTextAreaElement).value)}
                      />
                    </label>
                    <label class="field-mini">
                      <span>{tx('实证来源 *', 'Evidence Source *')}</span>
                      <input
                        class="input"
                        value={flow.draftForm.evidence}
                        onInput={(e) => (flow.draftForm.evidence = (e.target as HTMLInputElement).value)}
                      />
                    </label>
                    <label class="field-mini">
                      <span>{tx('适用边界（防止规则过度泛化污染）*', 'Scope Boundary (prevents over-generalization) *')}</span>
                      <input
                        class="input"
                        value={flow.draftForm.boundary}
                        onInput={(e) => (flow.draftForm.boundary = (e.target as HTMLInputElement).value)}
                      />
                    </label>
                    <label class="field-mini">
                      <span>{tx('严重级别', 'Severity')}</span>
                      <select
                        class="select"
                        value={flow.draftForm.severity}
                        onChange={(e) =>
                          (flow.draftForm.severity = (e.target as HTMLSelectElement).value as any)
                        }
                      >
                        <option value="critical">{tx('critical（阻断级）', 'critical (Blocking)')}</option>
                        <option value="high">{tx('high（高优先级）', 'high (High)')}</option>
                        <option value="medium">{tx('medium（常规）', 'medium (Medium)')}</option>
                        <option value="low">{tx('low（提示）', 'low (Info)')}</option>
                      </select>
                    </label>

                    <div class="hard-gate-toggle-box">
                      <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-weight:550;">
                        <input
                          type="checkbox"
                          checked={flow.promoteForm.enabled}
                          onChange={(e) =>
                            (flow.promoteForm.enabled = (e.target as HTMLInputElement).checked)
                          }
                        />
                        <span>
                          {tx(
                            '同时配置为 L3 确定性正则硬门禁（可选）',
                            'Also configure as an L3 deterministic regex Hard Gate (optional)',
                          )}
                        </span>
                      </label>
                      {flow.promoteForm.enabled && (
                        <div class="form-grid-2" style="margin-top:8px;">
                          <label class="field-mini">
                            <span>{tx('文件 Glob', 'File Glob')}</span>
                            <input
                              class="input"
                              value={flow.promoteForm.fileGlob}
                              onInput={(e) =>
                                (flow.promoteForm.fileGlob = (e.target as HTMLInputElement).value)
                              }
                            />
                          </label>
                          <label class="field-mini">
                            <span>{tx('规则类型', 'Rule Kind')}</span>
                            <select
                              class="select"
                              value={flow.promoteForm.kind}
                              onChange={(e) =>
                                (flow.promoteForm.kind = (e.target as HTMLSelectElement).value as any)
                              }
                            >
                              <option value="forbid_regex">
                                {tx('forbid_regex（禁止命中）', 'forbid_regex (Must NOT match)')}
                              </option>
                              <option value="require_regex">
                                {tx('require_regex（必须包含）', 'require_regex (Must match)')}
                              </option>
                            </select>
                          </label>
                          <label class="field-mini" style="grid-column:1 / -1;">
                            <span>{tx('正则表达式 Pattern', 'Regex Pattern')}</span>
                            <input
                              class="input"
                              value={flow.promoteForm.pattern}
                              placeholder={tx('如：transition:\\s*all', 'e.g. transition:\\s*all')}
                              onInput={(e) =>
                                (flow.promoteForm.pattern = (e.target as HTMLInputElement).value)
                              }
                            />
                          </label>
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                <div class="drawer-footer">
                  <div class="section-label" style="margin-bottom:6px;">
                    {tx('最后一步：由你明确决定是否注入', 'Final Step: Explicitly Decide Whether to Inject')}
                  </div>
                  <div style="display:flex;flex-wrap:wrap;gap:8px;">
                    <button
                      class="btn"
                      disabled={flow.refineBusy.value}
                      onClick={() => flow.submitRefineDecision('draft')}
                    >
                      {tx('📝 仅存草案（暂不注入）', '📝 Save as Draft Only')}
                    </button>
                    <button
                      class="btn btn-primary"
                      disabled={flow.refineBusy.value}
                      onClick={() => flow.submitRefineDecision('soft')}
                    >
                      {tx('💉 确认并注入专家（L1 生效）', '💉 Confirm & Inject (L1 Active)')}
                    </button>
                    {flow.promoteForm.enabled && (
                      <button
                        class="btn btn-accent"
                        disabled={flow.refineBusy.value}
                        onClick={() => flow.submitRefineDecision('hard_gate')}
                      >
                        {tx('🛡️ 晋升为 L3 硬门禁', '🛡️ Promote to L3 Hard Gate')}
                      </button>
                    )}
                  </div>
                </div>
              </aside>
            </div>
          )}
        </>
      );
    };
  },
});
