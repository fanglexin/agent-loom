import { defineComponent, ref } from 'vue';
import type { GeneratedRoleDraft, InstalledSkillInfo } from '../../../shared/types';
import { specialistsApi } from '../../api/specialistsApi';
import { useGuildStore } from '../../composables/useGuildStore';
import { AgentLoadingBanner, useAgentTaskTimer } from '../common/AgentLoadingBanner';
import { SkillPicker } from './SkillPicker';

export const QuickGenerateRoleModal = defineComponent({
  name: 'QuickGenerateRoleModal',
  props: {
    open: { type: Boolean, required: true },
    skills: { type: Array as () => InstalledSkillInfo[], required: true },
  },
  emits: ['close', 'switch-manual', 'created'],
  setup(props, { emit }) {
    const store = useGuildStore();
    const idea = ref('');
    const generating = ref(false);
    const saving = ref(false);
    const draft = ref<GeneratedRoleDraft | null>(null);
    const allowedText = ref('');
    const forbiddenText = ref('');
    const genTimer = useAgentTaskTimer();

    async function runGenerate(dryRun = false) {
      if (idea.value.trim().length < 3) {
        store.showToast('请用一句话描述你想创建的角色 Agent');
        return;
      }
      generating.value = true;
      const primaryName = store.primaryEngine.value?.displayName || '主 Agent';
      try {
        const res = await genTimer.run(
          dryRun ? '秒速模板生成角色' : `${primaryName} 智能生成角色`,
          (signal) => specialistsApi.generateRole(idea.value.trim(), { dryRun }, signal),
        );
        draft.value = res.draft;
        allowedText.value = (res.draft.allowedCapabilities || []).join('\n');
        forbiddenText.value = (res.draft.forbiddenCapabilities || []).join('\n');
        const usedLabel = res.usedEngine ? store.formatEngineLabel(res.usedEngine) : primaryName;
        store.showToast(
          res.usedFallback
            ? '已按标准契约快速生成角色草案（可微调后创建）'
            : `✨ ${usedLabel} 已生成完整标准角色草案（耗时 ${(genTimer.elapsedMs.value / 1000).toFixed(1)}s）`,
        );
      } catch (err) {
        if ((err as Error).name === 'AbortError') {
          store.showToast('已取消角色生成');
        } else {
          store.showToast(`生成失败：${(err as Error).message}`);
        }
      } finally {
        generating.value = false;
      }
    }

    async function confirmCreate(directHire = false) {
      if (!draft.value) return;
      saving.value = true;
      const splitLines = (txt: string) =>
        txt
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean);
      try {
        const created = await specialistsApi.create({
          personaName: draft.value.personaName,
          name: draft.value.name,
          roleTitle: draft.value.roleTitle,
          tagline: draft.value.tagline,
          specialtyTags: draft.value.specialtyTags,
          color: draft.value.color,
          engine: 'primary',
          engineConfigured: true,
          hireStatus: directHire ? 'hired' : 'candidate',
          boundSkills: draft.value.boundSkills,
          allowedCapabilities: splitLines(allowedText.value),
          forbiddenCapabilities: splitLines(forbiddenText.value),
          benchmarkPolicy: draft.value.benchmarkPolicy,
          outputContract: draft.value.outputContract,
          resourceHints: draft.value.resourceHints,
          systemPrompt: draft.value.systemPrompt,
          interviewCases: draft.value.interviewCases,
        });
        draft.value = null;
        allowedText.value = '';
        forbiddenText.value = '';
        idea.value = '';
        emit('created', created);
      } catch (err) {
        store.showToast(`创建失败：${(err as Error).message}`);
      } finally {
        saving.value = false;
      }
    }

    return () => {
      if (!props.open) return null;
      const d = draft.value;

      return (
        <div
          class="modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) emit('close');
          }}
        >
          <div class="modal-card modal-card-lg">
            <div class="drawer-header">
              <div>
                <div class="drawer-title">✨ 一句话快速新建角色 Agent</div>
                <div class="drawer-sub">
                  由当前主 Agent（{store.primaryEngine.value?.displayName || '未配置'}）起草；新建角色默认「跟随主 Agent」，支持一键上岗或待面试上岗
                </div>
              </div>
              <div style="display:flex;gap:6px;">
                <button class="btn btn-sm" onClick={() => emit('switch-manual')}>
                  手动完整填写
                </button>
                <button class="btn btn-sm" onClick={() => emit('close')}>
                  取消
                </button>
              </div>
            </div>

            <div class="modal-body" style="display:flex;flex-direction:column;gap:14px;">
              {/* Step 1: One-sentence input */}
              <div class="quick-gen-input-box">
                <label class="field-mini">
                  <span>用一句话说明你想建一位什么专家 *</span>
                  <textarea
                    class="textarea"
                    rows={2}
                    value={idea.value}
                    placeholder="例如：帮我建一个前端性能优化专家，专盯首屏包体积、长列表卡顿与内存泄漏；或：建一个数据库 SQL 慢查询治理专家"
                    onInput={(e) => (idea.value = (e.target as HTMLTextAreaElement).value)}
                  />
                </label>
                <div style="display:flex;gap:8px;margin-top:8px;">
                  <button
                    class="btn btn-primary"
                    disabled={generating.value}
                    onClick={() => runGenerate(false)}
                  >
                    {generating.value
                      ? `主 Agent 设计中… ${(genTimer.elapsedMs.value / 1000).toFixed(1)}s`
                      : '✨ 主 Agent 智能生成标准角色'}
                  </button>
                  <button
                    class="btn"
                    disabled={generating.value}
                    onClick={() => runGenerate(true)}
                  >
                    ⚡ 秒速模板生成
                  </button>
                </div>
                <div style="margin-top:10px;">
                  <AgentLoadingBanner
                    active={genTimer.active.value}
                    label={genTimer.activeLabel.value}
                    elapsedMs={genTimer.elapsedMs.value}
                    lastRecord={genTimer.lastRecord.value}
                    history={genTimer.history.value}
                    variant="creation"
                    skeleton={d ? 'none' : 'role'}
                    onCancel={genTimer.cancel}
                  />
                </div>
              </div>

              {/* Step 2: Clean 4-block Preview (NO engine selector!) */}
              {d && (
                <div class="quick-gen-preview alb-draft-reveal">
                  <div class="form-grid-2">
                    <label class="field-mini">
                      <span>专家花名（后期随时可改）</span>
                      <input
                        class="input"
                        value={d.personaName}
                        onInput={(e) => (d.personaName = (e.target as HTMLInputElement).value)}
                      />
                    </label>
                    <label class="field-mini">
                      <span>岗位名称</span>
                      <input
                        class="input"
                        value={d.name}
                        onInput={(e) => (d.name = (e.target as HTMLInputElement).value)}
                      />
                    </label>
                  </div>

                  <label class="field-mini">
                    <span>一句话定位</span>
                    <input
                      class="input"
                      value={d.tagline}
                      onInput={(e) => (d.tagline = (e.target as HTMLInputElement).value)}
                    />
                  </label>

                  {/* Dual-Audience Output Contract */}
                  <div class="contract-preview-card">
                    <div class="section-label">🎯 标准目标结果契约（双受众 · 必含输出标准）</div>
                    <label class="field-mini" style="margin-bottom:6px;">
                      <span>面向用户的目标结果</span>
                      <input
                        class="input"
                        value={d.outputContract.userGoal}
                        onInput={(e) => (d.outputContract.userGoal = (e.target as HTMLInputElement).value)}
                      />
                    </label>
                    <label class="field-mini">
                      <span>面向下一位专家的交接包目标</span>
                      <input
                        class="input"
                        value={d.outputContract.nextSpecialistGoal}
                        onInput={(e) =>
                          (d.outputContract.nextSpecialistGoal = (e.target as HTMLInputElement).value)
                        }
                      />
                    </label>
                    <div style="margin-top:6px;font-size:11.5px;color:var(--text-secondary);">
                      强制输出章节：{d.outputContract.requiredSections.join(' / ')}
                    </div>
                  </div>

                  {/* Resource Request Hints */}
                  <div class="contract-preview-card" style="background:var(--warning-soft);">
                    <div class="section-label">
                      🙋 标准资源提问范围（能自己做绝不烦用户，仅缺以下外部硬资源时才弹表单）
                    </div>
                    <ul style="margin:4px 0 0;padding-left:18px;font-size:12px;">
                      {d.resourceHints.map((r) => (
                        <li key={r.key}>
                          <strong>{r.label}</strong>（{r.type}）：{r.whenNeeded}
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div>
                    <div class="section-label">自动匹配推荐的本地 Skills（可勾选调整）</div>
                    <SkillPicker
                      skills={props.skills}
                      modelValue={d.boundSkills}
                      onUpdate:modelValue={(v) => (d.boundSkills = v)}
                    />
                  </div>

                  <div class="form-grid-2">
                    <label class="field-mini">
                      <span>允许职责（每行一条，可编辑）</span>
                      <textarea
                        class="textarea"
                        rows={3}
                        value={allowedText.value}
                        placeholder="每行输入一条允许职责…"
                        onInput={(e) => (allowedText.value = (e.target as HTMLTextAreaElement).value)}
                      />
                    </label>
                    <label class="field-mini">
                      <span>禁止红线（每行一条，可编辑）</span>
                      <textarea
                        class="textarea"
                        rows={3}
                        value={forbiddenText.value}
                        placeholder="每行输入一条禁止红线…"
                        onInput={(e) => (forbiddenText.value = (e.target as HTMLTextAreaElement).value)}
                      />
                    </label>
                  </div>

                  <label class="field-mini">
                    <span>系统提示词（System Prompt，可编辑）</span>
                    <textarea
                      class="textarea"
                      rows={5}
                      value={d.systemPrompt}
                      onInput={(e) => (d.systemPrompt = (e.target as HTMLTextAreaElement).value)}
                    />
                  </label>
                </div>
              )}
            </div>

            <div class="modal-footer">
              <button class="btn" onClick={() => emit('close')}>
                取消
              </button>
              <button
                class="btn"
                disabled={!d || saving.value}
                onClick={() => confirmCreate(false)}
              >
                {saving.value ? '创建中…' : '创建为待面试上岗'}
              </button>
              <button
                class="btn btn-success"
                disabled={!d || saving.value}
                onClick={() => confirmCreate(true)}
              >
                {saving.value ? '创建中…' : '⚡ 一键上岗（直接录用）'}
              </button>
            </div>
          </div>
        </div>
      );
    };
  },
});
