import { defineComponent, onMounted, ref } from 'vue';
import { Button, Input } from 'ant-design-vue';
import { fsApi } from '../../api/scheduleApi';
import { useGuildStore } from '../../composables/useGuildStore';

export const DirectoryPicker = defineComponent({
  name: 'DirectoryPicker',
  props: {
    modelValue: { type: String, default: '' },
    placeholder: { type: String, default: '输入或选择本地代码仓库 / 工作区目录' },
    compact: { type: Boolean, default: false },
  },
  emits: ['update:modelValue'],
  setup(props, { emit }) {
    const store = useGuildStore();
    const picking = ref(false);
    const recentDirs = ref<string[]>([]);

    async function loadRecent() {
      try {
        recentDirs.value = await fsApi.recentDirs();
      } catch {
        // ignore
      }
    }

    onMounted(() => {
      void loadRecent();
    });

    async function handlePickerClick() {
      // Allow clicking again while waiting to immediately cancel the pending OS dialog
      if (picking.value) {
        picking.value = false;
        try {
          await fsApi.cancelPickDirectory();
        } catch {
          // ignore
        }
        return;
      }

      picking.value = true;
      try {
        const res = await fsApi.pickDirectoryNative(props.modelValue || undefined);
        if (!res.cancelled && res.path) {
          emit('update:modelValue', res.path);
          void loadRecent();
          store.showToast(`已选择目录：${res.path}`);
        } else if (res.error) {
          store.showToast(res.error);
        }
      } catch (err) {
        store.showToast(`打开系统目录选择器失败：${(err as Error).message}`);
      } finally {
        picking.value = false;
      }
    }

    return () => (
      <div class="dir-picker">
        <div class="dir-picker-row">
          <Input
            class="input dir-picker-input"
            size={props.compact ? 'small' : 'middle'}
            style={`flex:1;font-family:var(--font-mono);font-size:${props.compact ? '11.5px' : '12px'};${props.compact ? 'padding:4px 8px;' : ''}`}
            value={props.modelValue}
            placeholder={props.placeholder}
            onInput={(e) => emit('update:modelValue', (e.target as HTMLInputElement).value)}
          />
          <Button
            size="small"
            type={picking.value ? 'dashed' : 'default'}
            title={picking.value ? '点击取消当前系统选择弹窗' : '调用系统原生文件夹选择弹窗'}
            onClick={handlePickerClick}
          >
            {picking.value ? '✕ 取消选择' : '📁 选择目录'}
          </Button>
        </div>

        {!props.compact && recentDirs.value.length > 0 && (
          <div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:5px;">
            {recentDirs.value.slice(0, 5).map((dir) => (
              <Button
                key={dir}
                type={props.modelValue === dir ? 'primary' : 'text'}
                size="small"
                title={dir}
                onClick={() => emit('update:modelValue', dir)}
              >
                {dir.split(/[\\/]/).filter(Boolean).pop() || dir}
              </Button>
            ))}
          </div>
        )}
      </div>
    );
  },
});
