import { Modal } from 'ant-design-vue';
import { Check, Palette, RotateCcw, Sliders, Wrench } from 'lucide-vue-next';
import { defineComponent, ref, watch } from 'vue';
import type { WorkbenchPreferences } from '../../../shared/types';
import {
  useAppearancePrefs,
  type FontScale,
  type NavLayout,
  type RadiusStyle,
  type StylePresetId,
  type ThemePreference,
  type UiDensity,
} from '../../composables/useAppearancePrefs';
import { useGuildStore } from '../../composables/useGuildStore';
import { languagePreference, setLocale, t, type LanguagePreference } from '../../i18n';

type SettingsTab = 'style' | 'layout' | 'workbench';

export const SettingsModal = defineComponent({
  name: 'SettingsModal',
  props: {
    open: { type: Boolean, required: true },
  },
  emits: ['close'],
  setup(props, { emit }) {
    const store = useGuildStore();
    const {
      prefs,
      presets,
      updateAppearancePrefs,
      applyStylePreset,
      resetAppearancePrefs,
    } = useAppearancePrefs();

    const activeTab = ref<SettingsTab>('style');
    const savingWorkbench = ref(false);
    const localWorkbench = ref<WorkbenchPreferences>({ ...store.workbenchPreferences.value });

    watch(
      () => store.workbenchPreferences.value,
      (val) => {
        localWorkbench.value = { ...val };
      },
      { deep: true },
    );

    watch(
      () => props.open,
      (isOpen) => {
        if (isOpen) {
          localWorkbench.value = { ...store.workbenchPreferences.value };
        }
      },
    );

    function handleSelectPreset(id: StylePresetId): void {
      applyStylePreset(id);
      store.showToast(
        t('settings.styleSwitchedToast', { name: t(`settings.preset.${id}.name`) }),
        2400,
        true,
      );
    }

    async function saveWorkbenchPatch(patch: Partial<WorkbenchPreferences>): Promise<void> {
      savingWorkbench.value = true;
      try {
        await store.updateWorkbenchPreferences(patch);
        store.showToast(t('settings.workbench.savedToast'), 2000, true);
      } finally {
        savingWorkbench.value = false;
      }
    }

    return () => (
      <Modal
        open={props.open}
        title={t('settings.title')}
        footer={null}
        width={580}
        onCancel={() => emit('close')}
      >
        <div class="wh-settings-shell">
          <div class="wh-settings-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab.value === 'style'}
              class={`wh-settings-tab ${activeTab.value === 'style' ? 'is-active' : ''}`}
              onClick={() => { activeTab.value = 'style'; }}
            >
              <Palette size={13} style="vertical-align: -2px; margin-right: 5px;" />
              {t('settings.tab.style')}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab.value === 'layout'}
              class={`wh-settings-tab ${activeTab.value === 'layout' ? 'is-active' : ''}`}
              onClick={() => { activeTab.value = 'layout'; }}
            >
              <Sliders size={13} style="vertical-align: -2px; margin-right: 5px;" />
              {t('settings.tab.layout')}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab.value === 'workbench'}
              class={`wh-settings-tab ${activeTab.value === 'workbench' ? 'is-active' : ''}`}
              onClick={() => { activeTab.value = 'workbench'; }}
            >
              <Wrench size={13} style="vertical-align: -2px; margin-right: 5px;" />
              {t('settings.tab.workbench')}
            </button>
          </div>

          {activeTab.value === 'style' && (
            <>
              <div style="display: flex; align-items: center; justify-content: space-between;">
                <span style="font-size: 12.5px; font-weight: 600; color: var(--text-secondary);">
                  {t('settings.preset.heading')}
                </span>
                {prefs.presetId === 'custom' && (
                  <span class="wh-side-count is-info">{t('settings.preset.customBadge')}</span>
                )}
              </div>

              <div class="wh-preset-grid">
                {presets.map((preset) => {
                  const isActive = prefs.presetId === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      class={`wh-preset-card ${isActive ? 'is-active' : ''}`}
                      onClick={() => handleSelectPreset(preset.id)}
                    >
                      <div
                        class="wh-preset-preview"
                        style={{
                          background: preset.previewBg,
                          color: preset.previewText,
                        }}
                      >
                        <div
                          style={{
                            width: '54%',
                            height: '18px',
                            borderRadius: '4px',
                            background: preset.previewSurface,
                            border: '1px solid rgba(128, 128, 128, 0.2)',
                          }}
                        />
                        <div class="wh-preset-swatches">
                          <span class="wh-preset-dot" style={{ background: preset.previewSurface }} />
                          <span class="wh-preset-dot" style={{ background: preset.previewAccent }} />
                        </div>
                      </div>
                      <div class="wh-preset-title">
                        <span>{t(`settings.preset.${preset.id}.name`)}</span>
                        {isActive && <Check size={14} style="color: var(--accent);" />}
                      </div>
                      <div class="wh-preset-desc">{t(`settings.preset.${preset.id}.desc`)}</div>
                    </button>
                  );
                })}
              </div>

              <div class="wh-settings-section">
                <div class="wh-setting-row">
                  <div class="wh-setting-meta">
                    <label for="app-language" class="wh-setting-label">
                      {t('settings.language')}
                    </label>
                  </div>
                  <div class="wh-setting-control">
                    <select
                      id="app-language"
                      class="select"
                      value={languagePreference.value}
                      onChange={(event) =>
                        setLocale((event.target as HTMLSelectElement).value as LanguagePreference)
                      }
                    >
                      <option value="system">{t('settings.systemLanguage')}</option>
                      <option value="zh-CN" lang="zh-CN">简体中文</option>
                      <option value="en-US" lang="en-US">English</option>
                    </select>
                  </div>
                </div>
              </div>
            </>
          )}

          {activeTab.value === 'layout' && (
            <div class="wh-settings-section">
              <div class="wh-setting-row">
                <div class="wh-setting-meta">
                  <span class="wh-setting-label">{t('settings.theme')}</span>
                  <span class="wh-setting-hint">{t('settings.theme.hint')}</span>
                </div>
                <div class="wh-setting-control">
                  <select
                    class="select"
                    value={prefs.theme}
                    onChange={(e) =>
                      updateAppearancePrefs({ theme: (e.target as HTMLSelectElement).value as ThemePreference })
                    }
                  >
                    <option value="system">{t('settings.theme.system')}</option>
                    <option value="light">{t('settings.theme.light')}</option>
                    <option value="dark">{t('settings.theme.dark')}</option>
                    <option value="warm">{t('settings.theme.warm')}</option>
                  </select>
                </div>
              </div>

              <div class="wh-setting-row">
                <div class="wh-setting-meta">
                  <span class="wh-setting-label">{t('settings.navLayout')}</span>
                  <span class="wh-setting-hint">{t('settings.navLayout.hint')}</span>
                </div>
                <div class="wh-setting-control">
                  <select
                    class="select"
                    value={prefs.navLayout}
                    onChange={(e) =>
                      updateAppearancePrefs({ navLayout: (e.target as HTMLSelectElement).value as NavLayout })
                    }
                  >
                    <option value="sidebar">{t('settings.navLayout.sidebar')}</option>
                    <option value="topbar">{t('settings.navLayout.topbar')}</option>
                  </select>
                </div>
              </div>

              <div class="wh-setting-row">
                <div class="wh-setting-meta">
                  <span class="wh-setting-label">{t('settings.density')}</span>
                  <span class="wh-setting-hint">{t('settings.density.hint')}</span>
                </div>
                <div class="wh-setting-control">
                  <select
                    class="select"
                    value={prefs.density}
                    onChange={(e) =>
                      updateAppearancePrefs({ density: (e.target as HTMLSelectElement).value as UiDensity })
                    }
                  >
                    <option value="comfortable">{t('settings.density.comfortable')}</option>
                    <option value="compact">{t('settings.density.compact')}</option>
                  </select>
                </div>
              </div>

              <div class="wh-setting-row">
                <div class="wh-setting-meta">
                  <span class="wh-setting-label">{t('settings.radius')}</span>
                  <span class="wh-setting-hint">{t('settings.radius.hint')}</span>
                </div>
                <div class="wh-setting-control">
                  <select
                    class="select"
                    value={prefs.radiusStyle}
                    onChange={(e) =>
                      updateAppearancePrefs({ radiusStyle: (e.target as HTMLSelectElement).value as RadiusStyle })
                    }
                  >
                    <option value="sharp">{t('settings.radius.sharp')}</option>
                    <option value="default">{t('settings.radius.default')}</option>
                    <option value="soft">{t('settings.radius.soft')}</option>
                  </select>
                </div>
              </div>

              <div class="wh-setting-row">
                <div class="wh-setting-meta">
                  <span class="wh-setting-label">{t('settings.fontScale')}</span>
                  <span class="wh-setting-hint">{t('settings.fontScale.hint')}</span>
                </div>
                <div class="wh-setting-control">
                  <select
                    class="select"
                    value={prefs.fontScale}
                    onChange={(e) =>
                      updateAppearancePrefs({ fontScale: (e.target as HTMLSelectElement).value as FontScale })
                    }
                  >
                    <option value="compact">{t('settings.fontScale.compact')}</option>
                    <option value="default">{t('settings.fontScale.default')}</option>
                    <option value="large">{t('settings.fontScale.large')}</option>
                  </select>
                </div>
              </div>
            </div>
          )}

          {activeTab.value === 'workbench' && (
            <div class="wh-settings-section">
              <div class="wh-setting-row">
                <div class="wh-setting-meta">
                  <span class="wh-setting-label">{t('settings.workbench.defaultRepo')}</span>
                  <span class="wh-setting-hint">{t('settings.workbench.defaultRepoHint')}</span>
                </div>
                <div class="wh-setting-control" style="width: 230px;">
                  <input
                    type="text"
                    class="input"
                    style="width: 100%;"
                    value={localWorkbench.value.defaultRepo}
                    placeholder={t('settings.workbench.defaultRepoPlaceholder')}
                    disabled={savingWorkbench.value}
                    onInput={(e) => {
                      localWorkbench.value.defaultRepo = (e.target as HTMLInputElement).value;
                    }}
                    onBlur={() => {
                      if (localWorkbench.value.defaultRepo !== store.workbenchPreferences.value.defaultRepo) {
                        void saveWorkbenchPatch({ defaultRepo: localWorkbench.value.defaultRepo });
                      }
                    }}
                  />
                </div>
              </div>

              <div class="wh-setting-row">
                <div class="wh-setting-meta">
                  <span class="wh-setting-label">{t('settings.workbench.defaultSandbox')}</span>
                  <span class="wh-setting-hint">{t('settings.workbench.defaultSandboxHint')}</span>
                </div>
                <div class="wh-setting-control">
                  <select
                    class="select"
                    value={localWorkbench.value.defaultSandbox}
                    disabled={savingWorkbench.value}
                    onChange={(e) => {
                      const val = (e.target as HTMLSelectElement).value as WorkbenchPreferences['defaultSandbox'];
                      localWorkbench.value.defaultSandbox = val;
                      void saveWorkbenchPatch({ defaultSandbox: val });
                    }}
                  >
                    <option value="read-only">{t('settings.workbench.sandboxReadOnly')}</option>
                    <option value="workspace-write">{t('settings.workbench.sandboxWrite')}</option>
                  </select>
                </div>
              </div>

              <div class="wh-setting-row">
                <div class="wh-setting-meta">
                  <span class="wh-setting-label">{t('settings.workbench.defaultEffort')}</span>
                  <span class="wh-setting-hint">{t('settings.workbench.defaultEffortHint')}</span>
                </div>
                <div class="wh-setting-control">
                  <select
                    class="select"
                    value={localWorkbench.value.defaultEffort}
                    disabled={savingWorkbench.value}
                    onChange={(e) => {
                      const val = (e.target as HTMLSelectElement).value as WorkbenchPreferences['defaultEffort'];
                      localWorkbench.value.defaultEffort = val;
                      void saveWorkbenchPatch({ defaultEffort: val });
                    }}
                  >
                    <option value="high">{t('settings.workbench.effortHigh')}</option>
                    <option value="medium">{t('settings.workbench.effortMedium')}</option>
                    <option value="low">{t('settings.workbench.effortLow')}</option>
                  </select>
                </div>
              </div>

              <div class="wh-setting-row">
                <div class="wh-setting-meta">
                  <span class="wh-setting-label">{t('settings.workbench.defaultTimeout')}</span>
                  <span class="wh-setting-hint">{t('settings.workbench.defaultTimeoutHint')}</span>
                </div>
                <div class="wh-setting-control" style="width: 110px;">
                  <input
                    type="number"
                    min={30}
                    max={3600}
                    step={30}
                    class="input"
                    style="width: 100%;"
                    value={localWorkbench.value.defaultTimeoutSec}
                    disabled={savingWorkbench.value}
                    onInput={(e) => {
                      const num = Number((e.target as HTMLInputElement).value);
                      if (Number.isFinite(num)) localWorkbench.value.defaultTimeoutSec = num;
                    }}
                    onBlur={() => {
                      const clamped = Math.max(30, Math.min(3600, Math.round(localWorkbench.value.defaultTimeoutSec || 300)));
                      localWorkbench.value.defaultTimeoutSec = clamped;
                      if (clamped !== store.workbenchPreferences.value.defaultTimeoutSec) {
                        void saveWorkbenchPatch({ defaultTimeoutSec: clamped });
                      }
                    }}
                  />
                </div>
              </div>

              <div class="wh-setting-row">
                <div class="wh-setting-meta">
                  <span class="wh-setting-label">{t('settings.workbench.defaultRequireReview')}</span>
                  <span class="wh-setting-hint">{t('settings.workbench.defaultRequireReviewHint')}</span>
                </div>
                <div class="wh-setting-control">
                  <input
                    type="checkbox"
                    checked={localWorkbench.value.defaultRequireReview}
                    disabled={savingWorkbench.value}
                    onChange={(e) => {
                      const checked = (e.target as HTMLInputElement).checked;
                      localWorkbench.value.defaultRequireReview = checked;
                      void saveWorkbenchPatch({ defaultRequireReview: checked });
                    }}
                  />
                </div>
              </div>

              <div class="wh-setting-row">
                <div class="wh-setting-meta">
                  <span class="wh-setting-label">{t('settings.workbench.autoExpandThinking')}</span>
                  <span class="wh-setting-hint">{t('settings.workbench.autoExpandThinkingHint')}</span>
                </div>
                <div class="wh-setting-control">
                  <input
                    type="checkbox"
                    checked={localWorkbench.value.autoExpandThinking}
                    disabled={savingWorkbench.value}
                    onChange={(e) => {
                      const checked = (e.target as HTMLInputElement).checked;
                      localWorkbench.value.autoExpandThinking = checked;
                      void saveWorkbenchPatch({ autoExpandThinking: checked });
                    }}
                  />
                </div>
              </div>

              <div class="wh-setting-row">
                <div class="wh-setting-meta">
                  <span class="wh-setting-label">{t('settings.workbench.enableToasts')}</span>
                  <span class="wh-setting-hint">{t('settings.workbench.enableToastsHint')}</span>
                </div>
                <div class="wh-setting-control">
                  <input
                    type="checkbox"
                    checked={localWorkbench.value.enableToastNotifications}
                    disabled={savingWorkbench.value}
                    onChange={(e) => {
                      const checked = (e.target as HTMLInputElement).checked;
                      localWorkbench.value.enableToastNotifications = checked;
                      void saveWorkbenchPatch({ enableToastNotifications: checked });
                    }}
                  />
                </div>
              </div>
            </div>
          )}

          <div class="wh-settings-footer">
            <button
              type="button"
              class="wh-pill-btn"
              onClick={() => {
                resetAppearancePrefs();
                store.showToast(
                  t('settings.styleSwitchedToast', { name: t('settings.theme.system') }),
                  2200,
                  true,
                );
              }}
            >
              <RotateCcw size={13} />
              <span>{t('settings.resetStyle')}</span>
            </button>
            <span style="font-size: 11.5px; color: var(--text-muted);">
              {prefs.presetId === 'custom'
                ? t('settings.preset.customBadge')
                : prefs.presetId === 'system'
                  ? t('settings.theme.system')
                  : t(`settings.preset.${prefs.presetId}.name`)}
            </span>
          </div>
        </div>
      </Modal>
    );
  },
});
