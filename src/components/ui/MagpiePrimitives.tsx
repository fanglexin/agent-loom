import { defineComponent, type PropType } from 'vue';

export interface SegmentedOption<T extends string | number = string> {
  value: T;
  label: string;
}

export const GroupedList = defineComponent({
  name: 'GroupedList',
  props: {
    title: { type: String, default: '' },
    hint: { type: String, default: '' },
    count: { type: [String, Number], default: '' },
  },
  setup(props, { slots }) {
    return () => (
      <section>
        {(props.title || props.hint || slots.headExtra) && (
          <div class="wh-section-head">
            <div class="wh-section-title">
              {props.title && <span>{props.title}</span>}
              {props.count !== '' && <span class="wh-tag tabular">{props.count}</span>}
            </div>
            <div style="display:flex;align-items:center;gap:8px;">
              {props.hint && <span class="wh-section-hint">{props.hint}</span>}
              {slots.headExtra?.()}
            </div>
          </div>
        )}
        <div class="wh-list">{slots.default?.()}</div>
      </section>
    );
  },
});

export const SettingRow = defineComponent({
  name: 'SettingRow',
  props: {
    title: { type: String, required: true },
    subtitle: { type: String, default: '' },
    clickable: { type: Boolean, default: false },
  },
  emits: ['click'],
  setup(props, { slots, emit }) {
    return () => (
      <div
        class={`wh-row ${props.clickable ? 'is-clickable' : ''}`}
        onClick={(e) => {
          if (props.clickable) emit('click', e);
        }}
      >
        {slots.icon && <div class="wh-row-icon">{slots.icon()}</div>}
        <div class="wh-row-who">
          <div class="wh-row-title-line">
            <span class="wh-row-name">{props.title}</span>
            {slots.badges?.()}
          </div>
          {props.subtitle && (
            <div class="wh-row-sub" title={props.subtitle}>
              {props.subtitle}
            </div>
          )}
          {slots.below?.()}
        </div>
        {slots.controls && <div class="wh-row-controls">{slots.controls()}</div>}
      </div>
    );
  },
});

export const SegmentedControl = defineComponent({
  name: 'SegmentedControl',
  props: {
    modelValue: { type: [String, Number], required: true },
    options: {
      type: Array as PropType<Array<SegmentedOption<string | number>>>,
      required: true,
    },
    ariaLabel: { type: String, default: '' },
  },
  emits: ['update:modelValue'],
  setup(props, { emit }) {
    return () => (
      <div class="wh-seg" role="radiogroup" aria-label={props.ariaLabel || undefined}>
        {props.options.map((opt) => {
          const active = props.modelValue === opt.value;
          return (
            <button
              key={String(opt.value)}
              type="button"
              role="radio"
              aria-checked={active}
              class={`wh-seg-btn ${active ? 'is-on' : ''}`}
              onClick={() => {
                if (!active) emit('update:modelValue', opt.value);
              }}
            >
              {opt.label}
            </button>
          );
        })}
      </div>
    );
  },
});

export const StatusBadge = defineComponent({
  name: 'StatusBadge',
  props: {
    tone: {
      type: String as PropType<'ok' | 'warn' | 'err' | 'info' | 'muted'>,
      default: 'muted',
    },
    label: { type: String, required: true },
  },
  setup(props) {
    return () => (
      <span class={`wh-status is-${props.tone}`}>
        <span class="wh-status-mark" aria-hidden="true" />
        <span>{props.label}</span>
      </span>
    );
  },
});

export const QuietEmptyState = defineComponent({
  name: 'QuietEmptyState',
  props: {
    title: { type: String, required: true },
    description: { type: String, default: '' },
  },
  setup(props, { slots }) {
    return () => (
      <div class="wh-empty">
        <div class="wh-empty-title">{props.title}</div>
        {props.description && <div class="wh-empty-desc">{props.description}</div>}
        {slots.default && <div style="margin-top:8px;">{slots.default()}</div>}
      </div>
    );
  },
});
