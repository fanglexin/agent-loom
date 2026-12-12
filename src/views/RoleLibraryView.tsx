import { computed, defineComponent, ref } from 'vue';
import type { EngineType, HireStatus, SpecialistProfile } from '../../shared/types';
import { specialistsApi } from '../api/specialistsApi';
import { PersonaCard } from '../components/role/PersonaCard';
import { QuickGenerateRoleModal } from '../components/role/QuickGenerateRoleModal';
import { QuickManualRoleModal } from '../components/role/QuickManualRoleModal';
import { RoleDetailDrawer } from '../components/role/RoleDetailDrawer';
import { RoleEditorModal } from '../components/role/RoleEditorModal';
import { useGuildStore } from '../composables/useGuildStore';
import { t, tx } from '../i18n';
import { confirmAction } from '../utils/confirm';

export const RoleLibraryView = defineComponent({
  name: 'RoleLibraryView',
  setup() {
    const store = useGuildStore();
    const search = ref('');
    const engineFilter = ref<'all' | EngineType>('all');
    const statusFilter = ref<'all' | HireStatus>('all');
    const quickModalOpen = ref(false);
    const manualQuickModalOpen = ref(false);
    const editorModalOpen = ref(false);
    const editingRole = ref<SpecialistProfile | null>(null);
    const selectedRoleId = ref<string | null>(null);
    const saving = ref(false);

    const selectedRole = computed(
      () => store.specialists.value.find((s) => s.id === selectedRoleId.value) || null,
    );

    const activeLessonCountBySp = computed(() => {
      const m = new Map<string, number>();
      for (const l of store.lessons.value) {
        if (l.tier === 'soft' || l.tier === 'promoted_hard_gate') {
          m.set(l.specialistId, (m.get(l.specialistId) || 0) + 1);
        }
      }
      return m;
    });

    const filteredSpecialists = computed(() => {
      const q = search.value.trim().toLowerCase();
      return store.specialists.value.filter((sp) => {
        if (engineFilter.value !== 'all' && sp.engine !== engineFilter.value) return false;
        if (statusFilter.value !== 'all' && sp.hireStatus !== statusFilter.value) return false;
        if (!q) return true;
        return [
          sp.personaName || '',
          sp.name,
          sp.roleTitle,
          sp.tagline,
          ...(sp.specialtyTags || []),
          ...(sp.boundSkills || []),
        ]
          .join(' ')
          .toLowerCase()
          .includes(q);
      });
    });

    function openQuickCreate() {
      quickModalOpen.value = true;
    }

    function openManualCreate() {
      quickModalOpen.value = false;
      editingRole.value = null;
      editorModalOpen.value = true;
    }

    function openEdit(sp: SpecialistProfile) {
      editingRole.value = sp;
      editorModalOpen.value = true;
    }

    async function handleQuickCreated(created: SpecialistProfile) {
      quickModalOpen.value = false;
      await Promise.all([store.refreshSpecialists(), store.refreshStorage()]);
      const name = created.personaName || created.name;
      if (created.hireStatus === 'hired') {
        store.showToast(
          tx(
            `✅ 已跳过面试，直接创建并录用「${name}」（引擎：${created.engine}）`,
            `✅ Created and hired "${name}" directly (Engine: ${created.engine})`,
          ),
          4200,
        );
        return;
      }
      // Guide user to bind an engine on the newly created candidate role
      editingRole.value = created;
      editorModalOpen.value = true;
      store.showToast(
        tx(
          `✅ 已创建「${name}」（待面试），可选择挂载引擎后去面试，或直接录用上岗`,
          `✅ Created "${name}" (Candidate). Bind an engine to interview, or hire directly`,
        ),
        4500,
      );
    }

    async function handleDirectHire(sp: SpecialistProfile) {
      try {
        const res = await specialistsApi.directHire(sp.id);
        await Promise.all([store.refreshSpecialists(), store.refreshStorage()]);
        const hired = res.specialist || sp;
        const name = hired.personaName || hired.name;
        store.showToast(
          tx(
            `✅ 已跳过面试，直接录用「${name}」正式上岗（引擎：${hired.engine}）`,
            `✅ Hired "${name}" directly (Engine: ${hired.engine})`,
          ),
        );
      } catch (err) {
        store.showToast(
          tx(
            `直接录用失败：${(err as Error).message}`,
            `Direct hire failed: ${(err as Error).message}`,
          ),
        );
      }
    }

    async function handleSave(payload: Partial<SpecialistProfile>) {
      saving.value = true;
      try {
        if (editingRole.value) {
          await specialistsApi.update(editingRole.value.id, payload);
          const name = payload.personaName || payload.name;
          store.showToast(
            payload.hireStatus === 'hired' && editingRole.value.hireStatus !== 'hired'
              ? tx(
                  `✅ 已保存并跳过面试直接录用「${name}」`,
                  `✅ Saved and hired "${name}" directly`,
                )
              : tx(`已更新专家档案「${name}」`, `Updated role profile "${name}"`),
          );
        } else {
          const created = await specialistsApi.create(payload);
          await Promise.all([store.refreshSpecialists(), store.refreshStorage()]);
          const name = created.personaName || created.name;
          if (created.hireStatus === 'hired') {
            editorModalOpen.value = false;
            store.showToast(
              tx(
                `✅ 已跳过面试，直接创建并录用「${name}」正式上岗`,
                `✅ Created and hired "${name}" directly`,
              ),
            );
            saving.value = false;
            return;
          }
          editingRole.value = created;
          store.showToast(
            tx(
              `已创建「${name}」，可继续选择挂载引擎、面试或直接录用`,
              `Created "${name}". You can now bind an engine, interview, or hire directly`,
            ),
          );
          saving.value = false;
          return;
        }
        editorModalOpen.value = false;
        await Promise.all([store.refreshSpecialists(), store.refreshStorage()]);
      } catch (err) {
        store.showToast(
          tx(`保存失败：${(err as Error).message}`, `Save failed: ${(err as Error).message}`),
        );
      } finally {
        saving.value = false;
      }
    }

    async function handleClone(sp: SpecialistProfile) {
      const candidates = store.availableAiEngines.value;
      const alt = candidates.find((e) => e.engine !== sp.engine);
      const altEngine: EngineType = alt?.engine || 'primary';
      const defaultPersona = `${sp.personaName || sp.name} (${
        alt
          ? tx(`${alt.displayName} 变体`, `${alt.displayName} Variant`)
          : tx('变体', 'Variant')
      })`;
      try {
        const cloned = await specialistsApi.clone(sp.id, {
          engine: altEngine,
          personaName: defaultPersona,
        });
        await Promise.all([store.refreshSpecialists(), store.refreshStorage()]);
        store.showToast(
          tx(
            `已克隆同岗位变体「${cloned.personaName}」（${store.formatEngineLabel(cloned.engine)}）`,
            `Cloned role variant "${cloned.personaName}" (${store.formatEngineLabel(cloned.engine)})`,
          ),
        );
      } catch (err) {
        store.showToast(
          tx(`克隆失败：${(err as Error).message}`, `Clone failed: ${(err as Error).message}`),
        );
      }
    }

    async function handleDelete(sp: SpecialistProfile) {
      const name = sp.personaName || sp.name;
      const ok = await confirmAction({
        title: tx(`确认删除专家角色「${name}」吗？`, `Delete role "${name}"?`),
        content: sp.isMetaInterviewer
          ? tx(
              '该角色为主考官，删除后面试出题与初评将由系统内置模板兜底，仍可随时新建角色；同时会清理编排图中引用该角色的孤立节点。',
              'This role is the Lead Interviewer. After deletion, interviews will fall back to built-in templates, and orphaned workflow nodes referencing this role will be removed.',
            )
          : tx(
              '不会影响本地设备引擎配置；将自动清理编排图中引用该角色的孤立节点。',
              'Local engine settings will not be affected. Orphaned workflow nodes referencing this role will be removed automatically.',
            ),
        okText: t('common.dangerConfirm'),
      });
      if (!ok) return;
      try {
        const res = await specialistsApi.remove(sp.id);
        if (selectedRoleId.value === sp.id) {
          selectedRoleId.value = null;
        }
        await Promise.all([store.refreshSpecialists(), store.refreshWorkflows(), store.refreshStorage()]);
        store.showToast(
          tx(
            `已移除专家「${name}」${res.removedNodes ? `（同步清理 ${res.removedNodes} 个画布节点）` : ''}`,
            `Removed role "${name}"${res.removedNodes ? ` (cleaned up ${res.removedNodes} workflow node(s))` : ''}`,
          ),
        );
      } catch (err) {
        store.showToast(
          tx(`删除失败：${(err as Error).message}`, `Delete failed: ${(err as Error).message}`),
        );
      }
    }

    return () => {
      const primaryDisplay = store.primaryEngine.value?.displayName || tx('未配置', 'Not configured');
      return (
        <div class="role-library-page">
          <div class="page-header-bar">
            <div>
              <h2 class="page-h2">{t('nav.roles')}</h2>
              <p class="page-sub">
                {tx(
                  `由主 Agent（${primaryDisplay}）驱动一句话快速建角；所有角色默认「跟随主 Agent」，也可独立挂载任意引擎，支持一键上岗与面试考核`,
                  `Draft roles in one sentence with Primary Agent (${primaryDisplay}). Roles follow Primary Agent by default or bind any engine independently, supporting direct hire and interviews.`,
                )}
              </p>
            </div>
            <div style="display:flex;gap:8px;align-items:center;">
              <button class="wh-pill-btn" onClick={() => (store.engineDrawerOpen.value = true)}>
                {tx('⚙ 引擎配置', '⚙ Engines')}
              </button>
              <button class="wh-pill-btn" onClick={openQuickCreate}>
                {tx('✨ Agent 一句话生成', '✨ AI Quick Generate')}
              </button>
              <button
                class="wh-pill-btn is-primary"
                onClick={() => (manualQuickModalOpen.value = true)}
              >
                {tx('+ 手动快速新建', '+ Quick Manual Create')}
              </button>
            </div>
          </div>

          <div class="filter-bar">
            <input
              class="input"
              style="max-width:300px;"
              value={search.value}
              placeholder={tx(
                '搜索角色名称、岗位、侧重点标签或绑定 Skill…',
                'Search role name, title, tags, or bound skills…',
              )}
              onInput={(e) => (search.value = (e.target as HTMLInputElement).value)}
            />
            <select
              class="select"
              style="width:180px;"
              value={engineFilter.value}
              onChange={(e) => (engineFilter.value = (e.target as HTMLSelectElement).value as any)}
            >
              <option value="all">{tx('全部挂载引擎', 'All Engines')}</option>
              <option value="primary">★ {t('common.followPrimary')}</option>
              {(store.toolchain.value?.engines || []).map((eng) => (
                <option key={eng.engine} value={eng.engine}>
                  {eng.displayName}
                </option>
              ))}
            </select>
            <select
              class="select"
              style="width:150px;"
              value={statusFilter.value}
              onChange={(e) => (statusFilter.value = (e.target as HTMLSelectElement).value as any)}
            >
              <option value="all">{tx('全部上岗状态', 'All Statuses')}</option>
              <option value="hired">{tx('已正式上岗', 'Hired')}</option>
              <option value="probation">{tx('试用期观察', 'Probation')}</option>
              <option value="candidate">{tx('待面试考核', 'Candidate')}</option>
            </select>
            <span class="pill pill-soft tabular">
              {tx(
                `共 ${filteredSpecialists.value.length} 位专家`,
                `${filteredSpecialists.value.length} role(s)`,
              )}
            </span>
          </div>

        <div class="persona-grid">
          {filteredSpecialists.value.map((sp) => (
            <PersonaCard
              key={sp.id}
              specialist={sp}
              lessonCount={activeLessonCountBySp.value.get(sp.id) || 0}
              artifactCount={store.artifactCountsBySp.value[sp.id] || 0}
              selected={selectedRoleId.value === sp.id}
              onSelect={(s: SpecialistProfile) => {
                selectedRoleId.value = s.id;
              }}
              onConsult={(s: SpecialistProfile) => store.openConsultDrawer(s.id)}
              onInterview={(s: SpecialistProfile) => store.goToInterview(s.id)}
              onDirect-hire={handleDirectHire}
              onDelete={handleDelete}
            />
          ))}
        </div>

        <RoleDetailDrawer
          specialist={selectedRole.value}
          lessonCount={selectedRole.value ? activeLessonCountBySp.value.get(selectedRole.value.id) || 0 : 0}
          artifactCount={selectedRole.value ? store.artifactCountsBySp.value[selectedRole.value.id] || 0 : 0}
          onClose={() => {
            selectedRoleId.value = null;
          }}
          onEdit={openEdit}
          onClone={handleClone}
          onConsult={(s: SpecialistProfile) => store.openConsultDrawer(s.id)}
          onInterview={(s: SpecialistProfile) => store.goToInterview(s.id)}
          onDirect-hire={handleDirectHire}
          onAdd-to-flow={(s: SpecialistProfile) => store.addSpecialistToActiveWorkflow(s)}
          onDelete={handleDelete}
        />

        <QuickManualRoleModal
          open={manualQuickModalOpen.value}
          onClose={() => (manualQuickModalOpen.value = false)}
          onCreated={(sp: SpecialistProfile) => {
            selectedRoleId.value = sp.id;
          }}
        />

        <QuickGenerateRoleModal
          open={quickModalOpen.value}
          skills={store.installedSkills.value}
          onClose={() => (quickModalOpen.value = false)}
          onSwitch-manual={openManualCreate}
          onCreated={handleQuickCreated}
        />

        <RoleEditorModal
          open={editorModalOpen.value}
          editing={editingRole.value}
          skills={store.installedSkills.value}
          saving={saving.value}
          onClose={() => (editorModalOpen.value = false)}
          onSubmit={handleSave}
        />
      </div>
      );
    };
  },
});
