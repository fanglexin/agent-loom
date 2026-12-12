import { defineComponent, reactive, ref, watch } from 'vue';
import { ChevronDown, ChevronUp, Plus, X } from 'lucide-vue-next';
import type { EngineType, HireStatus, SandboxMode } from '../../../shared/types';
import { specialistsApi } from '../../api/specialistsApi';
import { useGuildStore } from '../../composables/useGuildStore';
import { DirectoryPicker } from '../common/DirectoryPicker';
import { SegmentedControl } from '../ui/MagpiePrimitives';

interface RoleQuickTemplate {
  label: string;
  name: string;
  tagline: string;
  tags: string;
  sandbox: SandboxMode;
  prompt: string;
}

const QUICK_TEMPLATES: RoleQuickTemplate[] = [
  {
    label: '全栈开发',
    name: '全栈开发工程师',
    tagline: '负责端到端需求拆解、前后端实现与自测验证',
    tags: 'TypeScript, 全栈, 工程落地',
    sandbox: 'workspace-write',
    prompt: '你是资深全栈开发工程师。收到任务后先理清最小可行方案，直接高质量完成代码实现与测试验证，保持改动克制、清晰、可维护。',
  },
  {
    label: '前端工程',
    name: '前端工程师',
    tagline: '负责组件架构、交互体验打磨与性能优化',
    tags: 'Vue, React, CSS, 交互体验',
    sandbox: 'workspace-write',
    prompt: '你是资深前端工程师，擅长组件设计、排版细节与性能调优。优先保持代码简洁与视觉一致，避免引入冗余依赖和布局抖动。',
  },
  {
    label: '后端架构',
    name: '后端架构师',
    tagline: '负责接口契约、数据建模与稳定性设计',
    tags: 'API, 数据库, 高可用',
    sandbox: 'workspace-write',
    prompt: '你是资深后端架构师，关注数据一致性、边界容错、鉴权安全与接口向后兼容，给出的方案可直接落地并附带验证方法。',
  },
  {
    label: '代码审查',
    name: '代码审查官',
    tagline: '只读审查代码变更，排查逻辑漏洞与回归风险',
    tags: 'Code Review, 安全, 质量把关',
    sandbox: 'read-only',
    prompt: '你是严谨的代码审查官（只读不改代码）。聚焦真实缺陷、边界漏洞、并发安全与性能回归，逐条指出文件行号与具体修复建议，不说空话。',
  },
  {
    label: '产品策划',
    name: '产品经理',
    tagline: '梳理需求场景、交互流程与验收标准',
    tags: 'PRD, 交互流程, 验收标准',
    sandbox: 'read-only',
    prompt: '你是资深产品经理，擅长把模糊想法收敛成清晰的用户场景、信息架构、边界条件和可验证的验收清单。',
  },
  {
    label: '测试验收',
    name: '测试工程师',
    tagline: '编写自动化测试用例，覆盖核心路径与异常边界',
    tags: '自动化测试, E2E, 回归验证',
    sandbox: 'workspace-write',
    prompt: '你是资深测试工程师，擅长设计高覆盖率的单测与端到端用例，重点覆盖空态、异常输入、并发与跨平台边界场景。',
  },
];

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
        store.showToast('请输入角色名称（至少 2 个字符）');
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
            ? `已创建并上岗「${created.name}」`
            : `已创建待面试角色「${created.name}」`,
        );
        emit('created', created);
        emit('close');
      } catch (err) {
        store.showToast(`创建失败：${(err as Error).message}`);
      } finally {
        saving.value = false;
      }
    }

    return () => {
      if (!props.open) return null;
      const availableEngines = (store.toolchain.value?.engines || []).filter(
        (e) => e.engine !== 'deterministic',
      );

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
            aria-label="手动快速新建角色"
            onKeydown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                e.preventDefault();
                void handleSubmit();
              }
            }}
          >
            <div class="wh-modal-head">
              <div class="wh-modal-title">手动快速新建角色</div>
              <button type="button" class="wh-icon-btn" title="关闭" onClick={() => emit('close')}>
                <X size={15} />
              </button>
            </div>

            <div class="wh-modal-body">
              {/* One-click quick templates */}
              <div style="display:flex;flex-direction:column;gap:6px;">
                <span class="wh-field-label">快捷模板（点一下自动填充，也可直接手写）</span>
                <div style="display:flex;flex-wrap:wrap;gap:6px;">
                  {QUICK_TEMPLATES.map((tpl) => (
                    <button
                      key={tpl.label}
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
                    <span class="wh-field-label">角色名称 *</span>
                    <input
                      class="wh-input"
                      autofocus
                      placeholder="例如：前端工程师 / 魏徵 · 代码审查官"
                      value={form.name}
                      onInput={(e) => (form.name = (e.target as HTMLInputElement).value)}
                    />
                  </label>

                  <label class="wh-field">
                    <span class="wh-field-label">职责说明 / 提示词（选填，留空自动生成默认指令）</span>
                    <textarea
                      class="wh-input"
                      style="height:84px;padding:8px 9px;resize:vertical;line-height:1.5;"
                      placeholder="用一两句话说明这个角色擅长什么、需要注意什么要求…"
                      value={form.systemPrompt}
                      onInput={(e) => (form.systemPrompt = (e.target as HTMLTextAreaElement).value)}
                    />
                  </label>

                  <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;padding-top:2px;">
                    <div style="display:flex;flex-direction:column;gap:2px;">
                      <span class="wh-field-label" style="color:var(--text-primary);">创建后状态</span>
                      <span style="font-size:11.5px;color:var(--text-muted);">
                        默认直接上岗，立即可参与问答和任务流程
                      </span>
                    </div>
                    <SegmentedControl
                      modelValue={form.hireStatus}
                      options={[
                        { value: 'hired', label: '直接上岗' },
                        { value: 'candidate', label: '待面试' },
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
                      <span>更多选项（引擎、权限、标签、目录）</span>
                    </button>

                    {showAdvanced.value && (
                      <div style="display:flex;flex-direction:column;gap:10px;margin-top:10px;">
                        <div class="wh-editor-grid">
                          <label class="wh-field">
                            <span class="wh-field-label">挂载引擎</span>
                            <select
                              class="wh-select"
                              value={form.engine}
                              onChange={(e) =>
                                (form.engine = (e.target as HTMLSelectElement).value as EngineType)
                              }
                            >
                              <option value="primary">
                                跟随主 Agent（{store.primaryEngine.value?.displayName || '未配置'}）
                              </option>
                              {availableEngines.map((eng) => (
                                <option key={eng.engine} value={eng.engine}>
                                  {eng.displayName}
                                </option>
                              ))}
                            </select>
                          </label>

                          <div class="wh-field">
                            <span class="wh-field-label">沙箱权限</span>
                            <SegmentedControl
                              modelValue={form.sandbox}
                              options={[
                                { value: 'workspace-write', label: '可写工作区' },
                                { value: 'read-only', label: '只读' },
                              ]}
                              onUpdate:modelValue={(v) => (form.sandbox = v as SandboxMode)}
                            />
                          </div>
                        </div>

                        <div class="wh-editor-grid">
                          <label class="wh-field">
                            <span class="wh-field-label">一句话简介</span>
                            <input
                              class="wh-input"
                              placeholder="展示在名册卡片上的简短定位"
                              value={form.tagline}
                              onInput={(e) => (form.tagline = (e.target as HTMLInputElement).value)}
                            />
                          </label>
                          <label class="wh-field">
                            <span class="wh-field-label">专长标签（逗号分隔）</span>
                            <input
                              class="wh-input"
                              placeholder="例如：Vue, TypeScript, 性能优化"
                              value={form.specialtyTagsText}
                              onInput={(e) =>
                                (form.specialtyTagsText = (e.target as HTMLInputElement).value)
                              }
                            />
                          </label>
                        </div>

                        <div class="wh-field">
                          <span class="wh-field-label">默认工作目录（选填）</span>
                          <DirectoryPicker
                            modelValue={form.defaultWorkingDir}
                            placeholder="留空则跟随每次任务的运行目录"
                            compact
                            onUpdate:modelValue={(v) => (form.defaultWorkingDir = v)}
                          />
                        </div>
                      </div>
                    )}
                  </div>

                  <div class="wh-editor-foot">
                    <span style="font-size:11.5px;color:var(--text-muted);">
                      支持 Ctrl+Enter 快速提交 · 建完随时可改
                    </span>
                    <div style="display:flex;gap:6px;">
                      <button type="button" class="wh-pill-btn" onClick={() => emit('close')}>
                        取消
                      </button>
                      <button
                        type="button"
                        class="wh-pill-btn is-primary"
                        disabled={saving.value || form.name.trim().length < 2}
                        onClick={handleSubmit}
                      >
                        <Plus size={13} />
                        <span>{saving.value ? '创建中…' : '立即创建'}</span>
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
