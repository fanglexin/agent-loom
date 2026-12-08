import type { SpecialistArtifactRecord, SpecialistProfile } from '../../shared/types.js';
import { buildExecutionProtocolInstructions } from '../engines/protocolParser.js';
import { loadBoundSkillsPromptBlock } from './skillsCatalog.js';

export interface PromptBuildOptions {
  injectedLessonsMarkdown?: string;
  moduleReferenceArtifacts?: SpecialistArtifactRecord[];
  allowPeerReject?: boolean;
  upstreamNodes?: Array<{ nodeId: string; label: string; rejectHint?: string }>;
  includeExecutionProtocol?: boolean;
}

export function composeSpecialistPrompt(
  specialist: SpecialistProfile,
  taskPrompt: string,
  lessonsOrOpts: string | PromptBuildOptions = '',
): string {
  const opts: PromptBuildOptions =
    typeof lessonsOrOpts === 'string' ? { injectedLessonsMarkdown: lessonsOrOpts } : lessonsOrOpts;

  const displayName = specialist.personaName
    ? `${specialist.personaName} / ${specialist.name}`
    : specialist.name;

  const blocks: string[] = [
    `# 专家身份：${displayName}（${specialist.roleTitle} · v${specialist.version}）`,
    specialist.systemPrompt,
  ];

  if (specialist.specialtyTags && specialist.specialtyTags.length > 0) {
    blocks.push(`## 核心专长侧重点\n${specialist.specialtyTags.map((t) => `- ${t}`).join('\n')}`);
  }
  if (specialist.benchmarkPolicy) {
    blocks.push(`## 行业标杆策略（强制遵守）\n${specialist.benchmarkPolicy}`);
  }
  if (specialist.outputContract) {
    const oc = specialist.outputContract;
    blocks.push(
      [
        '## 目标结果契约（必须按此标准交付）',
        `- **面向用户的目标结果**：${oc.userGoal}`,
        `- **面向下一位专家的交接目标**：${oc.nextSpecialistGoal}`,
        `- **强制必含章节**：${oc.requiredSections.join(' / ')}`,
        `- **交付前自检红线**：${oc.qualityChecklist.join('；')}`,
      ].join('\n'),
    );
  }
  if (specialist.resourceHints && specialist.resourceHints.length > 0) {
    blocks.push(
      `## 允许向用户请求的外部资源范围（仅在确实缺失且无法自查时请求）\n${specialist.resourceHints
        .map((r) => `- \`${r.key}\` (${r.label})：${r.whenNeeded}`)
        .join('\n')}`,
    );
  }

  blocks.push(
    `## 放权范围（允许）\n${specialist.allowedCapabilities.map((c) => `- ${c}`).join('\n')}`,
  );
  blocks.push(
    `## 严格限权（禁止越权）\n${specialist.forbiddenCapabilities.map((c) => `- ${c}`).join('\n')}`,
  );

  const skillsBlock = loadBoundSkillsPromptBlock(specialist.boundSkills);
  if (skillsBlock) {
    blocks.push(skillsBlock);
  }

  if (opts.injectedLessonsMarkdown?.trim()) {
    blocks.push(`## 已确认生效的历史进化经验（含本模块共享记忆，必须规避）\n${opts.injectedLessonsMarkdown}`);
  }

  if (opts.moduleReferenceArtifacts && opts.moduleReferenceArtifacts.length > 0) {
    const refs = opts.moduleReferenceArtifacts
      .map((a) => {
        const editedBadge = a.humanEdited ? '【经老板人工调优定稿】' : '';
        return [
          `### 历史同模块交付参考：${a.title} ${editedBadge}（前任：${a.specialistId} · ${a.createdAt.slice(0, 10)}）`,
          `- 归档文件：\`${a.filePath}\``,
          a.handoffSummary ? `- 历史交接要点：\n${a.handoffSummary.slice(0, 700)}` : '',
          `- 产物摘要：\n${a.finalContent.slice(0, 900)}`,
        ]
          .filter(Boolean)
          .join('\n');
      })
      .join('\n\n');
    blocks.push(`## 本责任模块历史交付产物参考（透明开放，可直接学习继承）\n${refs}`);
  }

  if (opts.includeExecutionProtocol !== false) {
    blocks.push(
      buildExecutionProtocolInstructions({
        allowPeerReject: opts.allowPeerReject,
        upstreamNodes: opts.upstreamNodes,
      }),
    );
  }

  blocks.push(`## 本次任务\n${taskPrompt}`);
  return blocks.join('\n\n');
}
