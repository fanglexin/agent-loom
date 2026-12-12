import type { EngineType, GeneratedRoleDraft, ResourceHint } from '../../shared/types.js';
import type { EngineRegistry } from '../engines/registry.js';
import type { IGuildRepository } from '../storage/repository.js';
import { discoverInstalledSkills } from './skillsCatalog.js';

const SURNAME_POOL = ['裴', '崔', '卢', '李', '郑', '王', '沈', '温', '许', '谢', '秦', '房', '杜', '魏'];
const GIVEN_POOL = ['砚', '衡', '溯', '策', '言', '川', '岚', '清', '远', '墨', '安', '致', '明', '景'];
const COLOR_POOL = ['#0369a1', '#0f766e', '#7c3aed', '#b45309', '#be123c', '#1d4ed8', '#047857'];

function resolveTangOfficialTitle(idea: string): string {
  if (/检索|搜索|查询|调研|情报|竞品|翻查|溯源|commit|git/i.test(idea)) return '不良帅';
  if (/架构|方案|规划|产品|拆解|蓝图|顶层/i.test(idea)) return '中书舍人';
  if (/评审|审查|红队|挑刺|封驳|把关|code\s*review/i.test(idea)) return '门下给事中';
  if (/测试|验收|审计|安全|门禁|巡检|漏洞|qa|e2e/i.test(idea)) return '监察御史';
  if (/设计|交互|动效|视觉|ui|ux|figma|美学/i.test(idea)) return '将作少监';
  if (/总结|日报|周报|复盘|汇报|文档|写作|纪要|润色/i.test(idea)) return '起居舍人';
  if (/面试|考核|考官|招聘|选拔/i.test(idea)) return '吏部考功郎';
  if (/数据|知识|记忆|反思|沉淀|归档/i.test(idea)) return '史馆修撰';
  return '工部郎中';
}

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

export function buildFallbackRoleDraft(idea: string, installedSkillNames: string[]): GeneratedRoleDraft {
  const clean = idea.trim();
  const shortRole = clean
    .replace(/^(?:帮我|请)?(?:新建|创建|生成|做)?(?:一个|一位)?/u, '')
    .replace(/[，。,.；;].*$/u, '')
    .replace(/专家$/u, '')
    .trim()
    .slice(0, 14) || '事务实操';
  const idx = Math.abs(clean.split('').reduce((acc, c) => acc + c.charCodeAt(0), 0));
  const tangTitle = resolveTangOfficialTitle(clean);
  const persona = `${SURNAME_POOL[idx % SURNAME_POOL.length]}${GIVEN_POOL[(idx * 3) % GIVEN_POOL.length]} · ${tangTitle}`;
  const fullName = `${tangTitle} · ${shortRole}`;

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
      label: '项目路径或参考文档',
      type: 'file_or_url',
      whenNeeded: '缺少私有代码或外部文档时',
    },
    {
      key: 'business_constraint',
      label: '关键业务取舍',
      type: 'textarea',
      whenNeeded: '存在互斥业务决策且无法默认时',
    },
  ];

  return {
    personaName: persona,
    name: fullName,
    roleTitle: `${shortRole} (${tangTitle})`,
    tagline: `聚焦「${clean.slice(0, 28)}」，给出清晰结论与可落地交付`,
    specialtyTags: [tangTitle, shortRole.slice(0, 8), '直接交付'],
    color: COLOR_POOL[idx % COLOR_POOL.length],
    boundSkills: matchedSkills,
    allowedCapabilities: [
      `负责「${shortRole}」方案设计与落地交付`,
      '自主查证上下文并采用合理默认值直接推进',
      '仅缺外部硬资源时用 <resource_request> 提问',
    ],
    forbiddenCapabilities: [
      '禁止反问可自行查证的细节',
      '禁止输出无依据的空泛套话',
      '禁止越界修改职责外模块',
    ],
    benchmarkPolicy: '对标一线生产实践，给出量化指标与关键边界兜底。',
    outputContract: {
      audience: 'both',
      userGoal: `直接交付「${shortRole}」可执行方案与验收清单`,
      nextSpecialistGoal: '通过 <handoff> 输出结论、产物路径与下游待办',
      requiredSections: ['核心结论', '执行方案', '风险与验收', '下游交接'],
      qualityChecklist: [
        '结论明确、可直接落地',
        '不反问可自查细节',
        '附简明下游交接摘要',
      ],
    },
    resourceHints,
    systemPrompt: `你是「${shortRole}」（${tangTitle}）。\n1. 直接交付：自主查证上下文，给出可执行方案与明确结论，不写套话；\n2. 少打扰：仅缺外部硬资源（账号/URL/私有文档/业务二选一）时发 <resource_request>；\n3. 清晰交接：正文简明扼要，末尾附 <handoff> 列出结论、产物与待办。`,
    interviewCases: [
      {
        id: `gen-${Date.now().toString(36)}`,
        title: `${shortRole} 实战考察题`,
        difficulty: 'staff',
        prompt: `围绕「${clean.slice(0, 60)}」，给出：1) 核心方案与选型依据；2) 2-3 个关键边界坑及防线；3) 可量化验收清单。`,
        rubric: [
          '方案明确可执行，无空话',
          '识别关键边界并给出防线',
          '验收标准可量化',
        ],
      },
    ],
  };
}

/**
 * Use the Primary Agent (or an explicitly selected engine) to quickly generate an engine-agnostic,
 * contract-complete specialist draft from a single sentence.
 */
export async function generateRoleDraft(
  repo: IGuildRepository,
  engines: EngineRegistry,
  params: { idea: string; dryRun?: boolean; engine?: EngineType },
): Promise<{ ok: boolean; draft?: GeneratedRoleDraft; usedEngine?: EngineType; usedFallback?: boolean; error?: string }> {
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
    '你是 WorthyHall 集贤的角色架构师。根据用户一句话需求，生成「简洁明确、开箱即用、具唐代官职韵味」的角色档案。',
    `用户需求：${idea}`,
    `本机已安装 Skills（仅从以下精确名称中选 0-4 个真正相关的，勿编造）：\n${skillSummary || '（无）'}`,
    '硬性要求（务必精炼，严禁长篇大论与官样套话）：',
    '1. 命名：按唐代三省六部体系赋官职（方案=中书舍人，评审=门下给事中，开发/运维=工部郎中，调研=不良帅，设计=将作少监，测试/安全=监察御史，文档=起居舍人，考核=吏部考功郎），禁止出现「专家/大师/顾问」；',
    '2. 篇幅红线：tagline ≤ 30 字；specialtyTags 2-3 个（每个 ≤ 8 字）；allowedCapabilities 2-4 条（每条 ≤ 22 字）；forbiddenCapabilities 2-3 条（每条 ≤ 22 字）；benchmarkPolicy ≤ 35 字；userGoal / nextSpecialistGoal 各 ≤ 30 字；',
    '3. systemPrompt 必须精炼（80-160 字以内）：用 3-4 条编号短指令直指核心职责、少打扰原则与输出标准，不要铺垫、不要重复；',
    '4. interviewCasePrompt ≤ 120 字，直给真实场景与 2-3 个具体考察点；不绑定底层引擎。',
    '严格只输出单个 JSON 对象（不要任何前后说明）：',
    JSON.stringify({
      personaName: '姓氏单字名 · 唐代官职（如：裴川 · 工部郎中）',
      name: '唐代官职 · 简短职能（如：工部郎中 · 前端性能优化）',
      roleTitle: 'English Role Title',
      tagline: '≤30字的一句话职责定位',
      specialtyTags: ['标签1', '标签2', '标签3'],
      boundSkills: ['精确匹配的本地skill名'],
      allowedCapabilities: ['≤22字动词开头职责1', '≤22字动词开头职责2'],
      forbiddenCapabilities: ['≤22字明确红线1', '≤22字明确红线2'],
      benchmarkPolicy: '≤35字标杆标准',
      outputContract: {
        audience: 'both',
        userGoal: '≤30字交付目标',
        nextSpecialistGoal: '≤30字下游交接目标',
        requiredSections: ['核心结论', '执行方案', '风险与验收', '下游交接'],
        qualityChecklist: ['≤18字红线1', '≤18字红线2'],
      },
      resourceHints: [
        { key: 'resource_key', label: '资源名', type: 'url', whenNeeded: '≤18字触发条件' },
      ],
      systemPrompt: '80-160字精炼编号指令，直指目标、约束与输出格式',
      interviewCaseTitle: '≤20字面试题标题',
      interviewCasePrompt: '≤120字实战场景与考察点',
      interviewRubric: ['≤18字评分点1', '≤18字评分点2', '≤18字评分点3'],
    }),
  ].join('\n\n');

  try {
    const resolved = await engines.resolveExecutionEngine(params.engine || 'primary', repo);
    const res = await engines.execute(
      {
        engine: resolved.engine,
        model: resolved.config.defaultModel || 'default',
        effort: 'medium',
        sandbox: 'read-only',
        prompt,
        cwd: repo.paths.projectRoot,
      },
      {},
      resolved.config,
    );
    const parsed = extractJsonObject(res.stdout);
    if (!parsed || !parsed.name) {
      return { ok: true, draft: fallback, usedEngine: resolved.engine, usedFallback: true };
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
    return { ok: true, draft, usedEngine: resolved.engine, usedFallback: false };
  } catch (err) {
    if ((err as { code?: string })?.code === 'ENGINE_UNAVAILABLE') {
      return { ok: false, error: (err as Error).message };
    }
    return { ok: true, draft: fallback, usedFallback: true };
  }
}

export const generateRoleDraftWithAgy = generateRoleDraft;
