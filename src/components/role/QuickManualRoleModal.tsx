import { defineComponent, reactive, ref, watch } from 'vue';
import { ChevronDown, ChevronUp, Plus, X } from 'lucide-vue-next';
import type { EngineType, HireStatus, SandboxMode } from '../../../shared/types';
import { specialistsApi } from '../../api/specialistsApi';
import { useGuildStore } from '../../composables/useGuildStore';
import { t, tx } from '../../i18n';
import { DirectoryPicker } from '../common/DirectoryPicker';
import { SegmentedControl } from '../ui/MagpiePrimitives';

interface RoleQuickTemplate {
  id: string;
  label: string;
  name: string;
  tagline: string;
  tags: string;
  sandbox: SandboxMode;
  prompt: string;
}

function getQuickTemplates(): RoleQuickTemplate[] {
  return [
    {
      id: 'fullstack',
      label: tx('全栈开发', 'Full-Stack'),
      name: tx('全栈开发工程师', 'Full-Stack Engineer'),
      tagline: tx(
        '负责端到端需求拆解、前后端实现与自测验证',
        'End-to-end requirement breakdown, frontend/backend implementation, and self-testing',
      ),
      tags: tx('TypeScript, 全栈, 工程落地', 'TypeScript, Full-Stack, Delivery'),
      sandbox: 'workspace-write',
      prompt: tx(
        '你是资深全栈开发工程师。收到任务后先理清最小可行方案，直接高质量完成代码实现与测试验证，保持改动克制、清晰、可维护。',
        'You are a senior full-stack engineer. Clarify the minimal viable plan first, then implement and test cleanly with minimal, maintainable changes.',
      ),
    },
    {
      id: 'frontend',
      label: tx('前端工程', 'Frontend'),
      name: tx('前端工程师', 'Frontend Engineer'),
      tagline: tx(
        '负责组件架构、交互体验打磨与性能优化',
        'Component architecture, interaction polish, and performance optimization',
      ),
      tags: tx('Vue, React, CSS, 交互体验', 'Vue, React, CSS, UX'),
      sandbox: 'workspace-write',
      prompt: tx(
        '你是资深前端工程师，擅长组件设计、排版细节与性能调优。优先保持代码简洁与视觉一致，避免引入冗余依赖和布局抖动。',
        'You are a senior frontend engineer skilled in component architecture, UI craft, and performance tuning. Keep code clean, visually consistent, and free of layout shift or bloat.',
      ),
    },
    {
      id: 'backend',
      label: tx('后端架构', 'Backend'),
      name: tx('后端架构师', 'Backend Architect'),
      tagline: tx(
        '负责接口契约、数据建模与稳定性设计',
        'API contracts, data modeling, and reliability engineering',
      ),
      tags: tx('API, 数据库, 高可用', 'API, Database, High Availability'),
      sandbox: 'workspace-write',
      prompt: tx(
        '你是资深后端架构师，关注数据一致性、边界容错、鉴权安全与接口向后兼容，给出的方案可直接落地并附带验证方法。',
        'You are a senior backend architect focused on data consistency, fault tolerance, auth security, and backward-compatible APIs. Deliver actionable designs with verification steps.',
      ),
    },
    {
      id: 'reviewer',
      label: tx('代码审查', 'Code Review'),
      name: tx('代码审查官', 'Code Reviewer'),
      tagline: tx(
        '只读审查代码变更，排查逻辑漏洞与回归风险',
        'Read-only code review for logic bugs, security issues, and regression risks',
      ),
      tags: tx('Code Review, 安全, 质量把关', 'Code Review, Security, Quality'),
      sandbox: 'read-only',
      prompt: tx(
        '你是严谨的代码审查官（只读不改代码）。聚焦真实缺陷、边界漏洞、并发安全与性能回归，逐条指出文件行号与具体修复建议，不说空话。',
        'You are a rigorous read-only code reviewer. Focus on real bugs, edge cases, concurrency safety, and performance regressions with exact file/line references and concrete fixes.',
      ),
    },
    {
      id: 'pm',
      label: tx('产品策划', 'Product'),
      name: tx('产品经理', 'Product Manager'),
      tagline: tx(
        '梳理需求场景、交互流程与验收标准',
        'User scenarios, interaction flows, and acceptance criteria',
      ),
      tags: tx('PRD, 交互流程, 验收标准', 'PRD, UX Flow, Acceptance Criteria'),
      sandbox: 'read-only',
      prompt: tx(
        '你是资深产品经理，擅长把模糊想法收敛成清晰的用户场景、信息架构、边界条件和可验证的验收清单。',
        'You are a senior product manager who turns ambiguous ideas into clear user scenarios, information architecture, edge cases, and verifiable acceptance checklists.',
      ),
    },
    {
      id: 'qa',
      label: tx('测试验收', 'QA / Testing'),
      name: tx('测试工程师', 'QA Engineer'),
      tagline: tx(
        '编写自动化测试用例，覆盖核心路径与异常边界',
        'Automated test design covering critical paths and edge cases',
      ),
      tags: tx('自动化测试, E2E, 回归验证', 'Test Automation, E2E, Regression'),
      sandbox: 'workspace-write',
      prompt: tx(
        '你是资深测试工程师，擅长设计高覆盖率的单测与端到端用例，重点覆盖空态、异常输入、并发与跨平台边界场景。',
        'You are a senior QA engineer skilled in unit and E2E test suites, covering empty states, invalid inputs, concurrency, and cross-platform edge cases.',
      ),
    },
  ];
}

export const QuickManualRoleModal = defineComponent({
  name: 'QuickManualRoleModal',
  props: {
    open: { type: Boolean, required: true },
  },
  emits: ['close', 'created'],
  setup(props, { emit }) {
    const store = useGuildStore();
    const saving = ref(false);
    const showAdvanced = ref(false);
    const form = reactive({
      name: '',
      tagline: '',
      systemPrompt: '',
      hireStatus: 'hired' as HireStatus,
      engine: 'primary' as EngineType,
      sandbox: 'workspace-write' as SandboxMode,
      specialtyTagsText: '',
      defaultWorkingDir: '',
    });

    watch(
      () => props.open,
      (isOpen) => {
        if (isOpen) {
          form.name = '';
          form.tagline = '';
          form.systemPrompt = '';
          form.hireStatus = 'hired';
          form.engine = 'primary';
          form.sandbox = 'workspace-write';
          form.specialtyTagsText = '';
          form.defaultWorkingDir = '';
          showAdvanced.value = false;
        }
      },
    );

    function applyTemplate(tpl: RoleQuickTemplate) {
      form.name = tpl.name;
      form.tagline = tpl.tagline;
      form.systemPrompt = tpl.prompt;
      form.sandbox = tpl.sandbox;
      form.specialtyTagsText = tpl.tags;
    }

    async function handleSubmit() {
      const cleanName = form.name.trim();
      if (cleanName.length < 2) {
        store.showToast(
          tx('请输入角色名称（至少 2 个字符）', 'Please enter a role name (at least 2 characters)'),
        );
        return;
      }
      saving.value = true;
      try {
        const tags = form.specialtyTagsText
          .split(/[,，、]/)
          .map((s) => s.trim())
          .filter(Boolean);
        const created = await specialistsApi.create({
          name: cleanName,
          personaName: cleanName,
          tagline: form.tagline.trim() || undefined,
          systemPrompt: form.systemPrompt.trim() || undefined,
          hireStatus: form.hireStatus,
          engine: form.engine,
          sandbox: form.sandbox,
          promptMode: 'native',
          specialtyTags: tags,
          defaultWorkingDir: form.defaultWorkingDir.trim() || undefined,
        });
        await Promise.all([store.refreshSpecialists(), store.refreshStorage()]);
        store.showToast(
          form.hireStatus === 'hired'
            ? tx(`已创建并上岗「${created.name}」`, `Created and hired "${created.name}"`)
            : tx(`已创建待面试角色「${created.name}」`, `Created candidate role "${created.name}"`),
        );
        emit('created', created);
        emit('close');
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
      const availableEngines = (store.toolchain.value?.engines || []).filter(
        (e) => e.engine !== 'deterministic',
      );
      const templates = getQuickTemplates();
      const primaryDisplay = store.primaryEngine.value?.displayName || tx('未配置', 'Not configured');

      return (
        <div
          class="wh-modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) emit('close');
          }}
        >
          <div
            class="wh-modal"
            style="max-width:560px;"
            role="dialog"
            aria-modal="true"
            aria-label={tx('手动快速新建角色', 'Quick Manual Role Creation')}
            onKeydown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                e.preventDefault();
                void handleSubmit();
              }
            }}
          >
            <div class="wh-modal-head">
              <div class="wh-modal-title">{tx('手动快速新建角色', 'Quick Manual Role Creation')}</div>
              <button
                type="button"
                class="wh-icon-btn"
                title={t('common.close')}
                onClick={() => emit('close')}
              >
                <X size={15} />
              </button>
            </div>

            <div class="wh-modal-body">
              {/* One-click quick templates */}
              <div style="display:flex;flex-direction:column;gap:6px;">
                <span class="wh-field-label">
                  {tx(
                    '快捷模板（点一下自动填充，也可直接手写）',
                    'Quick Templates (click to autofill, or type manually)',
                  )}
                </span>
                <div style="display:flex;flex-wrap:wrap;gap:6px;">
                  {templates.map((tpl) => (
                    <button
                      key={tpl.id}
                      type="button"
                      class={`wh-pill-btn ${form.name === tpl.name ? 'is-primary' : ''}`}
                      style="height:26px;"
                      onClick={() => applyTemplate(tpl)}
                    >
                      {tpl.label}
                    </button>
                  ))}
                </div>
              </div>

              <div class="wh-list">
                <div class="wh-editor" style="background:var(--bg-surface);">
                  <label class="wh-field">
                    <span class="wh-field-label">{tx('角色名称 *', 'Role Name *')}</span>
                    <input
                      class="wh-input"
                      autofocus
                      placeholder={tx('例如：前端工程师 / 代码审查官', 'e.g., Frontend Engineer / Code Reviewer')}
                      value={form.name}
                      onInput={(e) => (form.name = (e.target as HTMLInputElement).value)}
                    />
                  </label>

                  <label class="wh-field">
                    <span class="wh-field-label">
                      {tx(
                        '职责说明 / 提示词（选填，留空自动生成默认指令）',
                        'Responsibilities / Prompt (optional; auto-generated if empty)',
                      )}
                    </span>
                    <textarea
                      class="wh-input"
                      style="height:84px;padding:8px 9px;resize:vertical;line-height:1.5;"
                      placeholder={tx(
                        '用一两句话说明这个角色擅长什么、需要注意什么要求…',
                        'Briefly describe what this role excels at and key requirements…',
                      )}
                      value={form.systemPrompt}
                      onInput={(e) => (form.systemPrompt = (e.target as HTMLTextAreaElement).value)}
                    />
                  </label>

                  <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;padding-top:2px;">
                    <div style="display:flex;flex-direction:column;gap:2px;">
                      <span class="wh-field-label" style="color:var(--text-primary);">
                        {tx('创建后状态', 'Initial Status')}
                      </span>
                      <span style="font-size:11.5px;color:var(--text-muted);">
                        {tx(
                          '默认直接上岗，立即可参与问答和任务流程',
                          'Hired by default — ready for Q&A and workflows immediately',
                        )}
                      </span>
                    </div>
                    <SegmentedControl
                      modelValue={form.hireStatus}
                      options={[
                        { value: 'hired', label: tx('直接上岗', 'Hire Directly') },
                        { value: 'candidate', label: tx('待面试', 'Candidate') },
                      ]}
                      onUpdate:modelValue={(v) => (form.hireStatus = v as HireStatus)}
                    />
                  </div>

                  {/* Collapsible Advanced Options */}
                  <div style="border-top:1px solid var(--wh-line-2);padding-top:8px;">
                    <button
                      type="button"
                      class="wh-pill-btn is-ghost"
                      style="height:24px;padding:0 8px;font-size:11.5px;"
                      onClick={() => (showAdvanced.value = !showAdvanced.value)}
                    >
                      {showAdvanced.value ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                      <span>
                        {tx(
                          '更多选项（引擎、权限、标签、目录）',
                          'More options (engine, sandbox, tags, directory)',
                        )}
                      </span>
                    </button>

                    {showAdvanced.value && (
                      <div style="display:flex;flex-direction:column;gap:10px;margin-top:10px;">
                        <div class="wh-editor-grid">
                          <label class="wh-field">
                            <span class="wh-field-label">{tx('挂载引擎', 'Bound Engine')}</span>
                            <select
                              class="wh-select"
                              value={form.engine}
                              onChange={(e) =>
                                (form.engine = (e.target as HTMLSelectElement).value as EngineType)
                              }
                            >
                              <option value="primary">
                                {tx(
                                  `跟随主 Agent（${primaryDisplay}）`,
                                  `Follow Primary Agent (${primaryDisplay})`,
                                )}
                              </option>
                              {availableEngines.map((eng) => (
                                <option key={eng.engine} value={eng.engine}>
                                  {eng.displayName}
                                </option>
                              ))}
                            </select>
                          </label>

                          <div class="wh-field">
                            <span class="wh-field-label">{tx('沙箱权限', 'Sandbox Mode')}</span>
                            <SegmentedControl
                              modelValue={form.sandbox}
                              options={[
                                { value: 'workspace-write', label: tx('可写工作区', 'Workspace Write') },
                                { value: 'read-only', label: t('common.readOnly') },
                              ]}
                              onUpdate:modelValue={(v) => (form.sandbox = v as SandboxMode)}
                            />
                          </div>
                        </div>

                        <div class="wh-editor-grid">
                          <label class="wh-field">
                            <span class="wh-field-label">{tx('一句话简介', 'Tagline')}</span>
                            <input
                              class="wh-input"
                              placeholder={tx(
                                '展示在名册卡片上的简短定位',
                                'Short summary displayed on the role card',
                              )}
                              value={form.tagline}
                              onInput={(e) => (form.tagline = (e.target as HTMLInputElement).value)}
                            />
                          </label>
                          <label class="wh-field">
                            <span class="wh-field-label">
                              {tx('专长标签（逗号分隔）', 'Specialty Tags (comma-separated)')}
                            </span>
                            <input
                              class="wh-input"
                              placeholder={tx(
                                '例如：Vue, TypeScript, 性能优化',
                                'e.g., Vue, TypeScript, Performance',
                              )}
                              value={form.specialtyTagsText}
                              onInput={(e) =>
                                (form.specialtyTagsText = (e.target as HTMLInputElement).value)
                              }
                            />
                          </label>
                        </div>

                        <div class="wh-field">
                          <span class="wh-field-label">
                            {tx('默认工作目录（选填）', 'Default Working Directory (optional)')}
                          </span>
                          <DirectoryPicker
                            modelValue={form.defaultWorkingDir}
                            placeholder={tx(
                              '留空则跟随每次任务的运行目录',
                              'Leave empty to follow each task working directory',
                            )}
                            compact
                            onUpdate:modelValue={(v) => (form.defaultWorkingDir = v)}
                          />
                        </div>
                      </div>
                    )}
                  </div>

                  <div class="wh-editor-foot">
                    <span style="font-size:11.5px;color:var(--text-muted);">
                      {tx(
                        '支持 Ctrl+Enter 快速提交 · 建完随时可改',
                        'Press Ctrl+Enter to submit · Editable anytime',
                      )}
                    </span>
                    <div style="display:flex;gap:6px;">
                      <button type="button" class="wh-pill-btn" onClick={() => emit('close')}>
                        {t('common.cancel')}
                      </button>
                      <button
                        type="button"
                        class="wh-pill-btn is-primary"
                        disabled={saving.value || form.name.trim().length < 2}
                        onClick={handleSubmit}
                      >
                        <Plus size={13} />
                        <span>{saving.value ? t('common.creating') : tx('立即创建', 'Create Now')}</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      );
    };
  },
});
