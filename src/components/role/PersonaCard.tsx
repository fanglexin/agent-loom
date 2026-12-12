import { ChevronRight, Cpu, MessageSquare, Sparkles, Trash2, Zap } from 'lucide-vue-next';
import { computed, defineComponent } from 'vue';
import type { SpecialistProfile } from '../../../shared/types';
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
    selected: { type: Boolean, default: false },
  },
  emits: ['select', 'interview', 'direct-hire', 'consult', 'delete'],
  setup(props, { emit }) {
    const store = useGuildStore();

    const avatarChar = computed(() => {
      const text = (props.specialist.personaName || props.specialist.name || '专').trim();
      return text.slice(0, 1);
    });

    const latestScore = computed(() => {
      const scored = props.specialist.interviewHistory.find((a) => a.score !== null);
      return scored?.score ?? null;
    });

    const engineSummary = computed(() => {
      const sp = props.specialist;
      if (!sp.engine || sp.engine === 'primary') {
        const primaryName = store.primaryEngine.value?.displayName;
        return primaryName ? `跟随主 Agent (${primaryName})` : '跟随主 Agent';
      }
      const eng = store.toolchain.value?.engines.find((e) => e.engine === sp.engine);
      return eng?.displayName || sp.engine;
    });

    const modelSummary = computed(() => {
      const m = (props.specialist.model || '').trim();
      return !m || m === 'default' ? '默认模型' : m;
    });

    return () => {
      const sp = props.specialist;
      const hire = HIRE_META[sp.hireStatus] || HIRE_META.candidate;
      const tags = sp.specialtyTags || [];
      const skills = sp.boundSkills || [];
      const needsEngine = sp.engineConfigured === false;

      return (
        <article
          class={`persona-card persona-card-compact ${props.selected ? 'is-selected' : ''}`}
          tabindex={0}
          role="button"
          aria-label={`查看角色 ${sp.personaName || sp.name} 详情`}
          onClick={() => emit('select', sp)}
          onKeydown={(e: KeyboardEvent) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              emit('select', sp);
            }
          }}
        >
          <div class="persona-card-stripe" style={{ background: sp.color }} />
          <div class="persona-card-body">
            <div class="persona-head">
              <div class="persona-avatar" style={{ background: sp.color }}>
                {avatarChar.value}
              </div>
              <div class="persona-identity">
                <div class="persona-title-row">
                  <strong class="persona-name" title={sp.personaName || sp.name}>
                    {sp.personaName || sp.name}
                  </strong>
                  <span class={`pill ${hire.cls}`}>{hire.label}</span>
                </div>
                <div class="persona-role-sub">
                  {sp.name} · v{sp.version}
                  {sp.isMetaInterviewer ? ' · 主考官' : ''}
                </div>
              </div>
            </div>

            <p class="persona-tagline persona-tagline-clamp" title={sp.tagline}>
              {sp.tagline}
            </p>

            {tags.length > 0 && (
              <div class="persona-tags">
                {tags.slice(0, 3).map((t) => (
                  <span key={t} class="focus-chip">
                    {t}
                  </span>
                ))}
                {tags.length > 3 && <span class="focus-chip focus-chip-more">+{tags.length - 3}</span>}
              </div>
            )}

            <div class="persona-summary-strip tabular">
              <div
                class={`persona-engine-pill ${needsEngine ? 'is-warn' : ''}`}
                title={`引擎：${engineSummary.value} · 模型：${modelSummary.value}`}
              >
                <Cpu size={12} />
                <span class="persona-engine-text">{engineSummary.value}</span>
                <span class="persona-engine-sep">·</span>
                <span class="persona-model-text">{modelSummary.value}</span>
              </div>

              <div class="persona-metrics-line">
                <span>
                  {sp.interviewHistory.length > 0
                    ? `面试 ${sp.interviewHistory.length} 次${latestScore.value !== null ? ` (${latestScore.value}分)` : ''}`
                    : '未面试'}
                </span>
                <span class="persona-dot">·</span>
                <span>{props.lessonCount} 经验</span>
                <span class="persona-dot">·</span>
                <span>{props.artifactCount} 产物</span>
                {skills.length > 0 && (
                  <>
                    <span class="persona-dot">·</span>
                    <span>{skills.length} Skills</span>
                  </>
                )}
              </div>
            </div>

            <div
              class="persona-actions persona-actions-compact"
              onClick={(e: MouseEvent) => e.stopPropagation()}
            >
              <div class="persona-actions-left">
                <button
                  class="btn btn-sm btn-primary"
                  onClick={() => emit('consult', sp)}
                >
                  <MessageSquare size={12} />
                  提问
                </button>
                {sp.hireStatus !== 'hired' ? (
                  <button
                    class="btn btn-sm btn-success"
                    title="跳过面试考核，一键正式上岗"
                    onClick={() => emit('direct-hire', sp)}
                  >
                    <Zap size={12} />
                    一键上岗
                  </button>
                ) : (
                  <button
                    class="btn btn-sm btn-accent"
                    onClick={() => emit('interview', sp)}
                  >
                    <Sparkles size={12} />
                    面试
                  </button>
                )}
              </div>

              <div class="persona-actions-right">
                <button
                  class="btn btn-sm persona-icon-danger"
                  title="删除角色"
                  aria-label={`删除角色 ${sp.personaName || sp.name}`}
                  onClick={() => emit('delete', sp)}
                >
                  <Trash2 size={13} />
                </button>
                <span class="persona-detail-hint">
                  详情
                  <ChevronRight size={13} />
                </span>
              </div>
            </div>
          </div>
        </article>
      );
    };
  },
});
