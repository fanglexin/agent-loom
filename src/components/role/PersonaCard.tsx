import { Select } from 'ant-design-vue';
import { computed, defineComponent, ref } from 'vue';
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

export const PersonaCard = defineComponent({
  name: 'PersonaCard',
  props: {
    specialist: { type: Object as () => SpecialistProfile, required: true },
    lessonCount: { type: Number, default: 0 },
    artifactCount: { type: Number, default: 0 },
  },
  emits: ['edit', 'clone', 'interview', 'direct-hire', 'consult', 'add-to-flow', 'delete'],
  setup(props, { emit }) {
    const store = useGuildStore();
    const switchingEngine = ref(false);
    const switchingModel = ref(false);

    const effectiveEngineInfo = computed(() => {
      const engId = props.specialist.engine;
      if (!engId || engId === 'primary') return store.primaryEngine.value;
      return store.toolchain.value?.engines.find((e) => e.engine === engId) || null;
    });

    const modelOptions = computed(() => getEngineModelOptions(effectiveEngineInfo.value, true));

    async function quickSwitchModel(nextModel: string) {
      const clean = (nextModel || '').trim() || 'default';
      if (clean === (props.specialist.model || 'default')) return;
      switchingModel.value = true;
      try {
        await specialistsApi.update(props.specialist.id, { model: clean });
        await store.refreshSpecialists();
        store.showToast(
          `已将「${props.specialist.personaName || props.specialist.name}」模型切换为 ${clean}`,
        );
      } catch (err) {
        store.showToast(`切换模型失败：${(err as Error).message}`);
      } finally {
        switchingModel.value = false;
      }
    }

    async function quickSwitchEngine(nextEngine: EngineType) {
      if (!nextEngine || nextEngine === props.specialist.engine) return;
      switchingEngine.value = true;
      try {
        const engInfo =
          nextEngine === 'primary'
            ? null
            : store.toolchain.value?.engines.find((e) => e.engine === nextEngine);
        await specialistsApi.update(props.specialist.id, {
          engine: nextEngine,
          engineConfigured: true,
          model: nextEngine === 'primary' ? 'default' : engInfo?.config.defaultModel || 'default',
        });
        await store.refreshSpecialists();
        store.showToast(
          `已将「${props.specialist.personaName || props.specialist.name}」切换至 ${store.formatEngineLabel(nextEngine)}`,
        );
      } catch (err) {
        store.showToast(`切换引擎失败：${(err as Error).message}`);
      } finally {
        switchingEngine.value = false;
      }
    }

    const avatarChar = computed(() => {
      const text = (props.specialist.personaName || props.specialist.name || '专').trim();
      return text.slice(0, 1);
    });

    const latestScore = computed(() => {
      const scored = props.specialist.interviewHistory.find((a) => a.score !== null);
      return scored?.score ?? null;
    });

    return () => {
      const sp = props.specialist;
      const hire = HIRE_META[sp.hireStatus] || HIRE_META.candidate;
      const skills = sp.boundSkills || [];
      const tags = sp.specialtyTags || [];
      const needsEngine = sp.engineConfigured === false;

      return (
        <article class="persona-card">
          <div class="persona-card-stripe" style={{ background: sp.color }} />
          <div class="persona-card-body">
            <div class="persona-head">
              <div class="persona-avatar" style={{ background: sp.color }}>
                {avatarChar.value}
              </div>
              <div class="persona-identity">
                <div class="persona-title-row">
                  <strong class="persona-name">{sp.personaName || sp.name}</strong>
                  <span class={`pill ${hire.cls}`}>{hire.label}</span>
                </div>
                <div class="persona-role-sub">
                  {sp.name} · v{sp.version}
                  {sp.isMetaInterviewer ? ' · 受保护主考官' : ''}
                </div>
              </div>
            </div>

            <p class="persona-tagline">{sp.tagline}</p>

            {tags.length > 0 && (
              <div class="persona-tags">
                {tags.slice(0, 4).map((t) => (
                  <span key={t} class="focus-chip">
                    {t}
                  </span>
                ))}
              </div>
            )}

            <div class="persona-specs tabular">
              <div class="spec-row">
                <span class="spec-k">挂载引擎</span>
                <div class="role-engine-quick-switch">
                  <select
                    class="select"
                    style="padding:2px 6px;font-size:11.5px;max-width:185px;"
                    disabled={switchingEngine.value}
                    value={sp.engine || 'primary'}
                    title="默认跟随主 Agent，也可随时单独指定任意已接入引擎（API 或本地 CLI）"
                    onChange={(e) => void quickSwitchEngine((e.target as HTMLSelectElement).value as EngineType)}
                  >
                    <option value="primary">
                      ★ 跟随主 Agent{store.primaryEngine.value ? ` (${store.primaryEngine.value.displayName})` : ''}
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
                </div>
              </div>
              <div class="spec-row">
                <span class="spec-k">使用模型</span>
                <div style="flex:1;min-width:0;max-width:210px;">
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
              <div class="spec-row">
                <span class="spec-k">面试战绩</span>
                <span>
                  {sp.interviewHistory.length} 次
                  {latestScore.value !== null ? ` · ${latestScore.value}分` : ''}
                </span>
              </div>
              <div class="spec-row">
                <span class="spec-k">记忆 / 产物</span>
                <span>
                  {props.lessonCount} 经验 · {props.artifactCount} 产物
                </span>
              </div>
            </div>

            {sp.defaultWorkingDir && (
              <div class="persona-goal-row" title={sp.defaultWorkingDir}>
                <span class="spec-k">默认目录：</span>
                <span style="font-family:var(--font-mono);font-size:11px;">{sp.defaultWorkingDir}</span>
              </div>
            )}

            {sp.outputContract && (
              <div class="persona-goal-row" title={sp.outputContract.userGoal}>
                <span class="spec-k">目标结果：</span>
                <span>{sp.outputContract.userGoal}</span>
              </div>
            )}

            <div class="persona-skills-row">
              <span class="spec-k">Skills：</span>
              {skills.length === 0 ? (
                <span style="color:var(--text-muted);font-size:11.5px;">未绑定</span>
              ) : (
                skills.slice(0, 3).map((sk) => (
                  <span key={sk} class="pill pill-hard" style="font-size:10.5px;">
                    {sk}
                  </span>
                ))
              )}
              {skills.length > 3 && <span class="pill pill-soft">+{skills.length - 3}</span>}
            </div>

            <div class="persona-bounds">
              <div class="bound-col ok">
                <span class="bound-label">允许 ({sp.allowedCapabilities.length})</span>
                <span class="bound-text">{sp.allowedCapabilities[0] || '-'}</span>
              </div>
              <div class="bound-col no">
                <span class="bound-label">禁区 ({sp.forbiddenCapabilities.length})</span>
                <span class="bound-text">{sp.forbiddenCapabilities[0] || '-'}</span>
              </div>
            </div>

            <div class="persona-actions">
              <button
                class={`btn btn-sm ${needsEngine ? 'btn-warning' : ''}`}
                onClick={() => emit('edit', sp)}
              >
                {needsEngine ? '⚙ 配置引擎' : '编辑档案'}
              </button>
              <button class="btn btn-sm btn-primary" onClick={() => emit('consult', sp)}>
                💬 提问
              </button>
              <button class="btn btn-sm btn-accent" onClick={() => emit('interview', sp)}>
                面试上岗
              </button>
              {sp.hireStatus !== 'hired' && (
                <button
                  class="btn btn-sm btn-success"
                  title="跳过面试考核流程，一键正式上岗"
                  onClick={() => emit('direct-hire', sp)}
                >
                  ⚡ 一键上岗
                </button>
              )}
              <button
                class="btn btn-sm"
                title="克隆一个挂载不同引擎/侧重点的同岗位变体（支持任意已接入引擎）"
                onClick={() => emit('clone', sp)}
              >
                克隆变体
              </button>
              {!sp.isMetaInterviewer && (
                <button class="btn btn-sm" onClick={() => emit('add-to-flow', sp)}>
                  + 流程
                </button>
              )}
              {!sp.isMetaInterviewer && (
                <button class="btn btn-sm btn-danger" onClick={() => emit('delete', sp)}>
                  删除
                </button>
              )}
            </div>
          </div>
        </article>
      );
    };
  },
});
