import { defineComponent } from 'vue';
import { useCorrectionFlow } from '../../composables/useCorrectionFlow';
import { useGuildStore } from '../../composables/useGuildStore';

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
                <span class="pill pill-checkpoint">💡 检测到人工纠偏</span>
                <span style="font-size:12px;color:var(--text-secondary);">
                  针对 <strong>{spName(reminder.specialistId)}</strong> · 暂未注入任何 Prompt
                </span>
              </div>
              <div class="cr-quote">“{reminder.rawFeedback.slice(0, 120)}”</div>
              <div class="cr-actions">
                <button
                  class="btn btn-sm btn-primary"
                  onClick={() => flow.openRefineForCorrection(reminder)}
                >
                  ✨ 立即总结优化
                </button>
                <button class="btn btn-sm" onClick={() => flow.keepInInbox()}>
                  📥 放入待整理收件箱
                </button>
                <button
                  class="btn btn-sm"
                  style="color:var(--text-muted);"
                  onClick={() => flow.dismissCorrection(reminder)}
                >
                  忽略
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
                    <div class="drawer-title">先总结优化，再决定是否注入</div>
                    <div class="drawer-sub">
                      目标专家：{spName(flow.draftForm.specialistId)} · 必须满足「可复用 / 有实证 / 有边界」三门槛
                    </div>
                  </div>
                  <button class="btn btn-sm" onClick={() => (flow.refineOpen.value = false)}>
                    稍后处理
                  </button>
                </div>

                <div class="drawer-body">
                  <div class="raw-feedback-callout">
                    <div class="section-label" style="margin-bottom:4px;">原始纠错内容</div>
                    <div>{flow.currentCorrection.value.rawFeedback}</div>
                  </div>

                  <div style="display:flex;flex-direction:column;gap:10px;margin-top:12px;">
                    <label class="field-mini">
                      <span>经验标题 *</span>
                      <input
                        class="input"
                        value={flow.draftForm.title}
                        onInput={(e) => (flow.draftForm.title = (e.target as HTMLInputElement).value)}
                      />
                    </label>
                    <label class="field-mini">
                      <span>触发场景（什么时候容易踩坑）*</span>
                      <input
                        class="input"
                        value={flow.draftForm.trigger}
                        onInput={(e) => (flow.draftForm.trigger = (e.target as HTMLInputElement).value)}
                      />
                    </label>
                    <label class="field-mini">
                      <span>根因分析 *</span>
                      <textarea
                        class="textarea"
                        rows={2}
                        value={flow.draftForm.rootCause}
                        onInput={(e) => (flow.draftForm.rootCause = (e.target as HTMLTextAreaElement).value)}
                      />
                    </label>
                    <label class="field-mini">
                      <span>可执行优化规则（注入后专家将遵循）*</span>
                      <textarea
                        class="textarea"
                        rows={2}
                        value={flow.draftForm.rule}
                        onInput={(e) => (flow.draftForm.rule = (e.target as HTMLTextAreaElement).value)}
                      />
                    </label>
                    <label class="field-mini">
                      <span>实证来源 *</span>
                      <input
                        class="input"
                        value={flow.draftForm.evidence}
                        onInput={(e) => (flow.draftForm.evidence = (e.target as HTMLInputElement).value)}
                      />
                    </label>
                    <label class="field-mini">
                      <span>适用边界（防止规则过度泛化污染）*</span>
                      <input
                        class="input"
                        value={flow.draftForm.boundary}
                        onInput={(e) => (flow.draftForm.boundary = (e.target as HTMLInputElement).value)}
                      />
                    </label>
                    <label class="field-mini">
                      <span>严重级别</span>
                      <select
                        class="select"
                        value={flow.draftForm.severity}
                        onChange={(e) =>
                          (flow.draftForm.severity = (e.target as HTMLSelectElement).value as any)
                        }
                      >
                        <option value="critical">critical（阻断级）</option>
                        <option value="high">high（高优先级）</option>
                        <option value="medium">medium（常规）</option>
                        <option value="low">low（提示）</option>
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
                        <span>同时配置为 L3 确定性正则硬门禁（可选）</span>
                      </label>
                      {flow.promoteForm.enabled && (
                        <div class="form-grid-2" style="margin-top:8px;">
                          <label class="field-mini">
                            <span>文件 Glob</span>
                            <input
                              class="input"
                              value={flow.promoteForm.fileGlob}
                              onInput={(e) =>
                                (flow.promoteForm.fileGlob = (e.target as HTMLInputElement).value)
                              }
                            />
                          </label>
                          <label class="field-mini">
                            <span>规则类型</span>
                            <select
                              class="select"
                              value={flow.promoteForm.kind}
                              onChange={(e) =>
                                (flow.promoteForm.kind = (e.target as HTMLSelectElement).value as any)
                              }
                            >
                              <option value="forbid_regex">forbid_regex（禁止命中）</option>
                              <option value="require_regex">require_regex（必须包含）</option>
                            </select>
                          </label>
                          <label class="field-mini" style="grid-column:1 / -1;">
                            <span>正则表达式 Pattern</span>
                            <input
                              class="input"
                              value={flow.promoteForm.pattern}
                              placeholder="如：transition:\\s*all"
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
                  <div class="section-label" style="margin-bottom:6px;">最后一步：由你明确决定是否注入</div>
                  <div style="display:flex;flex-wrap:wrap;gap:8px;">
                    <button
                      class="btn"
                      disabled={flow.refineBusy.value}
                      onClick={() => flow.submitRefineDecision('draft')}
                    >
                      📝 仅存草案（暂不注入）
                    </button>
                    <button
                      class="btn btn-primary"
                      disabled={flow.refineBusy.value}
                      onClick={() => flow.submitRefineDecision('soft')}
                    >
                      💉 确认并注入专家（L1 生效）
                    </button>
                    {flow.promoteForm.enabled && (
                      <button
                        class="btn btn-accent"
                        disabled={flow.refineBusy.value}
                        onClick={() => flow.submitRefineDecision('hard_gate')}
                      >
                        🛡️ 晋升为 L3 硬门禁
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
