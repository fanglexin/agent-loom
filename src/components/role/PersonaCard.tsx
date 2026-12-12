import { ChevronRight, Cpu, MessageSquare, Sparkles, Trash2, Zap } from 'lucide-vue-next';
import { computed, defineComponent } from 'vue';
import type { SpecialistProfile } from '../../../shared/types';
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
      const text = (props.specialist.personaName || props.specialist.name || tx('专', 'S')).trim();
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
        return primaryName
          ? tx(`跟随主 Agent (${primaryName})`, `Follow Primary (${primaryName})`)
          : t('common.followPrimary');
      }
      const eng = store.toolchain.value?.engines.find((e) => e.engine === sp.engine);
      return eng?.displayName || sp.engine;
    });

    const modelSummary = computed(() => {
      const m = (props.specialist.model || '').trim();
      return !m || m === 'default' ? tx('默认模型', 'Default model') : m;
    });

    return () => {
      const sp = props.specialist;
      const hire = getHireMeta(sp.hireStatus);
      const tags = sp.specialtyTags || [];
      const skills = sp.boundSkills || [];
      const needsEngine = sp.engineConfigured === false;

      return (
        <article
          class={`persona-card persona-card-compact ${props.selected ? 'is-selected' : ''}`}
          tabindex={0}
          role="button"
          aria-label={tx(
            `查看角色 ${sp.personaName || sp.name} 详情`,
            `View details for ${sp.personaName || sp.name}`,
          )}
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
                  {sp.isMetaInterviewer ? tx(' · 主考官', ' · Lead Interviewer') : ''}
                </div>
              </div>
            </div>

            <p class="persona-tagline persona-tagline-clamp" title={sp.tagline}>
              {sp.tagline}
            </p>

            {tags.length > 0 && (
              <div class="persona-tags">
                {tags.slice(0, 3).map((tag) => (
                  <span key={tag} class="focus-chip">
                    {tag}
                  </span>
                ))}
                {tags.length > 3 && <span class="focus-chip focus-chip-more">+{tags.length - 3}</span>}
              </div>
            )}

            <div class="persona-summary-strip tabular">
              <div
                class={`persona-engine-pill ${needsEngine ? 'is-warn' : ''}`}
                title={tx(
                  `引擎：${engineSummary.value} · 模型：${modelSummary.value}`,
                  `Engine: ${engineSummary.value} · Model: ${modelSummary.value}`,
                )}
              >
                <Cpu size={12} />
                <span class="persona-engine-text">{engineSummary.value}</span>
                <span class="persona-engine-sep">·</span>
                <span class="persona-model-text">{modelSummary.value}</span>
              </div>

              <div class="persona-metrics-line">
                <span>
                  {sp.interviewHistory.length > 0
                    ? tx(
                        `面试 ${sp.interviewHistory.length} 次${latestScore.value !== null ? ` (${latestScore.value}分)` : ''}`,
                        `${sp.interviewHistory.length} interview(s)${latestScore.value !== null ? ` (${latestScore.value} pts)` : ''}`,
                      )
                    : tx('未面试', 'Not interviewed')}
                </span>
                <span class="persona-dot">·</span>
                <span>{tx(`${props.lessonCount} 经验`, `${props.lessonCount} lessons`)}</span>
                <span class="persona-dot">·</span>
                <span>{tx(`${props.artifactCount} 产物`, `${props.artifactCount} artifacts`)}</span>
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
                  {tx('提问', 'Ask')}
                </button>
                {sp.hireStatus !== 'hired' ? (
                  <button
                    class="btn btn-sm btn-success"
                    title={tx('跳过面试考核，一键正式上岗', 'Skip interview and hire directly')}
                    onClick={() => emit('direct-hire', sp)}
                  >
                    <Zap size={12} />
                    {tx('一键上岗', 'Hire Now')}
                  </button>
                ) : (
                  <button
                    class="btn btn-sm btn-accent"
                    onClick={() => emit('interview', sp)}
                  >
                    <Sparkles size={12} />
                    {tx('面试', 'Interview')}
                  </button>
                )}
              </div>

              <div class="persona-actions-right">
                <button
                  class="btn btn-sm persona-icon-danger"
                  title={tx('删除角色', 'Delete role')}
                  aria-label={tx(
                    `删除角色 ${sp.personaName || sp.name}`,
                    `Delete role ${sp.personaName || sp.name}`,
                  )}
                  onClick={() => emit('delete', sp)}
                >
                  <Trash2 size={13} />
                </button>
                <span class="persona-detail-hint">
                  {tx('详情', 'Details')}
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
