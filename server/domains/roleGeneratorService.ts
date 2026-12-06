import type { GeneratedRoleDraft, ResourceHint } from '../../shared/types.js';
import type { EngineRegistry } from '../engines/registry.js';
import type { IGuildRepository } from '../storage/repository.js';
import { discoverInstalledSkills } from './skillsCatalog.js';

const SURNAME_POOL = ['陈', '许', '宋', '唐', '韩', '温', '谢', '秦', '方', '贺'];
const GIVEN_POOL = ['明', '衡', '宁', '远', '泽', '岚', '川', '致', '安', '墨'];
const COLOR_POOL = ['#0369a1', '#0f766e', '#7c3aed', '#b45309', '#be123c', '#1d4ed8', '#047857'];

function extractJsonObject(raw: string): Record<string, any> | null {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : raw.trim();
  const s = candidate.indexOf('{');
  const e = candidate.lastIndexOf('}');
  if (s === -1 || e === -1 || e <= s) return null;
  try {
    return JSON.parse(candidate.slice(s, e + 1)) as Record<string, any>;
  } catch {
    return null;
  }
}

function buildFallbackRoleDraft(idea: string, installedSkillNames: string[]): GeneratedRoleDraft {
  const clean = idea.trim();
  const shortRole = clean
    .replace(/^(?:帮我|请)?(?:新建|创建|生成|做)?(?:一个|一位)?/u, '')
    .replace(/[，。,.；;].*$/u, '')
    .trim()
    .slice(0, 18) || '专业领域专家';
  const idx = Math.abs(clean.split('').reduce((acc, c) => acc + c.charCodeAt(0), 0));
  const persona = `${SURNAME_POOL[idx % SURNAME_POOL.length]}${GIVEN_POOL[(idx * 3) % GIVEN_POOL.length]} · ${shortRole.slice(0, 6)}`;

  // Match relevant local skills by keyword
  const lower = clean.toLowerCase();
  const matchedSkills = installedSkillNames
    .filter((name) => {
      if (/动画|动效|ui|交互|前端|性能|布局|layout/i.test(clean)) {
        return /emil-design-eng|animate|animation-performance|fix-layout-shift|break-ui/i.test(name);
      }
      if (/测试|验收|e2e/i.test(clean)) return /acohub-auto-e2e|fuzzy-to-product/i.test(name);
      if (/figma|设计/i.test(clean)) return /figma|emil-design-eng/i.test(name);
      return lower.includes(name.toLowerCase());
    })
    .slice(0, 4);

  const resourceHints: ResourceHint[] = [
    {
      key: 'target_context',
      label: '目标项目路径或背景文档',
      type: 'file_or_url',
      whenNeeded: '当需要核对私有代码/外部文档且当前上下文未提供时',
    },
    {
      key: 'business_constraint',
      label: '核心业务红线或二选一决策',
      type: 'textarea',
      whenNeeded: '当存在互斥业务取舍、无法通过行业常规最佳实践默认决策时',
    },
  ];

  return {
    personaName: persona,
    name: shortRole,
    roleTitle: `${shortRole} Specialist`,
    tagline: `围绕「${clean.slice(0, 64)}」提供大厂高标准分析、落地交付与下游交接`,
    specialtyTags: [shortRole.slice(0, 10), '自主优先交付', '标准结构化输出'],
    color: COLOR_POOL[idx % COLOR_POOL.length],
    boundSkills: matchedSkills,
    allowedCapabilities: [
      `独立完成「${shortRole}」相关的方案设计、深度剖析与可执行交付物产出`,
      '自主查阅工作区上下文并采用一线大厂合理默认值直接落地，减少打扰用户',
      '仅在缺少外部硬资源时通过 <resource_request> 标准表单向用户精准提问',
    ],
    forbiddenCapabilities: [
      '禁止对可自行推导或查证的细节反复追问用户',
      '禁止输出缺少落地细节与验收标准的空泛套话',
      '禁止越界修改职责范围外的无关核心模块',
    ],
    benchmarkPolicy:
      '优先对标一线大厂百万级用户真实生产实践，给出量化指标、极端边界兜底与可直接落地的交付清单。',
    outputContract: {
      audience: 'both',
      userGoal: `针对用户诉求直接交付「${shortRole}」标准可执行成果（含核心结论、落地细节、量化验收清单与风险边界）`,
      nextSpecialistGoal: '通过 <handoff> 输出已冻结决策、产物路径与下一位专家必须继承的前提与待办清单',
      requiredSections: ['核心结论摘要', '可执行交付方案', '量化验收与风险边界', '下游专家交接包'],
      qualityChecklist: [
        '能自己做的全部直接做完，不反问琐碎问题',
        '所有关键决策写清依据与取舍代价',
        '附带可直接复用的交接摘要',
      ],
    },
    resourceHints,
    systemPrompt: `你是资深大厂「${shortRole}」。你的核心使命是把用户的需求直接转化为可直接落地的标准高质量产物：\n1. 自主优先：凡是能通过分析、查目标仓库或采用成熟大厂默认值完成的，必须直接做完交付，严禁频繁反问；\n2. 标准提问：只有缺少你无法自行获取的外部关键资源（账号、测试环境 URL、私有文档/设计稿、核心业务取舍）时，才输出 <resource_request> 标准表单；\n3. 双受众交付：正文面向用户给高信噪比结论与落地物，末尾必须附带 <handoff> 面向下一位专家清晰交接。`,
    interviewCases: [
      {
        id: `gen-${Date.now().toString(36)}`,
        title: `${shortRole} 首轮大厂实战陷阱面试题`,
        difficulty: 'staff',
        prompt: `围绕「${clean}」，请模拟真实百万级用户生产场景给出：1) 2-3 个大厂标杆做法与权衡对比；2) 完整落地方案与 3 个隐蔽生产边界坑及防线；3) 面向用户与下游专家的标准交付清单。`,
        rubric: [
          '对标一线大厂实践，拒绝空洞口号',
          '自主给出可执行细节与极端边界防线',
          '输出结构严格符合双受众目标结果契约',
        ],
      },
    ],
  };
}

/**
 * Use local Antigravity (AGY) to quickly generate an engine-agnostic, contract-complete specialist draft
 * from a single sentence. The generated role stays `engineConfigured: false` & `hireStatus: 'candidate'`
 * until the user binds an engine and interviews it.
 */
export async function generateRoleDraftWithAgy(
  repo: IGuildRepository,
  engines: EngineRegistry,
  params: { idea: string; dryRun?: boolean },
): Promise<{ ok: boolean; draft?: GeneratedRoleDraft; usedFallback?: boolean; error?: string }> {
  const idea = (params.idea || '').trim();
  if (idea.length < 3) {
    return { ok: false, error: '请至少用 3 个字描述你想创建的专家角色' };
  }

  const skills = discoverInstalledSkills();
  const skillNames = skills.map((s) => s.name);
  const fallback = buildFallbackRoleDraft(idea, skillNames);

  if (params.dryRun) {
    return { ok: true, draft: fallback, usedFallback: true };
  }

  const skillSummary = skills
    .slice(0, 35)
    .map((s) => `- ${s.name}: ${s.description.slice(0, 90)}`)
    .join('\n');

  const prompt = [
    '你是 Agent Guild 角色架构师。请根据用户的一句话描述，为其简化优化并生成一个「引擎无关、开箱即规范」的标准专家角色档案。',
    `用户一句话需求：${idea}`,
    `本机已安装的 Skills 目录（只能从以下精确名称中挑选 0-4 个真正相关的，不要编造）：\n${skillSummary || '（无）'}`,
    '核心要求：',
    '1. 角色必须遵守「能自己做绝不烦用户」铁律，仅缺少外部硬资源（设计稿、环境 URL、账号、核心业务二选一）时才通过 <resource_request> 向用户提问；',
    '2. 必须定义清晰的双受众 outputContract（userGoal 给用户看 + nextSpecialistGoal 给下一位专家接力 + requiredSections + qualityChecklist）；',
    '3. 不绑定任何底层引擎（引擎留给用户建完角色后再选并面试）。',
    '严格输出单个 JSON 对象（不要任何多余说明文字）：',
    JSON.stringify({
      personaName: '中文拟人化花名·简称（如：许川 · 性能专家）',
      name: '岗位中文名',
      roleTitle: 'English Role Title',
      tagline: '一句话定位',
      specialtyTags: ['专长1', '专长2', '专长3'],
      boundSkills: ['精确匹配的本地skill名'],
      allowedCapabilities: ['允许能力1', '允许能力2'],
      forbiddenCapabilities: ['禁区1', '禁区2'],
      benchmarkPolicy: '行业大厂标杆策略',
      outputContract: {
        audience: 'both',
        userGoal: '给用户交付的目标结果',
        nextSpecialistGoal: '给下一位专家交接的标准上下文',
        requiredSections: ['章节1', '章节2', '章节3', '下游专家交接包'],
        qualityChecklist: ['红线1', '红线2'],
      },
      resourceHints: [
        { key: 'resource_key', label: '资源名称', type: 'url', whenNeeded: '何时才允许提问' },
      ],
      systemPrompt: '精炼、强约束的专家 System Prompt',
      interviewCaseTitle: '首轮大厂陷阱面试题标题',
      interviewCasePrompt: '完整大厂实战陷阱面试题',
      interviewRubric: ['评分红线1', '评分红线2', '评分红线3'],
    }),
  ].join('\n\n');

  try {
    const res = await engines.execute(
      {
        engine: 'antigravity',
        model: 'default',
        effort: 'medium',
        sandbox: 'read-only',
        prompt,
        cwd: repo.paths.projectRoot,
        timeoutMs: 90_000,
      },
      {},
      repo.getDeviceEngine('antigravity'),
    );
    const parsed = extractJsonObject(res.stdout);
    if (!parsed || !parsed.name) {
      return { ok: true, draft: fallback, usedFallback: true };
    }

    const validSkillSet = new Set(skillNames);
    const boundSkills = Array.isArray(parsed.boundSkills)
      ? parsed.boundSkills.map(String).filter((n: string) => validSkillSet.has(n)).slice(0, 5)
      : fallback.boundSkills;

    const oc = parsed.outputContract || {};
    const draft: GeneratedRoleDraft = {
      personaName: String(parsed.personaName || fallback.personaName).trim(),
      name: String(parsed.name || fallback.name).trim(),
      roleTitle: String(parsed.roleTitle || fallback.roleTitle).trim(),
      tagline: String(parsed.tagline || fallback.tagline).trim(),
      specialtyTags: Array.isArray(parsed.specialtyTags)
        ? parsed.specialtyTags.map(String).filter(Boolean).slice(0, 5)
        : fallback.specialtyTags,
      color: fallback.color,
      boundSkills,
      allowedCapabilities: Array.isArray(parsed.allowedCapabilities)
        ? parsed.allowedCapabilities.map(String).filter(Boolean)
        : fallback.allowedCapabilities,
      forbiddenCapabilities: Array.isArray(parsed.forbiddenCapabilities)
        ? parsed.forbiddenCapabilities.map(String).filter(Boolean)
        : fallback.forbiddenCapabilities,
      benchmarkPolicy: String(parsed.benchmarkPolicy || fallback.benchmarkPolicy).trim(),
      outputContract: {
        audience: oc.audience === 'user' || oc.audience === 'next_specialist' ? oc.audience : 'both',
        userGoal: String(oc.userGoal || fallback.outputContract.userGoal),
        nextSpecialistGoal: String(oc.nextSpecialistGoal || fallback.outputContract.nextSpecialistGoal),
        requiredSections: Array.isArray(oc.requiredSections) && oc.requiredSections.length > 0
          ? oc.requiredSections.map(String)
          : fallback.outputContract.requiredSections,
        qualityChecklist: Array.isArray(oc.qualityChecklist) && oc.qualityChecklist.length > 0
          ? oc.qualityChecklist.map(String)
          : fallback.outputContract.qualityChecklist,
      },
      resourceHints: Array.isArray(parsed.resourceHints)
        ? parsed.resourceHints
            .filter((r: any) => r && r.key && r.label)
            .map((r: any) => ({
              key: String(r.key),
              label: String(r.label),
              type: r.type || 'text',
              whenNeeded: String(r.whenNeeded || '缺少该外部资源时'),
            }))
        : fallback.resourceHints,
      systemPrompt: String(parsed.systemPrompt || fallback.systemPrompt).trim(),
      interviewCases: [
        {
          id: `gen-${Date.now().toString(36)}`,
          title: String(parsed.interviewCaseTitle || fallback.interviewCases[0].title),
          difficulty: 'staff',
          prompt: String(parsed.interviewCasePrompt || fallback.interviewCases[0].prompt),
          rubric: Array.isArray(parsed.interviewRubric)
            ? parsed.interviewRubric.map(String).filter(Boolean)
            : fallback.interviewCases[0].rubric,
        },
      ],
    };
    return { ok: true, draft, usedFallback: false };
  } catch {
    return { ok: true, draft: fallback, usedFallback: true };
  }
}
