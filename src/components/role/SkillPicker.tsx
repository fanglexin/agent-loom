import { computed, defineComponent, ref } from 'vue';
import type { InstalledSkillInfo } from '../../../shared/types';
import { tx } from '../../i18n';

export const SkillPicker = defineComponent({
  name: 'SkillPicker',
  props: {
    skills: { type: Array as () => InstalledSkillInfo[], required: true },
    modelValue: { type: Array as () => string[], required: true },
  },
  emits: ['update:modelValue'],
  setup(props, { emit }) {
    const query = ref('');

    const filtered = computed(() => {
      const q = query.value.trim().toLowerCase();
      if (!q) return props.skills;
      return props.skills.filter(
        (s) => s.name.toLowerCase().includes(q) || s.description.toLowerCase().includes(q),
      );
    });

    function toggle(name: string) {
      const set = new Set(props.modelValue);
      if (set.has(name)) set.delete(name);
      else set.add(name);
      emit('update:modelValue', [...set]);
    }

    return () => (
      <div class="skill-picker">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;">
          <input
            class="input"
            value={query.value}
            placeholder={tx(
              '筛选本地已安装 Skills（如 emil-design-eng / fuzzy-to-product）',
              'Filter installed local skills (e.g. emil-design-eng / fuzzy-to-product)',
            )}
            onInput={(e) => (query.value = (e.target as HTMLInputElement).value)}
          />
          <span class="pill pill-soft tabular">
            {tx(`已选 ${props.modelValue.length}`, `${props.modelValue.length} selected`)}
          </span>
        </div>
        <div class="skill-chip-grid">
          {filtered.value.map((sk) => {
            const active = props.modelValue.includes(sk.name);
            return (
              <button
                key={sk.name}
                type="button"
                class={`skill-chip ${active ? 'active' : ''}`}
                title={sk.description || sk.path}
                onClick={() => toggle(sk.name)}
              >
                <span class="skill-chip-name">{sk.name}</span>
                <span class="skill-chip-src">{sk.source}</span>
              </button>
            );
          })}
          {filtered.value.length === 0 && (
            <div style="color:var(--text-muted);font-size:12px;padding:6px;">
              {tx('未找到匹配的本地 Skill', 'No matching local skills found')}
            </div>
          )}
        </div>
      </div>
    );
  },
});
