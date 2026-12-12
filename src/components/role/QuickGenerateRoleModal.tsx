import { defineComponent, ref } from 'vue';
import type { GeneratedRoleDraft, InstalledSkillInfo } from '../../../shared/types';
import { specialistsApi } from '../../api/specialistsApi';
import { useGuildStore } from '../../composables/useGuildStore';
import { t, tx } from '../../i18n';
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
        store.showToast(
          tx(
            '请用一句话描述你想创建的角色 Agent',
            'Describe the role agent you want to create in one sentence',
          ),
        );
        return;
      }
      generating.value = true;
      const primaryName = store.primaryEngine.value?.displayName || tx('主 Agent', 'Primary Agent');
      try {
        const res = await genTimer.run(
          dryRun
            ? tx('秒速模板生成角色', 'Instant template role generation')
            : tx(`${primaryName} 智能生成角色`, `${primaryName} generating role`),
          (signal) => specialistsApi.generateRole(idea.value.trim(), { dryRun }, signal),
        );
        draft.value = res.draft;
        allowedText.value = (res.draft.allowedCapabilities || []).join('\n');
        forbiddenText.value = (res.draft.forbiddenCapabilities || []).join('\n');
        const usedLabel = res.usedEngine ? store.formatEngineLabel(res.usedEngine) : primaryName;
        const sec = (genTimer.elapsedMs.value / 1000).toFixed(1);
        store.showToast(
          res.usedFallback
            ? tx(
                '已按标准契约快速生成角色草案（可微调后创建）',
                'Generated a standard role draft (review and edit before creating)',
              )
            : tx(
                `✨ ${usedLabel} 已生成完整标准角色草案（耗时 ${sec}s）`,
                `✨ ${usedLabel} generated role draft (${sec}s)`,
              ),
        );
      } catch (err) {
        if ((err as Error).name === 'AbortError') {
          store.showToast(tx('已取消角色生成', 'Role generation cancelled'));
        } else {
          store.showToast(
            tx(`生成失败：${(err as Error).message}`, `Generation failed: ${(err as Error).message}`),
          );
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
        store.showToast(
          tx(`创建失败：${(err as Error).message}`, `Creation failed: ${(err as Error).message}`),
        );
      } finally {
        saving.value = false;
      }
    }

    return () => {
      if (!props.open) return null;
      const d = draft.value;
      const primaryDisplay = store.primaryEngine.value?.displayName || tx('未配置', 'Not configured');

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
                <div class="drawer-title">
                  {tx('✨ 一句话快速新建角色 Agent', '✨ One-Sentence AI Role Generator')}
                </div>
                <div class="drawer-sub">
                  {tx(
                    `由当前主 Agent（${primaryDisplay}）起草；新建角色默认「跟随主 Agent」，支持一键上岗或待面试上岗`,
                    `Drafted by Primary Agent (${primaryDisplay}). New roles follow Primary Agent by default and can be hired directly or interviewed.`,
                  )}
                </div>
              </div>
              <div style="display:flex;gap:6px;">
                <button class="btn btn-sm" onClick={() => emit('switch-manual')}>
                  {tx('手动完整填写', 'Manual Full Form')}
                </button>
                <button class="btn btn-sm" onClick={() => emit('close')}>
                  {t('common.cancel')}
                </button>
              </div>
            </div>

            <div class="modal-body" style="display:flex;flex-direction:column;gap:14px;">
              {/* Step 1: One-sentence input */}
              <div class="quick-gen-input-box">
                <label class="field-mini">
                  <span>
                    {tx('用一句话说明你想建一位什么专家 *', 'Describe the specialist you need in one sentence *')}
                  </span>
                  <textarea
                    class="textarea"
                    rows={2}
                    value={idea.value}
                    placeholder={tx(
                      '例如：帮我建一个前端性能优化专家，专盯首屏包体积、长列表卡顿与内存泄漏；或：建一个数据库 SQL 慢查询治理专家',
                      'e.g., A frontend performance specialist focused on bundle size, list virtualization, and memory leaks; or a SQL slow-query tuning expert',
                    )}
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
                      ? tx(
                          `主 Agent 设计中… ${(genTimer.elapsedMs.value / 1000).toFixed(1)}s`,
                          `Designing… ${(genTimer.elapsedMs.value / 1000).toFixed(1)}s`,
                        )
                      : tx('✨ 主 Agent 智能生成标准角色', '✨ Generate with Primary Agent')}
                  </button>
                  <button
                    class="btn"
                    disabled={generating.value}
                    onClick={() => runGenerate(true)}
                  >
                    {tx('⚡ 秒速模板生成', '⚡ Instant Template')}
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
                      <span>{tx('角色名称（后期随时可改）', 'Display Name (editable anytime)')}</span>
                      <input
                        class="input"
                        value={d.personaName}
                        onInput={(e) => (d.personaName = (e.target as HTMLInputElement).value)}
                      />
                    </label>
                    <label class="field-mini">
                      <span>{tx('岗位名称', 'Role Name')}</span>
                      <input
                        class="input"
                        value={d.name}
                        onInput={(e) => (d.name = (e.target as HTMLInputElement).value)}
                      />
                    </label>
                  </div>

                  <label class="field-mini">
                    <span>{tx('一句话定位', 'Tagline')}</span>
                    <input
                      class="input"
                      value={d.tagline}
                      onInput={(e) => (d.tagline = (e.target as HTMLInputElement).value)}
                    />
                  </label>

                  {/* Dual-Audience Output Contract */}
                  <div class="contract-preview-card">
                    <div class="section-label">
                      {tx(
                        '🎯 标准目标结果契约（双受众 · 必含输出标准）',
                        '🎯 Output Contract (Dual-Audience · Required Standards)',
                      )}
                    </div>
                    <label class="field-mini" style="margin-bottom:6px;">
                      <span>{tx('面向用户的目标结果', 'User Deliverable Goal')}</span>
                      <input
                        class="input"
                        value={d.outputContract.userGoal}
                        onInput={(e) => (d.outputContract.userGoal = (e.target as HTMLInputElement).value)}
                      />
                    </label>
                    <label class="field-mini">
                      <span>{tx('面向下一位专家的交接包目标', 'Downstream Handoff Goal')}</span>
                      <input
                        class="input"
                        value={d.outputContract.nextSpecialistGoal}
                        onInput={(e) =>
                          (d.outputContract.nextSpecialistGoal = (e.target as HTMLInputElement).value)
                        }
                      />
                    </label>
                    <div style="margin-top:6px;font-size:11.5px;color:var(--text-secondary);">
                      {tx('强制输出章节：', 'Required sections: ')}
                      {d.outputContract.requiredSections.join(' / ')}
                    </div>
                  </div>

                  {/* Resource Request Hints */}
                  <div class="contract-preview-card" style="background:var(--warning-soft);">
                    <div class="section-label">
                      {tx(
                        '🙋 标准资源提问范围（能自己做绝不烦用户，仅缺以下外部硬资源时才弹表单）',
                        '🙋 External Resource Hints (only prompts user when these hard resources are missing)',
                      )}
                    </div>
                    <ul style="margin:4px 0 0;padding-left:18px;font-size:12px;">
                      {d.resourceHints.map((r) => (
                        <li key={r.key}>
                          <strong>{r.label}</strong>
                          {tx(`（${r.type}）：`, ` (${r.type}): `)}
                          {r.whenNeeded}
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div>
                    <div class="section-label">
                      {tx('自动匹配推荐的本地 Skills（可勾选调整）', 'Recommended Local Skills (click to toggle)')}
                    </div>
                    <SkillPicker
                      skills={props.skills}
                      modelValue={d.boundSkills}
                      onUpdate:modelValue={(v) => (d.boundSkills = v)}
                    />
                  </div>

                  <div class="form-grid-2">
                    <label class="field-mini">
                      <span>{tx('允许职责（每行一条，可编辑）', 'Allowed Capabilities (one per line)')}</span>
                      <textarea
                        class="textarea"
                        rows={3}
                        value={allowedText.value}
                        placeholder={tx('每行输入一条允许职责…', 'Enter one allowed capability per line…')}
                        onInput={(e) => (allowedText.value = (e.target as HTMLTextAreaElement).value)}
                      />
                    </label>
                    <label class="field-mini">
                      <span>{tx('禁止红线（每行一条，可编辑）', 'Forbidden Boundaries (one per line)')}</span>
                      <textarea
                        class="textarea"
                        rows={3}
                        value={forbiddenText.value}
                        placeholder={tx('每行输入一条禁止红线…', 'Enter one forbidden rule per line…')}
                        onInput={(e) => (forbiddenText.value = (e.target as HTMLTextAreaElement).value)}
                      />
                    </label>
                  </div>

                  <label class="field-mini">
                    <span>{tx('系统提示词（System Prompt，可编辑）', 'System Prompt (editable)')}</span>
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
                {t('common.cancel')}
              </button>
              <button
                class="btn"
                disabled={!d || saving.value}
                onClick={() => confirmCreate(false)}
              >
                {saving.value ? t('common.creating') : tx('创建为待面试上岗', 'Create as Candidate')}
              </button>
              <button
                class="btn btn-success"
                disabled={!d || saving.value}
                onClick={() => confirmCreate(true)}
              >
                {saving.value ? t('common.creating') : tx('⚡ 一键上岗（直接录用）', '⚡ Hire Directly')}
              </button>
            </div>
          </div>
        </div>
      );
    };
  },
});
