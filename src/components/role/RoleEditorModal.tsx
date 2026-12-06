import { defineComponent, reactive, watch } from 'vue';
import type { EngineType, InstalledSkillInfo, SandboxMode, SpecialistProfile } from '../../../shared/types';
import { SkillPicker } from './SkillPicker';

const COLOR_SWATCHES = ['#0369a1', '#0f766e', '#7c3aed', '#b45309', '#be123c', '#1d4ed8', '#047857', '#334155'];

export const RoleEditorModal = defineComponent({
  name: 'RoleEditorModal',
  props: {
    open: { type: Boolean, required: true },
    editing: { type: Object as () => SpecialistProfile | null, default: null },
    skills: { type: Array as () => InstalledSkillInfo[], required: true },
    saving: { type: Boolean, default: false },
  },
  emits: ['close', 'submit'],
  setup(props, { emit }) {
    const form = reactive({
      personaName: '',
      name: '',
      roleTitle: '',
      tagline: '',
      specialtyTagsText: '',
      color: '#0369a1',
      engine: 'antigravity' as EngineType,
      model: 'default',
      effort: 'high' as 'low' | 'medium' | 'high',
      sandbox: 'read-only' as SandboxMode,
      boundSkills: [] as string[],
      userGoal: '',
      nextSpecialistGoal: '',
      requiredSectionsText: '',
      allowedText: '',
      forbiddenText: '',
      benchmarkPolicy: '',
      systemPrompt: '',
    });

    watch(
      () => [props.open, props.editing] as const,
      ([isOpen, sp]) => {
        if (!isOpen) return;
        if (sp) {
          form.personaName = sp.personaName || sp.name;
          form.name = sp.name;
          form.roleTitle = sp.roleTitle;
          form.tagline = sp.tagline;
          form.specialtyTagsText = (sp.specialtyTags || []).join('，');
          form.color = sp.color || '#0369a1';
          form.engine = sp.engine;
          form.model = sp.model || 'default';
          form.effort = sp.effort || 'high';
          form.sandbox = sp.sandbox || 'read-only';
          form.boundSkills = [...(sp.boundSkills || [])];
          form.userGoal = sp.outputContract?.userGoal || '';
          form.nextSpecialistGoal = sp.outputContract?.nextSpecialistGoal || '';
          form.requiredSectionsText = (sp.outputContract?.requiredSections || []).join('，');
          form.allowedText = (sp.allowedCapabilities || []).join('\n');
          form.forbiddenText = (sp.forbiddenCapabilities || []).join('\n');
          form.benchmarkPolicy = sp.benchmarkPolicy || '';
          form.systemPrompt = sp.systemPrompt || '';
        } else {
          form.personaName = '';
          form.name = '';
          form.roleTitle = '';
          form.tagline = '';
          form.specialtyTagsText = '自主优先交付，标准结构化输出';
          form.color = '#0369a1';
          form.engine = 'antigravity';
          form.model = 'default';
          form.effort = 'high';
          form.sandbox = 'workspace-write';
          form.boundSkills = [];
          form.userGoal = '向用户直接交付结论清晰、可落地的标准 Markdown 成果与量化验收清单';
          form.nextSpecialistGoal = '通过 <handoff> 输出已冻结结论、产物路径与下游专家必须继承的约束';
          form.requiredSectionsText = '核心结论摘要，可执行交付物，风险与验收边界，下游专家交接包';
          form.allowedText = '负责本领域的方案架构设计、实现与可验证交付\n自主完成力所能及的工作，仅缺外部硬资源时标准表单提问';
          form.forbiddenText = '禁止越界修改无关模块\n禁止输出无验证依据的空洞套话';
          form.benchmarkPolicy =
            '优先对标一线大厂百万级用户验证的头部标杆方案，给出可量化指标与极端边界防线。';
          form.systemPrompt = '';
        }
      },
      { immediate: true },
    );

    function handleSave() {
      const splitLines = (txt: string) =>
        txt
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean);
      const splitTags = (txt: string) =>
        txt
          .split(/[,，、|]/)
          .map((s) => s.trim())
          .filter(Boolean);

      const payload: Partial<SpecialistProfile> = {
        personaName: form.personaName.trim() || form.name.trim(),
        name: form.name.trim(),
        roleTitle: form.roleTitle.trim() || form.name.trim(),
        tagline: form.tagline.trim(),
        specialtyTags: splitTags(form.specialtyTagsText),
        color: form.color,
        boundSkills: form.boundSkills,
        outputContract: {
          audience: 'both',
          userGoal: form.userGoal.trim() || '向用户交付标准高质量结果',
          nextSpecialistGoal: form.nextSpecialistGoal.trim() || '向下一位专家提供精炼交接包',
          requiredSections: splitTags(form.requiredSectionsText),
          qualityChecklist: props.editing?.outputContract?.qualityChecklist || [
            '自主优先，能自己做绝不烦用户',
            '结论有据可查',
          ],
        },
        allowedCapabilities: splitLines(form.allowedText),
        forbiddenCapabilities: splitLines(form.forbiddenText),
        benchmarkPolicy: form.benchmarkPolicy.trim(),
        systemPrompt: form.systemPrompt.trim(),
      };

      // Engine is ONLY configured AFTER role creation (during edit), never on new role creation!
      if (props.editing) {
        payload.engine = form.engine;
        payload.engineConfigured = true;
        payload.model = form.model.trim() || 'default';
        payload.effort = form.effort;
        payload.sandbox = form.engine === 'codex' || form.engine === 'ocr' ? 'read-only' : form.sandbox;
      } else {
        payload.engineConfigured = false;
      }

      emit('submit', payload);
    }

    return () => {
      if (!props.open) return null;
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
                  {props.editing
                    ? `编辑专家档案与挂载引擎：${props.editing.personaName || props.editing.name}`
                    : '手动招募新专家角色（建完后再配置挂载引擎与面试）'}
                </div>
                <div class="drawer-sub">
                  花名、目标结果契约、挂载引擎与专属 Skills 随时可调
                </div>
              </div>
              <button class="btn btn-sm" onClick={() => emit('close')}>
                取消
              </button>
            </div>

            <div class="modal-body">
              <div class="form-grid-2">
                <label class="field-mini">
                  <span>专家拟人化花名 / 代号（随时可改）</span>
                  <input
                    class="input"
                    value={form.personaName}
                    placeholder="如：林砚 · 调研官 / 专家 A1"
                    onInput={(e) => (form.personaName = (e.target as HTMLInputElement).value)}
                  />
                </label>
                <label class="field-mini">
                  <span>岗位角色名称 *</span>
                  <input
                    class="input"
                    value={form.name}
                    placeholder="如：高并发架构师 / 安全红队专家"
                    onInput={(e) => (form.name = (e.target as HTMLInputElement).value)}
                  />
                </label>
                <label class="field-mini">
                  <span>英文头衔（Role Title）</span>
                  <input
                    class="input"
                    value={form.roleTitle}
                    onInput={(e) => (form.roleTitle = (e.target as HTMLInputElement).value)}
                  />
                </label>
                <label class="field-mini">
                  <span>专长侧重点标签（逗号分隔）</span>
                  <input
                    class="input"
                    value={form.specialtyTagsText}
                    onInput={(e) => (form.specialtyTagsText = (e.target as HTMLInputElement).value)}
                  />
                </label>
              </div>

              <label class="field-mini" style="margin-top:10px;">
                <span>一句话定位</span>
                <input
                  class="input"
                  value={form.tagline}
                  onInput={(e) => (form.tagline = (e.target as HTMLInputElement).value)}
                />
              </label>

              {/* Engine configuration ONLY shown when editing an existing role! */}
              {props.editing ? (
                <div class="form-grid-4" style="margin-top:10px;">
                  <label class="field-mini">
                    <span>挂载本地引擎</span>
                    <select
                      class="select"
                      value={form.engine}
                      onChange={(e) => (form.engine = (e.target as HTMLSelectElement).value as EngineType)}
                    >
                      <option value="antigravity">Antigravity (AGY)</option>
                      <option value="codex">OpenAI Codex (只读)</option>
                      <option value="ocr">Open Code Review (OCR)</option>
                      <option value="deterministic">Deterministic 硬门禁</option>
                    </select>
                  </label>
                  <label class="field-mini">
                    <span>模型名</span>
                    <input
                      class="input"
                      value={form.model}
                      onInput={(e) => (form.model = (e.target as HTMLInputElement).value)}
                    />
                  </label>
                  <label class="field-mini">
                    <span>推理深度</span>
                    <select
                      class="select"
                      value={form.effort}
                      onChange={(e) =>
                        (form.effort = (e.target as HTMLSelectElement).value as 'low' | 'medium' | 'high')
                      }
                    >
                      <option value="high">high（深度）</option>
                      <option value="medium">medium（均衡）</option>
                      <option value="low">low（快速）</option>
                    </select>
                  </label>
                  <label class="field-mini">
                    <span>沙箱权限</span>
                    <select
                      class="select"
                      value={form.engine === 'codex' || form.engine === 'ocr' ? 'read-only' : form.sandbox}
                      disabled={form.engine === 'codex' || form.engine === 'ocr'}
                      onChange={(e) => (form.sandbox = (e.target as HTMLSelectElement).value as SandboxMode)}
                    >
                      <option value="read-only">read-only（只读）</option>
                      <option value="workspace-write">workspace-write（可写）</option>
                    </select>
                  </label>
                </div>
              ) : (
                <div class="module-inherit-banner" style="margin-top:10px;">
                  说明：新建角色阶段专注定义角色本身与目标产出，创建完成后即可在档案卡配置挂载引擎并前往面试考核。
                </div>
              )}

              {/* Dual-Audience Output Contract */}
              <div class="contract-preview-card" style="margin-top:12px;">
                <div class="section-label">🎯 双受众目标结果契约（给用户 + 给下一位专家）</div>
                <div class="form-grid-2">
                  <label class="field-mini">
                    <span>面向用户的目标结果</span>
                    <input
                      class="input"
                      value={form.userGoal}
                      onInput={(e) => (form.userGoal = (e.target as HTMLInputElement).value)}
                    />
                  </label>
                  <label class="field-mini">
                    <span>面向下一位专家的交接目标</span>
                    <input
                      class="input"
                      value={form.nextSpecialistGoal}
                      onInput={(e) => (form.nextSpecialistGoal = (e.target as HTMLInputElement).value)}
                    />
                  </label>
                </div>
                <label class="field-mini" style="margin-top:8px;">
                  <span>强制必含章节（逗号分隔）</span>
                  <input
                    class="input"
                    value={form.requiredSectionsText}
                    onInput={(e) => (form.requiredSectionsText = (e.target as HTMLInputElement).value)}
                  />
                </label>
              </div>

              <div style="margin-top:10px;display:flex;align-items:center;gap:8px;">
                <span style="font-size:11.5px;color:var(--text-secondary);">标识主题色：</span>
                {COLOR_SWATCHES.map((c) => (
                  <button
                    key={c}
                    type="button"
                    class={`color-dot ${form.color === c ? 'active' : ''}`}
                    style={{ background: c }}
                    onClick={() => (form.color = c)}
                  />
                ))}
              </div>

              <div style="margin-top:12px;">
                <div class="section-label">绑定本地专属 Skills（执行时自动注入规范）</div>
                <SkillPicker
                  skills={props.skills}
                  modelValue={form.boundSkills}
                  onUpdate:modelValue={(v) => (form.boundSkills = v)}
                />
              </div>

              <div class="form-grid-2" style="margin-top:12px;">
                <label class="field-mini">
                  <span>放权范围（允许能力，每行一条）</span>
                  <textarea
                    class="textarea"
                    rows={3}
                    value={form.allowedText}
                    onInput={(e) => (form.allowedText = (e.target as HTMLTextAreaElement).value)}
                  />
                </label>
                <label class="field-mini">
                  <span>严格限权（禁区红线，每行一条）</span>
                  <textarea
                    class="textarea"
                    rows={3}
                    value={form.forbiddenText}
                    onInput={(e) => (form.forbiddenText = (e.target as HTMLTextAreaElement).value)}
                  />
                </label>
              </div>

              <label class="field-mini" style="margin-top:10px;">
                <span>System Prompt（专家人设与行为铁律）</span>
                <textarea
                  class="textarea"
                  rows={4}
                  value={form.systemPrompt}
                  onInput={(e) => (form.systemPrompt = (e.target as HTMLTextAreaElement).value)}
                />
              </label>
            </div>

            <div class="modal-footer">
              <button class="btn" onClick={() => emit('close')}>
                取消
              </button>
              <button
                class="btn btn-primary"
                disabled={props.saving || form.name.trim().length < 2}
                onClick={handleSave}
              >
                {props.saving ? '保存中…' : props.editing ? '保存专家档案' : '确认创建（进入待面试）'}
              </button>
            </div>
          </div>
        </div>
      );
    };
  },
});
