import { defineComponent, reactive, ref, watch } from 'vue';
import type { ResourceRequestPayload } from '../../../shared/types';
import { tx } from '../../i18n';

export const ResourceRequestCard = defineComponent({
  name: 'ResourceRequestCard',
  props: {
    request: { type: Object as () => ResourceRequestPayload, required: true },
    busy: { type: Boolean, default: false },
  },
  emits: ['submit', 'assume'],
  setup(props, { emit }) {
    const values = reactive<Record<string, any>>({});
    const extraNote = ref('');

    watch(
      () => props.request,
      (req) => {
        for (const item of req.items || []) {
          if (values[item.key] === undefined) {
            values[item.key] = item.type === 'boolean' ? false : item.options?.[0] || '';
          }
        }
      },
      { immediate: true },
    );

    function handleSubmit() {
      emit('submit', { resourceResponse: { ...values }, note: extraNote.value.trim() });
    }

    return () => {
      const req = props.request;
      return (
        <div class="resource-request-card">
          <div class="rr-head">
            <span class="pill pill-checkpoint">
              {tx('🙋 专家请求补充外部资源', '🙋 Specialist requests external resources')}
            </span>
            <span style="font-size:12px;color:var(--text-secondary);">{req.reason}</span>
          </div>

          <div class="rr-fields">
            {req.items.map((item) => (
              <label key={item.key} class="field-mini">
                <span>
                  {item.label}{' '}
                  {item.required ? <em style="color:var(--danger);">*</em> : tx('（可选）', '(optional)')}
                </span>
                {item.type === 'textarea' ? (
                  <textarea
                    class="textarea"
                    rows={2}
                    value={String(values[item.key] || '')}
                    placeholder={item.hint || ''}
                    onInput={(e) => (values[item.key] = (e.target as HTMLTextAreaElement).value)}
                  />
                ) : item.type === 'select' && item.options?.length ? (
                  <select
                    class="select"
                    value={String(values[item.key] || '')}
                    onChange={(e) => (values[item.key] = (e.target as HTMLSelectElement).value)}
                  >
                    {item.options.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                ) : item.type === 'boolean' ? (
                  <label class="check-row">
                    <input
                      type="checkbox"
                      checked={Boolean(values[item.key])}
                      onChange={(e) => (values[item.key] = (e.target as HTMLInputElement).checked)}
                    />
                    <span>{item.hint || tx('是', 'Yes')}</span>
                  </label>
                ) : (
                  <input
                    class="input"
                    type={item.type === 'url' ? 'url' : 'text'}
                    value={String(values[item.key] || '')}
                    placeholder={item.hint || ''}
                    onInput={(e) => (values[item.key] = (e.target as HTMLInputElement).value)}
                  />
                )}
              </label>
            ))}

            <label class="field-mini">
              <span>{tx('附加说明（可选）', 'Additional notes (optional)')}</span>
              <input
                class="input"
                value={extraNote.value}
                placeholder={tx('如有额外背景或限制，可附带一句', 'Add any extra context or constraints')}
                onInput={(e) => (extraNote.value = (e.target as HTMLInputElement).value)}
              />
            </label>
          </div>

          <div class="rr-actions">
            <button class="btn btn-sm btn-primary" disabled={props.busy} onClick={handleSubmit}>
              {props.busy
                ? tx('提交续跑中…', 'Submitting & resuming…')
                : tx('📦 提交资源并继续产出', '📦 Submit & Continue')}
            </button>
            {req.canProceedWithAssumptions && (
              <button
                class="btn btn-sm"
                disabled={props.busy}
                title={req.defaultAssumption || tx('使用专家默认假设完成', 'Proceed using default assumptions')}
                onClick={() => emit('assume', { note: extraNote.value.trim() })}
              >
                {tx('按默认假设直接做完', 'Continue with Defaults')}
              </button>
            )}
          </div>
        </div>
      );
    };
  },
});
