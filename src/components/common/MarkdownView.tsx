import { tx } from '../../i18n';
import DOMPurify from 'dompurify';
import { marked } from 'marked';
import { computed, defineComponent } from 'vue';
import { prepareStreamingMarkdown } from '../../utils/markdown';

marked.setOptions({
  gfm: true,
  breaks: true,
});

export const MarkdownView = defineComponent({
  name: 'MarkdownView',
  props: {
    content: { type: String, default: '' },
    streaming: { type: Boolean, default: false },
    variant: { type: String as () => 'thinking' | 'answer' | 'compact', default: 'answer' },
    emptyText: { type: String, default: '' },
  },
  setup(props) {
    const html = computed(() => {
      const prepared = prepareStreamingMarkdown(props.content, props.streaming);
      if (!prepared) return '';
      const parsed = marked.parse(prepared) as string;
      return DOMPurify.sanitize(parsed, {
        USE_PROFILES: { html: true },
      });
    });

    return () => {
      const boxClass =
        props.variant === 'thinking'
          ? 'thinking-box md-prose'
          : props.variant === 'compact'
            ? 'compact-md-box md-prose'
            : 'answer-box md-prose';

      if (!html.value) {
        return (
          <div class={`${boxClass} ${props.streaming ? 'is-streaming' : ''}`}>
            <span style="color:var(--text-muted);">{props.emptyText || tx('（暂无内容）', '(No content)')}</span>
          </div>
        );
      }
      return (
        <div
          class={`${boxClass} ${props.streaming ? 'is-streaming' : ''}`}
          innerHTML={html.value}
        />
      );
    };
  },
});
