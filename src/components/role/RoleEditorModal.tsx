import { Select } from 'ant-design-vue';
import { computed, defineComponent, reactive, watch } from 'vue';
import { getEngineModelOptions } from '../../../shared/modelPresets';
import type { EngineType, InstalledSkillInfo, PromptMode, SandboxMode, SpecialistProfile } from '../../../shared/types';
import { useGuildStore } from '../../composables/useGuildStore';
import { t, tx } from '../../i18n';
import { DirectoryPicker } from '../common/DirectoryPicker';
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
    const store = useGuildStore();
    const form = reactive({
      personaName: '',
      name: '',
      roleTitle: '',
      tagline: '',
      specialtyTagsText: '',
      color: '#0369a1',
      engine: 'primary' as EngineType,
      model: 'default',
      effort: 'high' as 'low' | 'medium' | 'high',
      sandbox: 'read-only' as SandboxMode,
      promptMode: 'native' as PromptMode,
      defaultWorkingDir: '',
      boundSkills: [] as string[],
      userGoal: '',
      nextSpecialistGoal: '',
      requiredSectionsText: '',
      allowedText: '',
      forbiddenText: '',
      benchmarkPolicy: '',
      systemPrompt: '',
    });

    const effectiveEngineInfo = computed(() => {
      if (form.engine === 'primary') return store.primaryEngine.value;
      return store.toolchain.value?.engines.find((e) => e.engine === form.engine) || null;
    });

    const roleModelOptions = computed(() =>
      getEngineModelOptions(effectiveEngineInfo.value, true),
    );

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
          form.promptMode = sp.promptMode || 'structured';
          form.defaultWorkingDir = sp.defaultWorkingDir || '';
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
          form.specialtyTagsText = tx(
            '自主优先交付，标准结构化输出',
            'Autonomous delivery, structured output',
          );
          form.color = '#0369a1';
          form.engine = 'primary';
          form.model = 'default';
          form.effort = 'high';
          form.sandbox = 'workspace-write';
          form.promptMode = 'native';
          form.defaultWorkingDir = '';
          form.boundSkills = [];
          form.userGoal = tx(
            '向用户直接交付结论清晰、可落地的标准 Markdown 成果与量化验收清单',
            'Deliver clear, actionable Markdown outputs with a measurable acceptance checklist',
          );
          form.nextSpecialistGoal = tx(
            '通过 <handoff> 输出已冻结结论、产物路径与下游专家必须继承的约束',
            'Provide locked decisions, artifact paths, and downstream constraints via <handoff>',
          );
          form.requiredSectionsText = tx(
            '核心结论摘要，可执行交付物，风险与验收边界，下游专家交接包',
            'Executive Summary, Actionable Deliverables, Risks & Acceptance, Downstream Handoff',
          );
          form.allowedText = tx(
            '负责本领域的方案架构设计、实现与可验证交付\n自主完成力所能及的工作，仅缺外部硬资源时标准表单提问',
            'Own domain architecture, implementation, and verifiable delivery\nWork autonomously and only request missing external hard resources via forms',
          );
          form.forbiddenText = tx(
            '禁止越界修改无关模块\n禁止输出无验证依据的空洞套话',
            'Do not modify unrelated modules\nDo not output unverified filler claims',
          );
          form.benchmarkPolicy = tx(
            '优先对标一线大厂百万级用户验证的头部标杆方案，给出可量化指标与极端边界防线。',
            'Benchmark against production-grade industry leaders with measurable targets and clear edge-case defenses.',
          );
          form.systemPrompt = '';
        }
      },
      { immediate: true },
    );

    function handleSave(directHire = false) {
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
        promptMode: form.promptMode,
        defaultWorkingDir: form.defaultWorkingDir.trim() || undefined,
        boundSkills: form.boundSkills,
        outputContract: {
          audience: 'both',
          userGoal:
            form.userGoal.trim() ||
            tx('向用户交付标准高质量结果', 'Deliver clear, high-quality results to the user'),
          nextSpecialistGoal:
            form.nextSpecialistGoal.trim() ||
            tx('向下一位专家提供精炼交接包', 'Provide a concise handoff package to the next specialist'),
          requiredSections: splitTags(form.requiredSectionsText),
          qualityChecklist: props.editing?.outputContract?.qualityChecklist || [
            tx('自主优先，能自己做绝不烦用户', 'Act autonomously; never bother the user unnecessarily'),
            tx('结论有据可查', 'All conclusions are backed by evidence'),
          ],
        },
        allowedCapabilities: splitLines(form.allowedText),
        forbiddenCapabilities: splitLines(form.forbiddenText),
        benchmarkPolicy: form.benchmarkPolicy.trim(),
        systemPrompt: form.systemPrompt.trim(),
      };

      if (props.editing || directHire) {
        payload.engine = form.engine;
        payload.engineConfigured = true;
        payload.model = form.model.trim() || 'default';
        payload.effort = form.effort;
        payload.sandbox = form.engine === 'codex' || form.engine === 'ocr' ? 'read-only' : form.sandbox;
      } else {
        payload.engineConfigured = false;
      }

      if (directHire) {
        payload.hireStatus = 'hired';
        payload.lockedEngine = true;
      }

      emit('submit', payload);
    }

    return () => {
      if (!props.open) return null;
      const primaryDisplay = store.primaryEngine.value?.displayName || tx('待配置', 'Not configured');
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
                    ? tx(
                        `编辑专家档案与挂载引擎：${props.editing.personaName || props.editing.name}`,
                        `Edit Role Profile & Engine: ${props.editing.personaName || props.editing.name}`,
                      )
                    : tx(
                        '手动招募新专家角色（建完后再配置挂载引擎与面试）',
                        'Create New Role (configure engine & interview afterward)',
                      )}
                </div>
                <div class="drawer-sub">
                  {tx(
                    '显示名称、目标结果契约、挂载引擎与专属 Skills 随时可调',
                    'Display name, output contract, bound engine, and skills can be adjusted anytime',
                  )}
                </div>
              </div>
              <button class="btn btn-sm" onClick={() => emit('close')}>
                {t('common.cancel')}
              </button>
            </div>

            <div class="modal-body">
              <div class="form-grid-2">
                <label class="field-mini">
                  <span>{tx('角色显示名称 / 代号（随时可改）', 'Display Name / Alias (editable anytime)')}</span>
                  <input
                    class="input"
                    value={form.personaName}
                    placeholder={tx('如：行业研究员 / 前端架构师', 'e.g., Industry Researcher / Frontend Architect')}
                    onInput={(e) => (form.personaName = (e.target as HTMLInputElement).value)}
                  />
                </label>
                <label class="field-mini">
                  <span>{tx('岗位角色名称 *', 'Role Name *')}</span>
                  <input
                    class="input"
                    value={form.name}
                    placeholder={tx('如：高并发架构师 / 安全红队专家', 'e.g., Concurrency Architect / Red-Team Expert')}
                    onInput={(e) => (form.name = (e.target as HTMLInputElement).value)}
                  />
                </label>
                <label class="field-mini">
                  <span>{tx('英文头衔（Role Title）', 'Role Title')}</span>
                  <input
                    class="input"
                    value={form.roleTitle}
                    onInput={(e) => (form.roleTitle = (e.target as HTMLInputElement).value)}
                  />
                </label>
                <label class="field-mini">
                  <span>{tx('专长侧重点标签（逗号分隔）', 'Specialty Tags (comma-separated)')}</span>
                  <input
                    class="input"
                    value={form.specialtyTagsText}
                    onInput={(e) => (form.specialtyTagsText = (e.target as HTMLInputElement).value)}
                  />
                </label>
              </div>

              <label class="field-mini" style="margin-top:10px;">
                <span>{tx('一句话定位', 'Tagline')}</span>
                <input
                  class="input"
                  value={form.tagline}
                  onInput={(e) => (form.tagline = (e.target as HTMLInputElement).value)}
                />
              </label>

              <div class="field-mini" style="margin-top:10px;">
                <span>
                  {tx(
                    '默认工作目录（选填 · 流程节点默认继承上游目录，无上游时回落此目录）',
                    'Default Working Directory (optional · workflow nodes inherit upstream dir, falling back here)',
                  )}
                </span>
                <DirectoryPicker
                  modelValue={form.defaultWorkingDir}
                  placeholder={tx(
                    '留空则跟随每次任务的运行目录（如 D:\\repo\\web）',
                    'Leave empty to follow each task directory (e.g., D:\\repo\\web)',
                  )}
                  compact
                  onUpdate:modelValue={(v) => (form.defaultWorkingDir = v)}
                />
              </div>

              <label class="field-label">
                <span>
                  {tx(
                    'Prompt 模式（新建默认 Native 精简原生模式，释放底层 Agent 能力）',
                    'Prompt Mode (defaults to Native for lean prompts that unlock agent capabilities)',
                  )}
                </span>
                <select
                  class="select"
                  value={form.promptMode}
                  onChange={(e) => (form.promptMode = (e.target as HTMLSelectElement).value as PromptMode)}
                >
                  <option value="native">
                    {tx(
                      'Native 精简原生模式（推荐 · 无冗长套话与强制 XML 协议）',
                      'Native Lean Mode (Recommended · no boilerplate or rigid XML)',
                    )}
                  </option>
                  <option value="structured">
                    {tx(
                      'Structured 结构化专家契约（含双受众契约与完整协议）',
                      'Structured Contract Mode (dual-audience contract & full protocol)',
                    )}
                  </option>
                </select>
              </label>

              {/* Engine configuration ONLY shown when editing an existing role! */}
              {props.editing ? (
                <div class="form-grid-4" style="margin-top:10px;">
                  <label class="field-mini">
                    <span>{tx('挂载引擎（API / 本地 CLI）', 'Bound Engine (API / Local CLI)')}</span>
                    <select
                      class="select"
                      value={form.engine}
                      onChange={(e) => {
                        const nextEng = (e.target as HTMLSelectElement).value as EngineType;
                        form.engine = nextEng;
                        if (nextEng === 'primary') {
                          form.model = 'default';
                        } else {
                          const found = store.toolchain.value?.engines.find((x) => x.engine === nextEng);
                          if (found?.config.defaultModel && (!form.model || form.model === 'default')) {
                            form.model = found.config.defaultModel;
                          }
                        }
                      }}
                    >
                      <option value="primary">
                        ★ {t('common.followPrimary')}
                        {store.primaryEngine.value
                          ? tx(`（${store.primaryEngine.value.displayName}）`, ` (${store.primaryEngine.value.displayName})`)
                          : ''}
                      </option>
                      {(store.toolchain.value?.engines || []).map((eng) => (
                        <option key={eng.engine} value={eng.engine}>
                          {eng.available ? '● ' : '○ '}
                          {eng.displayName} ({eng.engine})
                        </option>
                      ))}
                      {form.engine !== 'primary' &&
                        !(store.toolchain.value?.engines || []).some((e) => e.engine === form.engine) && (
                          <option value={form.engine}>{form.engine}</option>
                        )}
                    </select>
                  </label>
                  <div class="field-mini">
                    <span>{tx('模型选择（支持搜索全部模型）', 'Model (searchable)')}</span>
                    <Select
                      showSearch
                      dropdownMatchSelectWidth={false}
                      style="width:100%;"
                      value={form.model || 'default'}
                      options={roleModelOptions.value}
                      placeholder={tx('选择模型', 'Select model')}
                      onUpdate:value={(v: unknown) => (form.model = String(v ?? 'default'))}
                    />
                  </div>
                  <label class="field-mini">
                    <span>{tx('推理深度', 'Reasoning Effort')}</span>
                    <select
                      class="select"
                      value={form.effort}
                      onChange={(e) =>
                        (form.effort = (e.target as HTMLSelectElement).value as 'low' | 'medium' | 'high')
                      }
                    >
                      <option value="high">{tx('high（深度）', 'high (Deep)')}</option>
                      <option value="medium">{tx('medium（均衡）', 'medium (Balanced)')}</option>
                      <option value="low">{tx('low（快速）', 'low (Fast)')}</option>
                    </select>
                  </label>
                  <label class="field-mini">
                    <span>{tx('沙箱权限', 'Sandbox Mode')}</span>
                    <select
                      class="select"
                      value={form.engine === 'codex' || form.engine === 'ocr' ? 'read-only' : form.sandbox}
                      disabled={form.engine === 'codex' || form.engine === 'ocr'}
                      onChange={(e) => (form.sandbox = (e.target as HTMLSelectElement).value as SandboxMode)}
                    >
                      <option value="read-only">{tx('read-only（只读）', 'read-only (Read-only)')}</option>
                      <option value="workspace-write">
                        {tx('workspace-write（可写）', 'workspace-write (Writable)')}
                      </option>
                    </select>
                  </label>
                </div>
              ) : (
                <div class="module-inherit-banner" style="margin-top:10px;">
                  {tx(
                    `说明：新建角色默认「跟随主 Agent」（${primaryDisplay}），创建后也可随时在档案卡中改为独立引擎，并支持一键上岗或面试考核上岗。`,
                    `Note: New roles follow Primary Agent (${primaryDisplay}) by default. You can bind an independent engine later and hire directly or via interview.`,
                  )}
                </div>
              )}

              {/* Dual-Audience Output Contract */}
              <div class="contract-preview-card" style="margin-top:12px;">
                <div class="section-label">
                  {tx(
                    '🎯 双受众目标结果契约（给用户 + 给下一位专家）',
                    '🎯 Dual-Audience Output Contract (User + Next Specialist)',
                  )}
                </div>
                <div class="form-grid-2">
                  <label class="field-mini">
                    <span>{tx('面向用户的目标结果', 'User Deliverable Goal')}</span>
                    <input
                      class="input"
                      value={form.userGoal}
                      onInput={(e) => (form.userGoal = (e.target as HTMLInputElement).value)}
                    />
                  </label>
                  <label class="field-mini">
                    <span>{tx('面向下一位专家的交接目标', 'Downstream Handoff Goal')}</span>
                    <input
                      class="input"
                      value={form.nextSpecialistGoal}
                      onInput={(e) => (form.nextSpecialistGoal = (e.target as HTMLInputElement).value)}
                    />
                  </label>
                </div>
                <label class="field-mini" style="margin-top:8px;">
                  <span>{tx('强制必含章节（逗号分隔）', 'Required Sections (comma-separated)')}</span>
                  <input
                    class="input"
                    value={form.requiredSectionsText}
                    onInput={(e) => (form.requiredSectionsText = (e.target as HTMLInputElement).value)}
                  />
                </label>
              </div>

              <div style="margin-top:10px;display:flex;align-items:center;gap:8px;">
                <span style="font-size:11.5px;color:var(--text-secondary);">
                  {tx('标识主题色：', 'Accent Color:')}
                </span>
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
                <div class="section-label">
                  {tx('绑定本地专属 Skills（执行时自动注入规范）', 'Bind Local Skills (auto-injected at runtime)')}
                </div>
                <SkillPicker
                  skills={props.skills}
                  modelValue={form.boundSkills}
                  onUpdate:modelValue={(v) => (form.boundSkills = v)}
                />
              </div>

              <div class="form-grid-2" style="margin-top:12px;">
                <label class="field-mini">
                  <span>{tx('放权范围（允许能力，每行一条）', 'Allowed Capabilities (one per line)')}</span>
                  <textarea
                    class="textarea"
                    rows={3}
                    value={form.allowedText}
                    onInput={(e) => (form.allowedText = (e.target as HTMLTextAreaElement).value)}
                  />
                </label>
                <label class="field-mini">
                  <span>{tx('严格限权（禁区红线，每行一条）', 'Forbidden Boundaries (one per line)')}</span>
                  <textarea
                    class="textarea"
                    rows={3}
                    value={form.forbiddenText}
                    onInput={(e) => (form.forbiddenText = (e.target as HTMLTextAreaElement).value)}
                  />
                </label>
              </div>

              <label class="field-mini" style="margin-top:10px;">
                <span>{tx('System Prompt（专家人设与行为铁律）', 'System Prompt (Persona & Core Rules)')}</span>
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
                {t('common.cancel')}
              </button>
              <button
                class="btn btn-primary"
                disabled={props.saving || form.name.trim().length < 2}
                onClick={() => handleSave(false)}
              >
                {props.saving
                  ? t('common.saving')
                  : props.editing
                    ? tx('保存专家档案', 'Save Profile')
                    : tx('创建为待面试', 'Create as Candidate')}
              </button>
              {(!props.editing || props.editing.hireStatus !== 'hired') && (
                <button
                  class="btn btn-success"
                  disabled={props.saving || form.name.trim().length < 2}
                  onClick={() => handleSave(true)}
                >
                  {props.saving
                    ? t('common.saving')
                    : props.editing
                      ? tx('✅ 保存并直接录用', '✅ Save & Hire Directly')
                      : tx('⚡ 创建并直接录用', '⚡ Create & Hire Directly')}
                </button>
              )}
            </div>
          </div>
        </div>
      );
    };
  },
});
