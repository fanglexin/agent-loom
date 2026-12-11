import type {
  EngineType,
  HireStatus,
  OutputContract,
  PromptMode,
  ResourceHint,
  SandboxMode,
  SpecialistProfile,
} from '../../shared/types.js';
import type { ArchiveVault } from '../storage/archiveVault.js';
import { AppError, type IGuildRepository } from '../storage/repository.js';
import { buildDefaultOutputContract } from '../storage/sqliteRepository.js';
import { retrieveTopLessons } from './learningService.js';

const PALETTE_COLORS = ['#0369a1', '#0f766e', '#7c3aed', '#b45309', '#be123c', '#1d4ed8', '#047857'];

export interface RecruitSpecialistInput {
  personaName?: string;
  name: string;
  roleTitle?: string;
  tagline?: string;
  specialtyTags?: string[];
  color?: string;
  engine?: EngineType;
  /** Optional engine; defaults to 'primary' (follow Primary Agent) */
  engineConfigured?: boolean;
  model?: string;
  effort?: 'low' | 'medium' | 'high';
  sandbox?: SandboxMode;
  promptMode?: PromptMode;
  defaultWorkingDir?: string;
  boundSkills?: string[];
  benchmarkPolicy?: string;
  outputContract?: OutputContract;
  resourceHints?: ResourceHint[];
  allowedCapabilities?: string[];
  forbiddenCapabilities?: string[];
  systemPrompt?: string;
  interviewPrompt?: string;
  interviewCases?: SpecialistProfile['interviewCases'];
  /** Allow skipping interview and directly hiring on creation */
  hireStatus?: HireStatus;
}

export function recruitNewSpecialist(
  repo: IGuildRepository,
  input: RecruitSpecialistInput,
  vault?: ArchiveVault,
): { ok: boolean; specialist?: SpecialistProfile; error?: string } {
  const cleanName = (input.name || '').trim();
  if (cleanName.length < 2) return { ok: false, error: '专家角色名称至少 2 个字符' };

  const slug =
    cleanName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || `expert-${Date.now().toString(36).slice(-5)}`;
  const id = repo.getSpecialist(slug) ? `${slug}-${Date.now().toString(36).slice(-4)}` : slug;

  const directHired = input.hireStatus === 'hired';
  const engine: EngineType = input.engine || 'primary';
  const engineConfigured = input.engineConfigured !== false;
  const sandbox: SandboxMode =
    engine === 'codex' || engine === 'ocr' ? 'read-only' : input.sandbox || 'workspace-write';
  const benchmark =
    input.benchmarkPolicy?.trim() ||
    '优先对标一线大厂百万级用户验证的头部行业标杆方案，给出可量化指标与极端边界防线，拒绝纸上谈兵。';
  const color = input.color || PALETTE_COLORS[repo.listSpecialists().length % PALETTE_COLORS.length];
  const roleTitle = input.roleTitle?.trim() || `${cleanName} Specialist`;

  const profile: SpecialistProfile = {
    id,
    personaName: input.personaName?.trim() || cleanName,
    name: cleanName,
    roleTitle,
    tagline: input.tagline?.trim() || `面向「${cleanName}」领域的行业专家候选人`,
    specialtyTags: (input.specialtyTags || []).map((t) => t.trim()).filter(Boolean),
    color,
    engine,
    engineConfigured,
    boundSkills: input.boundSkills || [],
    model: input.model?.trim() || 'default',
    effort: input.effort || 'high',
    sandbox,
    promptMode: input.promptMode === 'structured' ? 'structured' : 'native',
    defaultWorkingDir: input.defaultWorkingDir?.trim() || undefined,
    version: 1,
    hireStatus: input.hireStatus || 'candidate',
    lockedEngine: directHired && engine !== 'primary',
    benchmarkPolicy: benchmark,
    outputContract: input.outputContract || buildDefaultOutputContract({ id, name: cleanName, roleTitle }),
    resourceHints: input.resourceHints || [],
    allowedCapabilities:
      input.allowedCapabilities && input.allowedCapabilities.length > 0
        ? input.allowedCapabilities
        : [
            `负责「${cleanName}」领域的专业架构设计、标准制定与高质量落地`,
            '自主完成力所能及的调研与交付，仅缺关键外部资源时发起标准表单提问',
          ],
    forbiddenCapabilities:
      input.forbiddenCapabilities && input.forbiddenCapabilities.length > 0
        ? input.forbiddenCapabilities
        : ['禁止越界改动非所属领域的核心模块', '禁止输出无验证依据的空洞套话'],
    inputArtifacts: ['00-requirement.md'],
    outputArtifacts: [`${id}-output.md`],
    systemPrompt:
      input.systemPrompt?.trim() ||
      `你是顶级大厂出身的「${cleanName}」（${roleTitle}）。必须以百万级用户真实生产标准要求自己：自主优先完成所有可自行推导与实现的工作，仅缺关键外部硬资源时才用标准资源请求接口向用户提问，最终必须按目标结果契约交付面向用户与下游专家的标准高质量产物。`,
    interviewCases:
      input.interviewCases && input.interviewCases.length > 0
        ? input.interviewCases
        : [
            {
              id: `${id}-1`,
              title: `${cleanName} 首轮大厂实战陷阱面试题`,
              difficulty: 'staff',
              prompt:
                input.interviewPrompt?.trim() ||
                `面试题：作为「${cleanName}」，请针对真实生产场景给出：1) 2-3 个大厂高用户量标杆方案的深度对比；2) 核心设计契约与 3 个最隐蔽的生产故障边界；3) 可直接落地的量化验收指标与交接给下游专家的标准清单。`,
              rubric: [
                '对标大厂大用户量标杆，论证扎实',
                '精准识别隐蔽生产坑并给出可执行对策',
                '交付物可量化、可验证、无空话',
              ],
            },
          ],
    interviewHistory: [],
    upgradeLog: [],
  };

  try {
    const created = repo.createSpecialist(profile);
    vault?.exportSpecialistManual(created, []);
    return { ok: true, specialist: created };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

export function cloneSpecialistVariant(
  repo: IGuildRepository,
  sourceId: string,
  overrides: {
    personaName?: string;
    name?: string;
    engine?: EngineType;
    specialtyTags?: string[];
    tagline?: string;
  } = {},
  vault?: ArchiveVault,
): { ok: boolean; specialist?: SpecialistProfile; error?: string } {
  const source = repo.getSpecialist(sourceId);
  if (!source) return { ok: false, error: `未找到源专家角色 ${sourceId}` };

  const enabledAiEngines = repo
    .listDeviceEngines()
    .filter((d) => d.enabled !== false && d.engine !== 'deterministic');
  const altFromEnabled = enabledAiEngines.find((d) => d.engine !== source.engine)?.engine;
  const targetEngine: EngineType = overrides.engine || altFromEnabled || 'primary';
  const suffix =
    targetEngine === 'primary'
      ? 'alt'
      : targetEngine === 'codex'
        ? 'codex'
        : targetEngine === 'antigravity'
          ? 'agy'
          : targetEngine;
  let newId = `${source.id}-${suffix}`;
  if (repo.getSpecialist(newId)) {
    newId = `${source.id}-${suffix}-${Date.now().toString(36).slice(-3)}`;
  }

  const basePersona = source.personaName || source.name;
  const cloned: SpecialistProfile = {
    ...source,
    id: newId,
    personaName: overrides.personaName?.trim() || `${basePersona}（${targetEngine.toUpperCase()} 变体）`,
    name: overrides.name?.trim() || `${source.name} (${targetEngine.toUpperCase()})`,
    tagline: overrides.tagline?.trim() || source.tagline,
    specialtyTags:
      overrides.specialtyTags && overrides.specialtyTags.length > 0
        ? overrides.specialtyTags
        : [...(source.specialtyTags || []), `${targetEngine} 侧重变体`],
    engine: targetEngine,
    engineConfigured: true,
    sandbox: targetEngine === 'codex' || targetEngine === 'ocr' ? 'read-only' : source.sandbox,
    version: 1,
    hireStatus: 'candidate',
    lockedEngine: false,
    isMetaInterviewer: false,
    interviewHistory: [],
    upgradeLog: [],
  };

  const created = repo.createSpecialist(cloned);
  vault?.exportSpecialistManual(created, []);
  return { ok: true, specialist: created };
}

export function updateSpecialistProfile(
  repo: IGuildRepository,
  id: string,
  patch: Partial<SpecialistProfile>,
  vault?: ArchiveVault,
): SpecialistProfile {
  const existing = repo.getSpecialist(id);
  if (!existing) throw new AppError('NOT_FOUND', `未找到专家角色 ${id}`, 404);

  const safePatch: Partial<SpecialistProfile> = { ...patch };
  if (existing.isMetaInterviewer) {
    safePatch.isMetaInterviewer = true;
  }
  if (safePatch.engine) {
    safePatch.engineConfigured = true;
  }
  if (safePatch.engine === 'codex' || safePatch.engine === 'ocr') {
    safePatch.sandbox = 'read-only';
  }

  const updated = repo.updateSpecialist(id, safePatch);
  if (!updated) throw new AppError('NOT_FOUND', `更新失败：未找到专家 ${id}`, 404);

  const activeLessons = retrieveTopLessons(repo, id, 50);
  vault?.exportSpecialistManual(updated, activeLessons);
  return updated;
}

export function directHireSpecialist(
  repo: IGuildRepository,
  specialistId: string,
  opts: { engine?: EngineType; model?: string; note?: string } = {},
  vault?: ArchiveVault,
): { ok: boolean; specialist?: SpecialistProfile; error?: string } {
  const existing = repo.getSpecialist(specialistId);
  if (!existing) return { ok: false, error: `未找到专家角色 ${specialistId}` };

  const nextEngine: EngineType = opts.engine || existing.engine || 'primary';
  const nextSandbox: SandboxMode =
    nextEngine === 'codex' || nextEngine === 'ocr' ? 'read-only' : existing.sandbox || 'workspace-write';
  const nextModel = opts.model?.trim() || existing.model || 'default';

  const updated = repo.updateSpecialist(specialistId, {
    hireStatus: 'hired',
    lockedEngine: nextEngine !== 'primary',
    engine: nextEngine,
    engineConfigured: true,
    model: nextModel,
    sandbox: nextSandbox,
  });
  if (!updated) return { ok: false, error: `直接录用失败：未找到专家 ${specialistId}` };

  const activeLessons = retrieveTopLessons(repo, specialistId, 50);
  vault?.exportSpecialistManual(updated, activeLessons);
  return { ok: true, specialist: updated };
}

export function removeSpecialistRole(
  repo: IGuildRepository,
  specialistId: string,
): { ok: boolean; removedId?: string; removedNodes: number; error?: string } {
  const sp = repo.getSpecialist(specialistId);
  if (!sp) return { ok: false, removedNodes: 0, error: `未找到专家角色 ${specialistId}` };
  if (sp.isMetaInterviewer) {
    return { ok: false, removedNodes: 0, error: '主考官角色受保护，不可直接删除' };
  }

  const deleted = repo.deleteSpecialist(specialistId);
  if (!deleted) return { ok: false, removedNodes: 0, error: '删除角色失败' };

  // Dismiss stale pending corrections belonging to the removed specialist
  for (const cor of repo.listCorrections('pending')) {
    if (cor.specialistId === specialistId) {
      repo.updateCorrection(cor.id, { status: 'dismissed' });
    }
  }

  let removedNodes = 0;
  for (const wf of repo.listWorkflows()) {
    const deadNodeIds = new Set(wf.nodes.filter((n) => n.specialistId === specialistId).map((n) => n.id));
    if (deadNodeIds.size === 0) continue;
    removedNodes += deadNodeIds.size;
    repo.upsertWorkflow({
      ...wf,
      nodes: wf.nodes.filter((n) => !deadNodeIds.has(n.id)),
      edges: wf.edges.filter((e) => !deadNodeIds.has(e.source) && !deadNodeIds.has(e.target)),
    });
  }

  return { ok: true, removedId: specialistId, removedNodes };
}
