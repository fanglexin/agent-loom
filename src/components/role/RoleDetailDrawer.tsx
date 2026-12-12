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
import { t, tx } from '../../i18n';

function getHireMeta(status: SpecialistProfile['hireStatus']): { label: string; cls: string } {
  const map: Record<SpecialistProfile['hireStatus'], { label: string; cls: string }> = {
    hired: { label: tx('已正式上岗', 'Hired'), cls: 'pill-hired' },
    probation: { label: tx('试用期观察', 'Probation'), cls: 'pill-probation' },
    candidate: { label: tx('待面试考核', 'Candidate'), cls: 'pill-candidate' },
    rejected: { label: tx('已淘汰', 'Rejected'), cls: 'pill-rejected' },
  };
  return map[status] || map.candidate;
}

function getEffortLabel(effort: SpecialistProfile['effort']): string {
  const map: Record<SpecialistProfile['effort'], string> = {
    low: tx('低 (快速)', 'Low (Fast)'),
    medium: tx('中 (均衡)', 'Medium (Balanced)'),
    high: tx('高 (深度)', 'High (Deep)'),
  };
  return map[effort] || effort;
}

function getSandboxLabel(sandbox: SpecialistProfile['sandbox']): string {
  const map: Record<SpecialistProfile['sandbox'], string> = {
    'read-only': tx('只读沙箱', 'Read-only'),
    'workspace-write': tx('工作区可写', 'Workspace Write'),
  };
  return map[sandbox] || sandbox;
}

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
        const name = sp.personaName || sp.name;
        store.showToast(
          tx(
            `已更新「${name}」的允许职责与禁止红线`,
            `Updated capabilities and boundaries for "${name}"`,
          ),
        );
      } catch (err) {
        store.showToast(
          tx(`保存失败：${(err as Error).message}`, `Save failed: ${(err as Error).message}`),
        );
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
        const name = sp.personaName || sp.name;
        store.showToast(
          tx(`已更新「${name}」的系统提示词`, `Updated system prompt for "${name}"`),
        );
      } catch (err) {
        store.showToast(
          tx(
            `保存系统提示词失败：${(err as Error).message}`,
            `Failed to save system prompt: ${(err as Error).message}`,
          ),
        );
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
        const name = sp.personaName || sp.name;
        const engLabel = store.formatEngineLabel(nextEngine);
        store.showToast(
          tx(
            `已将「${name}」切换至 ${engLabel}`,
            `Switched "${name}" to ${engLabel}`,
          ),
        );
      } catch (err) {
        store.showToast(
          tx(
            `切换引擎失败：${(err as Error).message}`,
            `Failed to switch engine: ${(err as Error).message}`,
          ),
        );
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
        const name = sp.personaName || sp.name;
        store.showToast(
          tx(`已将「${name}」模型切换为 ${clean}`, `Switched "${name}" model to ${clean}`),
        );
      } catch (err) {
        store.showToast(
          tx(
            `切换模型失败：${(err as Error).message}`,
            `Failed to switch model: ${(err as Error).message}`,
          ),
        );
      } finally {
        switchingModel.value = false;
      }
    }

    return () => {
      const sp = props.specialist;
      if (!sp) return null;

      const hire = getHireMeta(sp.hireStatus);
      const avatarChar = (sp.personaName || sp.name || tx('专', 'S')).trim().slice(0, 1);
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
                    {sp.isMetaInterviewer && (
                      <span class="pill pill-soft">{tx('主考官', 'Lead Interviewer')}</span>
                    )}
                  </div>
                  <div class="drawer-sub">
                    {sp.name}
                    {sp.roleTitle && sp.roleTitle !== sp.name ? ` · ${sp.roleTitle}` : ''} · v{sp.version}
                  </div>
                </div>
              </div>
              <button
                class="btn btn-sm role-drawer-close"
                title={tx('关闭详情 (Esc)', 'Close details (Esc)')}
                onClick={() => emit('close')}
              >
                <X size={15} />
              </button>
            </div>

            <div class="drawer-body role-drawer-body">
              {/* Tagline & Specialty Tags */}
              <section class="role-drawer-section">
                <p class="role-drawer-tagline">{sp.tagline || tx('暂无角色简介', 'No tagline yet')}</p>
                {tags.length > 0 && (
                  <div class="persona-tags">
                    {tags.map((tag) => (
                      <span key={tag} class="focus-chip">
                        {tag}
                      </span>
                    ))}
                  </div>
                )}
              </section>

              {/* Key Stats Strip */}
              <section class="role-drawer-stats tabular">
                <div class="role-stat-box">
                  <span class="role-stat-label">{tx('面试战绩', 'Interviews')}</span>
                  <strong class="role-stat-val">
                    {tx(
                      `${sp.interviewHistory.length} 次${latestScore !== null ? ` · ${latestScore}分` : ''}`,
                      `${sp.interviewHistory.length} run(s)${latestScore !== null ? ` · ${latestScore} pts` : ''}`,
                    )}
                  </strong>
                </div>
                <div class="role-stat-box">
                  <span class="role-stat-label">{tx('沉淀经验', 'Lessons')}</span>
                  <strong class="role-stat-val">
                    {tx(`${props.lessonCount} 条`, `${props.lessonCount}`)}
                  </strong>
                </div>
                <div class="role-stat-box">
                  <span class="role-stat-label">{tx('历史产物', 'Artifacts')}</span>
                  <strong class="role-stat-val">
                    {tx(`${props.artifactCount} 份`, `${props.artifactCount}`)}
                  </strong>
                </div>
              </section>

              {/* Runtime Configuration */}
              <section class="role-drawer-section">
                <div class="section-label">{tx('运行与引擎配置', 'Runtime & Engine')}</div>
                <div class="role-drawer-config-card">
                  <div class="role-drawer-config-grid">
                    <label class="role-config-field">
                      <span class="role-config-label">{tx('挂载引擎', 'Bound Engine')}</span>
                      <select
                        class={`select ${needsEngine ? 'select-warning' : ''}`}
                        disabled={switchingEngine.value}
                        value={sp.engine || 'primary'}
                        onChange={(e) =>
                          void quickSwitchEngine((e.target as HTMLSelectElement).value as EngineType)
                        }
                      >
                        <option value="primary">
                          ★ {t('common.followPrimary')}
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
                      <span class="role-config-label">{tx('使用模型', 'Model')}</span>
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
                    <span class="pill pill-soft">
                      {tx('推理强度：', 'Effort: ')}
                      {getEffortLabel(sp.effort)}
                    </span>
                    <span class="pill pill-soft">
                      {tx('沙箱：', 'Sandbox: ')}
                      {getSandboxLabel(sp.sandbox)}
                    </span>
                    <span class="pill pill-soft">
                      {tx('模式：', 'Prompt: ')}
                      {sp.promptMode === 'structured'
                        ? tx('结构化契约', 'Structured')
                        : tx('原生精简', 'Native')}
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
                  <div class="section-label" style="margin:0;">
                    {tx('职责与红线边界', 'Capabilities & Boundaries')}
                  </div>
                  {!editingBounds.value ? (
                    <button
                      type="button"
                      class="btn btn-sm role-inline-edit-btn"
                      onClick={startEditBounds}
                    >
                      <Pencil size={12} />
                      {tx('编辑允许 / 红线', 'Edit Rules')}
                    </button>
                  ) : (
                    <div class="role-inline-edit-actions">
                      <button
                        type="button"
                        class="btn btn-sm"
                        disabled={savingBounds.value}
                        onClick={() => (editingBounds.value = false)}
                      >
                        {t('common.cancel')}
                      </button>
                      <button
                        type="button"
                        class="btn btn-sm btn-primary"
                        disabled={savingBounds.value}
                        onClick={() => void saveBounds()}
                      >
                        <Check size={12} />
                        {savingBounds.value ? t('common.saving') : t('common.save')}
                      </button>
                    </div>
                  )}
                </div>

                {!editingBounds.value ? (
                  <div class="role-drawer-bounds">
                    <div class="role-bound-card ok">
                      <div class="role-bound-head">
                        <ShieldCheck size={14} />
                        <span>
                          {tx(
                            `允许 (${sp.allowedCapabilities.length})`,
                            `Allowed (${sp.allowedCapabilities.length})`,
                          )}
                        </span>
                      </div>
                      {sp.allowedCapabilities.length === 0 ? (
                        <div class="role-empty-hint">
                          {tx('暂未设置，点击右上角编辑添加', 'Not set yet — click Edit above to add')}
                        </div>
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
                        <span>
                          {tx(
                            `红线 / 禁区 (${sp.forbiddenCapabilities.length})`,
                            `Forbidden (${sp.forbiddenCapabilities.length})`,
                          )}
                        </span>
                      </div>
                      {sp.forbiddenCapabilities.length === 0 ? (
                        <div class="role-empty-hint">
                          {tx('暂未设置，点击右上角编辑添加', 'Not set yet — click Edit above to add')}
                        </div>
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
                        <span>
                          {tx(
                            `允许职责（${draftAllowed.value.length}）`,
                            `Allowed Capabilities (${draftAllowed.value.length})`,
                          )}
                        </span>
                      </div>
                      <div class="role-bound-edit-list">
                        {draftAllowed.value.map((item, idx) => (
                          <div key={`allow-${idx}`} class="role-bound-edit-row">
                            <input
                              class="input role-bound-input"
                              value={item}
                              placeholder={tx('输入一条允许职责…', 'Enter an allowed capability…')}
                              onInput={(e) => {
                                draftAllowed.value[idx] = (e.target as HTMLInputElement).value;
                              }}
                            />
                            <button
                              type="button"
                              class="btn btn-sm role-bound-remove"
                              title={tx('移除此条', 'Remove item')}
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
                          {tx('添加允许项', 'Add Allowed')}
                        </button>
                      </div>
                    </div>

                    <div class="role-bound-card no">
                      <div class="role-bound-head">
                        <ShieldAlert size={14} />
                        <span>
                          {tx(
                            `禁止红线（${draftForbidden.value.length}）`,
                            `Forbidden Boundaries (${draftForbidden.value.length})`,
                          )}
                        </span>
                      </div>
                      <div class="role-bound-edit-list">
                        {draftForbidden.value.map((item, idx) => (
                          <div key={`forbid-${idx}`} class="role-bound-edit-row">
                            <input
                              class="input role-bound-input"
                              value={item}
                              placeholder={tx('输入一条禁止红线…', 'Enter a forbidden rule…')}
                              onInput={(e) => {
                                draftForbidden.value[idx] = (e.target as HTMLInputElement).value;
                              }}
                            />
                            <button
                              type="button"
                              class="btn btn-sm role-bound-remove"
                              title={tx('移除此条', 'Remove item')}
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
                          {tx('添加红线', 'Add Forbidden')}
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
                    <span class="section-label" style="margin:0;">
                      {tx('系统提示词（System Prompt）', 'System Prompt')}
                    </span>
                    <span class="role-prompt-len tabular">
                      {tx(
                        `${(editingPrompt.value ? draftPrompt.value : sp.systemPrompt || '').length} 字`,
                        `${(editingPrompt.value ? draftPrompt.value : sp.systemPrompt || '').length} chars`,
                      )}
                    </span>
                  </button>
                  {!editingPrompt.value ? (
                    <button
                      type="button"
                      class="btn btn-sm role-inline-edit-btn"
                      onClick={startEditPrompt}
                    >
                      <Pencil size={12} />
                      {t('common.edit')}
                    </button>
                  ) : (
                    <div class="role-inline-edit-actions">
                      <button
                        type="button"
                        class="btn btn-sm"
                        disabled={savingPrompt.value}
                        onClick={() => (editingPrompt.value = false)}
                      >
                        {t('common.cancel')}
                      </button>
                      <button
                        type="button"
                        class="btn btn-sm btn-primary"
                        disabled={savingPrompt.value}
                        onClick={() => void savePrompt()}
                      >
                        <Check size={12} />
                        {savingPrompt.value ? t('common.saving') : t('common.save')}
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
                      placeholder={tx(
                        '输入简洁明确的角色系统提示词…',
                        'Enter a clear, concise system prompt for this role…',
                      )}
                      onInput={(e) => (draftPrompt.value = (e.target as HTMLTextAreaElement).value)}
                    />
                  ) : sp.systemPrompt ? (
                    <pre class="role-prompt-pre">{sp.systemPrompt}</pre>
                  ) : (
                    <div class="role-empty-hint">
                      {tx(
                        '暂无系统提示词，点击右上角「编辑」填写',
                        'No system prompt yet — click Edit above to add one',
                      )}
                    </div>
                  ))}
              </section>

              {/* Output Contract */}
              {sp.outputContract && (
                <section class="role-drawer-section">
                  <div class="section-label">{tx('目标结果契约', 'Output Contract')}</div>
                  <div class="role-drawer-info-card">
                    <div class="role-contract-item">
                      <span class="role-config-label">{tx('交付目标', 'User Deliverable')}</span>
                      <p class="role-contract-text">{sp.outputContract.userGoal}</p>
                    </div>
                    {sp.outputContract.nextSpecialistGoal && (
                      <div class="role-contract-item">
                        <span class="role-config-label">{tx('下游交接', 'Downstream Handoff')}</span>
                        <p class="role-contract-text">{sp.outputContract.nextSpecialistGoal}</p>
                      </div>
                    )}
                    {sp.outputContract.requiredSections?.length > 0 && (
                      <div class="role-contract-item">
                        <span class="role-config-label">{tx('必含章节', 'Required Sections')}</span>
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
                <div class="section-label">
                  {tx(`绑定 Skills（${skills.length}）`, `Bound Skills (${skills.length})`)}
                </div>
                {skills.length === 0 ? (
                  <div class="role-empty-hint">
                    {tx(
                      '暂未绑定任何 Skill，可在「编辑档案」中添加',
                      'No skills bound yet — add them in Full Edit',
                    )}
                  </div>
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
                  <div class="section-label">{tx('行业标杆准则', 'Benchmark Policy')}</div>
                  <div class="role-drawer-info-card">
                    <p class="role-contract-text">{sp.benchmarkPolicy}</p>
                  </div>
                </section>
              )}

              {/* Recent Interview Attempts */}
              {sp.interviewHistory.length > 0 && (
                <section class="role-drawer-section">
                  <div class="section-label">
                    {tx(
                      `最近面试记录（${sp.interviewHistory.length}）`,
                      `Recent Interviews (${sp.interviewHistory.length})`,
                    )}
                  </div>
                  <div class="role-history-list">
                    {sp.interviewHistory.slice(0, 5).map((att) => (
                      <div key={att.id} class="role-history-item">
                        <div class="role-history-top">
                          <span class="role-history-title">
                            {att.caseTitle || tx('实战面试', 'Practical Interview')}
                          </span>
                          <span
                            class={`pill ${
                              att.verdict === 'pass'
                                ? 'pill-hired'
                                : att.verdict === 'fail'
                                  ? 'pill-rejected'
                                  : 'pill-probation'
                            }`}
                          >
                            {att.score !== null
                              ? tx(`${att.score} 分`, `${att.score} pts`)
                              : att.verdict === 'pass'
                                ? tx('通过', 'Pass')
                                : tx('待评', 'Pending')}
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
                title={tx('删除该角色', 'Delete this role')}
              >
                <Trash2 size={13} />
                {tx('删除角色', 'Delete')}
              </button>

              <div class="role-drawer-footer-actions">
                <button
                  class="btn btn-sm"
                  title={tx('克隆同岗位变体', 'Clone as a variant')}
                  onClick={() => emit('clone', sp)}
                >
                  <Copy size={13} />
                  {tx('克隆', 'Clone')}
                </button>
                {!sp.isMetaInterviewer && (
                  <button
                    class="btn btn-sm"
                    title={tx('加入当前编排流程', 'Add to active workflow')}
                    onClick={() => emit('add-to-flow', sp)}
                  >
                    <Plus size={13} />
                    {tx('流程', 'Workflow')}
                  </button>
                )}
                <button
                  class={`btn btn-sm ${needsEngine ? 'btn-warning' : ''}`}
                  onClick={() => emit('edit', sp)}
                >
                  <Edit3 size={13} />
                  {needsEngine ? tx('配置引擎', 'Bind Engine') : tx('完整编辑', 'Full Edit')}
                </button>
                {sp.hireStatus !== 'hired' && (
                  <button
                    class="btn btn-sm btn-success"
                    title={tx('跳过面试考核，一键正式上岗', 'Skip interview and hire directly')}
                    onClick={() => emit('direct-hire', sp)}
                  >
                    <Zap size={13} />
                    {tx('一键上岗', 'Hire Now')}
                  </button>
                )}
                <button class="btn btn-sm btn-accent" onClick={() => emit('interview', sp)}>
                  <Sparkles size={13} />
                  {tx('面试', 'Interview')}
                </button>
                <button class="btn btn-sm btn-primary" onClick={() => emit('consult', sp)}>
                  <MessageSquare size={13} />
                  {tx('提问', 'Ask')}
                </button>
              </div>
            </div>
          </aside>
        </div>
      );
    };
  },
});
