import { computed, defineComponent, ref } from 'vue';
import type { EngineType, HireStatus, SpecialistProfile } from '../../shared/types';
import { specialistsApi } from '../api/specialistsApi';
import { PersonaCard } from '../components/role/PersonaCard';
import { QuickGenerateRoleModal } from '../components/role/QuickGenerateRoleModal';
import { QuickManualRoleModal } from '../components/role/QuickManualRoleModal';
import { RoleDetailDrawer } from '../components/role/RoleDetailDrawer';
import { RoleEditorModal } from '../components/role/RoleEditorModal';
import { useGuildStore } from '../composables/useGuildStore';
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
      if (created.hireStatus === 'hired') {
        store.showToast(
          `✅ 已跳过面试，直接创建并录用「${created.personaName || created.name}」（引擎：${created.engine}）`,
          4200,
        );
        return;
      }
      // Guide user to bind an engine on the newly created candidate role
      editingRole.value = created;
      editorModalOpen.value = true;
      store.showToast(
        `✅ 已创建「${created.personaName || created.name}」（待面试），可选择挂载引擎后去面试，或直接录用上岗`,
        4500,
      );
    }

    async function handleDirectHire(sp: SpecialistProfile) {
      try {
        const res = await specialistsApi.directHire(sp.id);
        await Promise.all([store.refreshSpecialists(), store.refreshStorage()]);
        const hired = res.specialist || sp;
        store.showToast(
          `✅ 已跳过面试，直接录用「${hired.personaName || hired.name}」正式上岗（引擎：${hired.engine}）`,
        );
      } catch (err) {
        store.showToast(`直接录用失败：${(err as Error).message}`);
      }
    }

    async function handleSave(payload: Partial<SpecialistProfile>) {
      saving.value = true;
      try {
        if (editingRole.value) {
          await specialistsApi.update(editingRole.value.id, payload);
          store.showToast(
            payload.hireStatus === 'hired' && editingRole.value.hireStatus !== 'hired'
              ? `✅ 已保存并跳过面试直接录用「${payload.personaName || payload.name}」`
              : `已更新专家档案「${payload.personaName || payload.name}」`,
          );
        } else {
          const created = await specialistsApi.create(payload);
          await Promise.all([store.refreshSpecialists(), store.refreshStorage()]);
          if (created.hireStatus === 'hired') {
            editorModalOpen.value = false;
            store.showToast(
              `✅ 已跳过面试，直接创建并录用「${created.personaName || created.name}」正式上岗`,
            );
            saving.value = false;
            return;
          }
          editingRole.value = created;
          store.showToast(`已创建「${created.personaName || created.name}」，可继续选择挂载引擎、面试或直接录用`);
          saving.value = false;
          return;
        }
        editorModalOpen.value = false;
        await Promise.all([store.refreshSpecialists(), store.refreshStorage()]);
      } catch (err) {
        store.showToast(`保存失败：${(err as Error).message}`);
      } finally {
        saving.value = false;
      }
    }

    async function handleClone(sp: SpecialistProfile) {
      const candidates = store.availableAiEngines.value;
      const alt = candidates.find((e) => e.engine !== sp.engine);
      const altEngine: EngineType = alt?.engine || 'primary';
      const defaultPersona = `${sp.personaName || sp.name} (${alt ? `${alt.displayName} 变体` : '变体'})`;
      try {
        const cloned = await specialistsApi.clone(sp.id, {
          engine: altEngine,
          personaName: defaultPersona,
        });
        await Promise.all([store.refreshSpecialists(), store.refreshStorage()]);
        store.showToast(`已克隆同岗位变体「${cloned.personaName}」（${store.formatEngineLabel(cloned.engine)}）`);
      } catch (err) {
        store.showToast(`克隆失败：${(err as Error).message}`);
      }
    }

    async function handleDelete(sp: SpecialistProfile) {
      const ok = await confirmAction({
        title: `确认删除专家角色「${sp.personaName || sp.name}」吗？`,
        content: sp.isMetaInterviewer
          ? '该角色为主考官，删除后面试出题与初评将由系统内置模板兜底，仍可随时新建角色；同时会清理编排图中引用该角色的孤立节点。'
          : '不会影响本地设备引擎配置；将自动清理编排图中引用该角色的孤立节点。',
        okText: '确认删除',
      });
      if (!ok) return;
      try {
        const res = await specialistsApi.remove(sp.id);
        if (selectedRoleId.value === sp.id) {
          selectedRoleId.value = null;
        }
        await Promise.all([store.refreshSpecialists(), store.refreshWorkflows(), store.refreshStorage()]);
        store.showToast(
          `已移除专家「${sp.personaName || sp.name}」${res.removedNodes ? `（同步清理 ${res.removedNodes} 个画布节点）` : ''}`,
        );
      } catch (err) {
        store.showToast(`删除失败：${(err as Error).message}`);
      }
    }

    return () => (
      <div class="role-library-page">
        <div class="page-header-bar">
          <div>
            <h2 class="page-h2">百官名册（角色署衙）</h2>
            <p class="page-sub">
              由主 Agent（{store.primaryEngine.value?.displayName || '未配置'}）驱动一句话快速建角；所有角色默认「跟随主 Agent」，也可独立挂载任意引擎，支持一键上岗与面试考核
            </p>
          </div>
          <div style="display:flex;gap:8px;align-items:center;">
            <button class="wh-pill-btn" onClick={() => (store.engineDrawerOpen.value = true)}>
              ⚙ 引擎配置
            </button>
            <button class="wh-pill-btn" onClick={openQuickCreate}>
              ✨ Agent 一句话生成
            </button>
            <button
              class="wh-pill-btn is-primary"
              onClick={() => (manualQuickModalOpen.value = true)}
            >
              + 手动快速新建
            </button>
          </div>
        </div>

        <div class="filter-bar">
          <input
            class="input"
            style="max-width:300px;"
            value={search.value}
            placeholder="搜索花名、岗位、侧重点标签或绑定 Skill…"
            onInput={(e) => (search.value = (e.target as HTMLInputElement).value)}
          />
          <select
            class="select"
            style="width:180px;"
            value={engineFilter.value}
            onChange={(e) => (engineFilter.value = (e.target as HTMLSelectElement).value as any)}
          >
            <option value="all">全部挂载引擎</option>
            <option value="primary">★ 跟随主 Agent</option>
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
            <option value="all">全部上岗状态</option>
            <option value="hired">已正式上岗</option>
            <option value="probation">试用期观察</option>
            <option value="candidate">待面试考核</option>
          </select>
          <span class="pill pill-soft tabular">共 {filteredSpecialists.value.length} 位专家</span>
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
  },
});
