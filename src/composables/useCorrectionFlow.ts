import { reactive, ref } from 'vue';
import type { CorrectionInboxItem } from '../../shared/types';
import { memoryApi, type LessonDraftInput } from '../api/memoryApi';
import { refreshMemory, refreshStorage, showToast, useGuildStore } from './useGuildStore';

const refineOpen = ref(false);
const refineBusy = ref(false);
const currentCorrection = ref<CorrectionInboxItem | null>(null);

const draftForm = reactive<LessonDraftInput>({
  specialistId: '',
  title: '',
  trigger: '',
  rootCause: '',
  rule: '',
  evidence: '',
  boundary: '',
  tags: [],
  severity: 'high',
  tier: 'draft',
});

const promoteForm = reactive({
  enabled: false,
  fileGlob: '**/*.{ts,tsx,js,css,html}',
  kind: 'forbid_regex' as 'forbid_regex' | 'require_regex',
  pattern: '',
  severity: 'high' as 'blocking' | 'high',
});

export function useCorrectionFlow() {
  const store = useGuildStore();

  async function openRefineForCorrection(item: CorrectionInboxItem): Promise<void> {
    try {
      const res = await memoryApi.getCorrectionDraft(item.id);
      currentCorrection.value = res.correction;
      Object.assign(draftForm, res.draftInput);
      promoteForm.enabled = false;
      promoteForm.pattern = '';
      refineOpen.value = true;
      store.latestReminder.value = null;
    } catch (err) {
      showToast(`加载总结草案失败：${(err as Error).message}`);
    }
  }

  async function dismissCorrection(item: CorrectionInboxItem): Promise<void> {
    await memoryApi.updateCorrection(item.id, { status: 'dismissed' });
    if (store.latestReminder.value?.id === item.id) {
      store.latestReminder.value = null;
    }
    await refreshMemory();
    await refreshStorage();
    showToast('已忽略该次一次性纠偏');
  }

  function keepInInbox(): void {
    store.latestReminder.value = null;
    showToast('已放入「自主进化库 → 待整理纠错」收件箱，稍后可统一总结');
  }

  async function submitRefineDecision(mode: 'draft' | 'soft' | 'hard_gate'): Promise<void> {
    if (!currentCorrection.value) return;
    refineBusy.value = true;
    try {
      const res = await memoryApi.refineCorrection(currentCorrection.value.id, {
        ...draftForm,
        tier: mode === 'draft' ? 'draft' : 'soft',
      });

      if (mode === 'hard_gate' && res.lesson) {
        if (!promoteForm.pattern.trim()) {
          showToast('晋升 L3 硬门禁需要填写正则表达式 pattern');
          refineBusy.value = false;
          return;
        }
        await memoryApi.promoteLesson(res.lesson.id, {
          name: draftForm.title,
          fileGlob: promoteForm.fileGlob,
          kind: promoteForm.kind,
          pattern: promoteForm.pattern,
          severity: promoteForm.severity,
        });
        showToast(`✅ 已总结并晋升为 L3 确定性硬门禁（${res.lesson.id}）`);
      } else if (mode === 'soft') {
        showToast(`💉 已确认并注入专家 L1 记忆（${res.lesson.id}）`);
      } else {
        showToast(`📝 已保存为「待决定草案」（${res.lesson.id}）—— 暂不注入专家 Prompt`);
      }

      refineOpen.value = false;
      currentCorrection.value = null;
      await refreshMemory();
      await refreshStorage();
    } catch (err) {
      showToast(`提交失败：${(err as Error).message}`);
    } finally {
      refineBusy.value = false;
    }
  }

  return {
    refineOpen,
    refineBusy,
    currentCorrection,
    draftForm,
    promoteForm,
    openRefineForCorrection,
    dismissCorrection,
    keepInInbox,
    submitRefineDecision,
  };
}
