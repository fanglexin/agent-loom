import { Select } from 'ant-design-vue';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Edit3,
  FolderOpen,
  MessageSquare,
  Pencil,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
  Zap,
} from 'lucide-vue-next';
import { computed, defineComponent, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { getEngineModelOptions } from '../../../shared/modelPresets';
import type { EngineType, SpecialistProfile } from '../../../shared/types';
import { specialistsApi } from '../../api/specialistsApi';
import { useGuildStore } from '../../composables/useGuildStore';

const HIRE_META: Record<SpecialistProfile['hireStatus'], { label: string; cls: string }> = {
  hired: { label: '已正式上岗', cls: 'pill-hired' },
  probation: { label: '试用期观察', cls: 'pill-probation' },
  candidate: { label: '待面试考核', cls: 'pill-candidate' },
  rejected: { label: '已淘汰', cls: 'pill-rejected' },
};

const EFFORT_LABELS: Record<SpecialistProfile['effort'], string> = {
  low: '低 (快速)',
  medium: '中 (均衡)',
  high: '高 (深度)',
};

const SANDBOX_LABELS: Record<SpecialistProfile['sandbox'], string> = {
  'read-only': '只读沙箱',
  'workspace-write': '工作区可写',
};

export const RoleDetailDrawer = defineComponent({
  name: 'RoleDetailDrawer',
  props: {
    specialist: { type: Object as () => SpecialistProfile | null, default: null },
    lessonCount: { type: Number, default: 0 },
    artifactCount: { type: Number, default: 0 },
  },
  emits: ['close', 'edit', 'clone', 'interview', 'direct-hire', 'consult', 'add-to-flow', 'delete'],
  setup(props, { emit }) {
    const store = useGuildStore();
    const switchingEngine = ref(false);
    const switchingModel = ref(false);

    // Inline editing state for Allowed / Forbidden capabilities
    const editingBounds = ref(false);
    const savingBounds = ref(false);
    const draftAllowed = ref<string[]>([]);
    const draftForbidden = ref<string[]>([]);

    // Inline editing state for System Prompt
    const promptExpanded = ref(true);
    const editingPrompt = ref(false);
    const savingPrompt = ref(false);
    const draftPrompt = ref('');

    watch(
      () => props.specialist?.id,
      () => {
        editingBounds.value = false;
        editingPrompt.value = false;
        promptExpanded.value = true;
      },
    );

    function startEditBounds() {
      const sp = props.specialist;
      if (!sp) return;
      draftAllowed.value = [...(sp.allowedCapabilities || [])];
      draftForbidden.value = [...(sp.forbiddenCapabilities || [])];
      editingBounds.value = true;
    }

    async function saveBounds() {
      const sp = props.specialist;
      if (!sp) return;
      savingBounds.value = true;
      try {
        const cleanAllowed = draftAllowed.value.map((s) => s.trim()).filter(Boolean);
        const cleanForbidden = draftForbidden.value.map((s) => s.trim()).filter(Boolean);
        await specialistsApi.update(sp.id, {
          allowedCapabilities: cleanAllowed,
          forbiddenCapabilities: cleanForbidden,
        });
        await store.refreshSpecialists();
        editingBounds.value = false;
        store.showToast(`已更新「${sp.personaName || sp.name}」的允许职责与禁止红线`);
      } catch (err) {
        store.showToast(`保存失败：${(err as Error).message}`);
      } finally {
        savingBounds.value = false;
      }
    }

    function startEditPrompt() {
      const sp = props.specialist;
      if (!sp) return;
      draftPrompt.value = sp.systemPrompt || '';
      promptExpanded.value = true;
      editingPrompt.value = true;
    }

    async function savePrompt() {
      const sp = props.specialist;
      if (!sp) return;
      savingPrompt.value = true;
      try {
        await specialistsApi.update(sp.id, {
          systemPrompt: draftPrompt.value.trim(),
        });
        await store.refreshSpecialists();
        editingPrompt.value = false;
        store.showToast(`已更新「${sp.personaName || sp.name}」的系统提示词`);
      } catch (err) {
        store.showToast(`保存系统提示词失败：${(err as Error).message}`);
      } finally {
        savingPrompt.value = false;
      }
    }

    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && props.specialist) {
        if (editingPrompt.value) {
          editingPrompt.value = false;
          return;
        }
        if (editingBounds.value) {
          editingBounds.value = false;
          return;
        }
        emit('close');
      }
    }

    onMounted(() => window.addEventListener('keydown', onKeyDown));
    onBeforeUnmount(() => window.removeEventListener('keydown', onKeyDown));

    const effectiveEngineInfo = computed(() => {
      const engId = props.specialist?.engine;
      if (!engId || engId === 'primary') return store.primaryEngine.value;
      return store.toolchain.value?.engines.find((e) => e.engine === engId) || null;
    });

    const modelOptions = computed(() => getEngineModelOptions(effectiveEngineInfo.value, true));

    async function quickSwitchEngine(nextEngine: EngineType) {
      const sp = props.specialist;
      if (!sp || !nextEngine || nextEngine === sp.engine) return;
      switchingEngine.value = true;
      try {
        const engInfo =
          nextEngine === 'primary'
            ? null
            : store.toolchain.value?.engines.find((e) => e.engine === nextEngine);
        await specialistsApi.update(sp.id, {
          engine: nextEngine,
          engineConfigured: true,
          model: nextEngine === 'primary' ? 'default' : engInfo?.config.defaultModel || 'default',
        });
        await store.refreshSpecialists();
        store.showToast(
          `已将「${sp.personaName || sp.name}」切换至 ${store.formatEngineLabel(nextEngine)}`,
        );
      } catch (err) {
        store.showToast(`切换引擎失败：${(err as Error).message}`);
      } finally {
        switchingEngine.value = false;
      }
    }

    async function quickSwitchModel(nextModel: string) {
      const sp = props.specialist;
      if (!sp) return;
      const clean = (nextModel || '').trim() || 'default';
      if (clean === (sp.model || 'default')) return;
      switchingModel.value = true;
      try {
        await specialistsApi.update(sp.id, { model: clean });
        await store.refreshSpecialists();
        store.showToast(`已将「${sp.personaName || sp.name}」模型切换为 ${clean}`);
      } catch (err) {
        store.showToast(`切换模型失败：${(err as Error).message}`);
      } finally {
        switchingModel.value = false;
      }
    }

    return () => {
      const sp = props.specialist;
      if (!sp) return null;

      const hire = HIRE_META[sp.hireStatus] || HIRE_META.candidate;
      const avatarChar = (sp.personaName || sp.name || '专').trim().slice(0, 1);
      const tags = sp.specialtyTags || [];
      const skills = sp.boundSkills || [];
      const scored = sp.interviewHistory.find((a) => a.score !== null);
      const latestScore = scored?.score ?? null;
      const needsEngine = sp.engineConfigured === false;

      return (
        <div
          class="drawer-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) emit('close');
          }}
        >
          <aside class="drawer-panel role-detail-drawer" role="dialog" aria-label={sp.personaName || sp.name}>
            <div class="role-drawer-stripe" style={{ background: sp.color }} />

            <div class="drawer-header">
              <div class="role-drawer-head-left">
                <div class="persona-avatar" style={{ background: sp.color }}>
                  {avatarChar}
                </div>
                <div class="persona-identity">
                  <div class="role-drawer-title-row">
                    <span class="drawer-title">{sp.personaName || sp.name}</span>
                    <span class={`pill ${hire.cls}`}>{hire.label}</span>
                    {sp.isMetaInterviewer && <span class="pill pill-soft">主考官</span>}
                  </div>
                  <div class="drawer-sub">
                    {sp.name}
                    {sp.roleTitle && sp.roleTitle !== sp.name ? ` · ${sp.roleTitle}` : ''} · v{sp.version}
                  </div>
                </div>
              </div>
              <button
                class="btn btn-sm role-drawer-close"
                title="关闭详情 (Esc)"
                onClick={() => emit('close')}
              >
                <X size={15} />
              </button>
            </div>

            <div class="drawer-body role-drawer-body">
              {/* Tagline & Specialty Tags */}
              <section class="role-drawer-section">
                <p class="role-drawer-tagline">{sp.tagline || '暂无角色简介'}</p>
                {tags.length > 0 && (
                  <div class="persona-tags">
                    {tags.map((t) => (
                      <span key={t} class="focus-chip">
                        {t}
                      </span>
                    ))}
                  </div>
                )}
              </section>

              {/* Key Stats Strip */}
              <section class="role-drawer-stats tabular">
                <div class="role-stat-box">
                  <span class="role-stat-label">面试战绩</span>
                  <strong class="role-stat-val">
                    {sp.interviewHistory.length} 次
                    {latestScore !== null ? ` · ${latestScore}分` : ''}
                  </strong>
                </div>
                <div class="role-stat-box">
                  <span class="role-stat-label">沉淀经验</span>
                  <strong class="role-stat-val">{props.lessonCount} 条</strong>
                </div>
                <div class="role-stat-box">
                  <span class="role-stat-label">历史产物</span>
                  <strong class="role-stat-val">{props.artifactCount} 份</strong>
                </div>
              </section>

              {/* Runtime Configuration */}
              <section class="role-drawer-section">
                <div class="section-label">运行与引擎配置</div>
                <div class="role-drawer-config-card">
                  <div class="role-drawer-config-grid">
                    <label class="role-config-field">
                      <span class="role-config-label">挂载引擎</span>
                      <select
                        class={`select ${needsEngine ? 'select-warning' : ''}`}
                        disabled={switchingEngine.value}
                        value={sp.engine || 'primary'}
                        onChange={(e) =>
                          void quickSwitchEngine((e.target as HTMLSelectElement).value as EngineType)
                        }
                      >
                        <option value="primary">
                          ★ 跟随主 Agent
                          {store.primaryEngine.value ? ` (${store.primaryEngine.value.displayName})` : ''}
                        </option>
                        {(store.toolchain.value?.engines || []).map((eng) => (
                          <option key={eng.engine} value={eng.engine}>
                            {eng.available ? '● ' : '○ '}
                            {eng.displayName}
                          </option>
                        ))}
                        {sp.engine &&
                          sp.engine !== 'primary' &&
                          !(store.toolchain.value?.engines || []).some((e) => e.engine === sp.engine) && (
                            <option value={sp.engine}>{sp.engine}</option>
                          )}
                      </select>
                    </label>

                    <div class="role-config-field">
                      <span class="role-config-label">使用模型</span>
                      <Select
                        size="small"
                        showSearch
                        dropdownMatchSelectWidth={false}
                        style="width:100%;"
                        value={sp.model || 'default'}
                        options={modelOptions.value}
                        loading={switchingModel.value}
                        disabled={switchingModel.value}
                        onUpdate:value={(v: unknown) => {
                          void quickSwitchModel(String(v ?? 'default'));
                        }}
                      />
                    </div>
                  </div>

                  <div class="role-runtime-pills">
                    <span class="pill pill-soft">推理强度：{EFFORT_LABELS[sp.effort] || sp.effort}</span>
                    <span class="pill pill-soft">沙箱：{SANDBOX_LABELS[sp.sandbox] || sp.sandbox}</span>
                    <span class="pill pill-soft">
                      模式：{sp.promptMode === 'structured' ? '结构化契约' : '原生精简'}
                    </span>
                  </div>

                  {sp.defaultWorkingDir && (
                    <div class="role-workdir-row" title={sp.defaultWorkingDir}>
                      <FolderOpen size={13} />
                      <span class="mono">{sp.defaultWorkingDir}</span>
                    </div>
                  )}
                </div>
              </section>

              {/* Capabilities: Allowed & Forbidden (Inline Editable) */}
              <section class="role-drawer-section">
                <div class="role-section-head-row">
                  <div class="section-label" style="margin:0;">职责与红线边界</div>
                  {!editingBounds.value ? (
                    <button
                      type="button"
                      class="btn btn-sm role-inline-edit-btn"
                      onClick={startEditBounds}
                    >
                      <Pencil size={12} />
                      编辑允许 / 红线
                    </button>
                  ) : (
                    <div class="role-inline-edit-actions">
                      <button
                        type="button"
                        class="btn btn-sm"
                        disabled={savingBounds.value}
                        onClick={() => (editingBounds.value = false)}
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        class="btn btn-sm btn-primary"
                        disabled={savingBounds.value}
                        onClick={() => void saveBounds()}
                      >
                        <Check size={12} />
                        {savingBounds.value ? '保存中…' : '保存'}
                      </button>
                    </div>
                  )}
                </div>

                {!editingBounds.value ? (
                  <div class="role-drawer-bounds">
                    <div class="role-bound-card ok">
                      <div class="role-bound-head">
                        <ShieldCheck size={14} />
                        <span>允许 ({sp.allowedCapabilities.length})</span>
                      </div>
                      {sp.allowedCapabilities.length === 0 ? (
                        <div class="role-empty-hint">暂未设置，点击右上角编辑添加</div>
                      ) : (
                        <ul class="role-bound-list">
                          {sp.allowedCapabilities.map((item, idx) => (
                            <li key={idx}>{item}</li>
                          ))}
                        </ul>
                      )}
                    </div>

                    <div class="role-bound-card no">
                      <div class="role-bound-head">
                        <ShieldAlert size={14} />
                        <span>红线 / 禁区 ({sp.forbiddenCapabilities.length})</span>
                      </div>
                      {sp.forbiddenCapabilities.length === 0 ? (
                        <div class="role-empty-hint">暂未设置，点击右上角编辑添加</div>
                      ) : (
                        <ul class="role-bound-list">
                          {sp.forbiddenCapabilities.map((item, idx) => (
                            <li key={idx}>{item}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>
                ) : (
                  <div class="role-bounds-editor">
                    <div class="role-bound-card ok">
                      <div class="role-bound-head">
                        <ShieldCheck size={14} />
                        <span>允许职责（{draftAllowed.value.length}）</span>
                      </div>
                      <div class="role-bound-edit-list">
                        {draftAllowed.value.map((item, idx) => (
                          <div key={`allow-${idx}`} class="role-bound-edit-row">
                            <input
                              class="input role-bound-input"
                              value={item}
                              placeholder="输入一条允许职责…"
                              onInput={(e) => {
                                draftAllowed.value[idx] = (e.target as HTMLInputElement).value;
                              }}
                            />
                            <button
                              type="button"
                              class="btn btn-sm role-bound-remove"
                              title="移除此条"
                              onClick={() => draftAllowed.value.splice(idx, 1)}
                            >
                              <X size={12} />
                            </button>
                          </div>
                        ))}
                        <button
                          type="button"
                          class="btn btn-sm role-bound-add"
                          onClick={() => draftAllowed.value.push('')}
                        >
                          <Plus size={12} />
                          添加允许项
                        </button>
                      </div>
                    </div>

                    <div class="role-bound-card no">
                      <div class="role-bound-head">
                        <ShieldAlert size={14} />
                        <span>禁止红线（{draftForbidden.value.length}）</span>
                      </div>
                      <div class="role-bound-edit-list">
                        {draftForbidden.value.map((item, idx) => (
                          <div key={`forbid-${idx}`} class="role-bound-edit-row">
                            <input
                              class="input role-bound-input"
                              value={item}
                              placeholder="输入一条禁止红线…"
                              onInput={(e) => {
                                draftForbidden.value[idx] = (e.target as HTMLInputElement).value;
                              }}
                            />
                            <button
                              type="button"
                              class="btn btn-sm role-bound-remove"
                              title="移除此条"
                              onClick={() => draftForbidden.value.splice(idx, 1)}
                            >
                              <X size={12} />
                            </button>
                          </div>
                        ))}
                        <button
                          type="button"
                          class="btn btn-sm role-bound-add"
                          onClick={() => draftForbidden.value.push('')}
                        >
                          <Plus size={12} />
                          添加红线
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </section>

              {/* System Prompt (Inline Editable) */}
              <section class="role-drawer-section">
                <div class="role-section-head-row">
                  <button
                    class="role-prompt-head-btn"
                    type="button"
                    onClick={() => (promptExpanded.value = !promptExpanded.value)}
                  >
                    {promptExpanded.value ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                    <span class="section-label" style="margin:0;">系统提示词（System Prompt）</span>
                    <span class="role-prompt-len tabular">
                      {(editingPrompt.value ? draftPrompt.value : sp.systemPrompt || '').length} 字
                    </span>
                  </button>
                  {!editingPrompt.value ? (
                    <button
                      type="button"
                      class="btn btn-sm role-inline-edit-btn"
                      onClick={startEditPrompt}
                    >
                      <Pencil size={12} />
                      编辑
                    </button>
                  ) : (
                    <div class="role-inline-edit-actions">
                      <button
                        type="button"
                        class="btn btn-sm"
                        disabled={savingPrompt.value}
                        onClick={() => (editingPrompt.value = false)}
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        class="btn btn-sm btn-primary"
                        disabled={savingPrompt.value}
                        onClick={() => void savePrompt()}
                      >
                        <Check size={12} />
                        {savingPrompt.value ? '保存中…' : '保存'}
                      </button>
                    </div>
                  )}
                </div>

                {promptExpanded.value &&
                  (editingPrompt.value ? (
                    <textarea
                      class="textarea role-prompt-textarea"
                      rows={8}
                      value={draftPrompt.value}
                      placeholder="输入简洁明确的角色系统提示词…"
                      onInput={(e) => (draftPrompt.value = (e.target as HTMLTextAreaElement).value)}
                    />
                  ) : sp.systemPrompt ? (
                    <pre class="role-prompt-pre">{sp.systemPrompt}</pre>
                  ) : (
                    <div class="role-empty-hint">暂无系统提示词，点击右上角「编辑」填写</div>
                  ))}
              </section>

              {/* Output Contract */}
              {sp.outputContract && (
                <section class="role-drawer-section">
                  <div class="section-label">目标结果契约</div>
                  <div class="role-drawer-info-card">
                    <div class="role-contract-item">
                      <span class="role-config-label">交付目标</span>
                      <p class="role-contract-text">{sp.outputContract.userGoal}</p>
                    </div>
                    {sp.outputContract.nextSpecialistGoal && (
                      <div class="role-contract-item">
                        <span class="role-config-label">下游交接</span>
                        <p class="role-contract-text">{sp.outputContract.nextSpecialistGoal}</p>
                      </div>
                    )}
                    {sp.outputContract.requiredSections?.length > 0 && (
                      <div class="role-contract-item">
                        <span class="role-config-label">必含章节</span>
                        <div class="persona-tags">
                          {sp.outputContract.requiredSections.map((sec) => (
                            <span key={sec} class="pill pill-soft">
                              {sec}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </section>
              )}

              {/* Skills */}
              <section class="role-drawer-section">
                <div class="section-label">绑定 Skills（{skills.length}）</div>
                {skills.length === 0 ? (
                  <div class="role-empty-hint">暂未绑定任何 Skill，可在「编辑档案」中添加</div>
                ) : (
                  <div class="persona-tags">
                    {skills.map((sk) => (
                      <span key={sk} class="pill pill-hard">
                        {sk}
                      </span>
                    ))}
                  </div>
                )}
              </section>

              {/* Benchmark Policy */}
              {sp.benchmarkPolicy && (
                <section class="role-drawer-section">
                  <div class="section-label">行业标杆准则</div>
                  <div class="role-drawer-info-card">
                    <p class="role-contract-text">{sp.benchmarkPolicy}</p>
                  </div>
                </section>
              )}

              {/* Recent Interview Attempts */}
              {sp.interviewHistory.length > 0 && (
                <section class="role-drawer-section">
                  <div class="section-label">最近面试记录（{sp.interviewHistory.length}）</div>
                  <div class="role-history-list">
                    {sp.interviewHistory.slice(0, 5).map((att) => (
                      <div key={att.id} class="role-history-item">
                        <div class="role-history-top">
                          <span class="role-history-title">{att.caseTitle || '实战面试'}</span>
                          <span
                            class={`pill ${
                              att.verdict === 'pass'
                                ? 'pill-hired'
                                : att.verdict === 'fail'
                                  ? 'pill-rejected'
                                  : 'pill-probation'
                            }`}
                          >
                            {att.score !== null ? `${att.score} 分` : att.verdict === 'pass' ? '通过' : '待评'}
                          </span>
                        </div>
                        <div class="role-history-meta tabular">
                          <span>v{att.candidateVersion}</span>
                          <span>·</span>
                          <span>{att.engine}</span>
                          {att.model && att.model !== 'default' && (
                            <>
                              <span>·</span>
                              <span>{att.model}</span>
                            </>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              )}
            </div>

            <div class="drawer-footer role-drawer-footer">
              <button
                class="btn btn-sm btn-danger"
                onClick={() => emit('delete', sp)}
                title="删除该角色"
              >
                <Trash2 size={13} />
                删除角色
              </button>

              <div class="role-drawer-footer-actions">
                <button
                  class="btn btn-sm"
                  title="克隆同岗位变体"
                  onClick={() => emit('clone', sp)}
                >
                  <Copy size={13} />
                  克隆
                </button>
                {!sp.isMetaInterviewer && (
                  <button
                    class="btn btn-sm"
                    title="加入当前编排流程"
                    onClick={() => emit('add-to-flow', sp)}
                  >
                    <Plus size={13} />
                    流程
                  </button>
                )}
                <button
                  class={`btn btn-sm ${needsEngine ? 'btn-warning' : ''}`}
                  onClick={() => emit('edit', sp)}
                >
                  <Edit3 size={13} />
                  {needsEngine ? '配置引擎' : '完整编辑'}
                </button>
                {sp.hireStatus !== 'hired' && (
                  <button
                    class="btn btn-sm btn-success"
                    title="跳过面试考核，一键正式上岗"
                    onClick={() => emit('direct-hire', sp)}
                  >
                    <Zap size={13} />
                    一键上岗
                  </button>
                )}
                <button class="btn btn-sm btn-accent" onClick={() => emit('interview', sp)}>
                  <Sparkles size={13} />
                  面试
                </button>
                <button class="btn btn-sm btn-primary" onClick={() => emit('consult', sp)}>
                  <MessageSquare size={13} />
                  提问
                </button>
              </div>
            </div>
          </aside>
        </div>
      );
    };
  },
});
