import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  ArchiveManifest,
  ConsultSession,
  InterviewAttempt,
  LessonRecord,
  SpecialistArtifactRecord,
  SpecialistProfile,
  WorkflowRunRecord,
} from '../../shared/types.js';

function safeSlug(raw: string, fallback = 'default'): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return cleaned || fallback;
}

export function sha256Text(text: string): string {
  return crypto.createHash('sha256').update(text, 'utf-8').digest('hex');
}

function sha256File(filePath: string): string {
  const buf = fs.readFileSync(filePath);
  return crypto.createHash('sha256').update(buf).digest('hex');
}

/**
 * Permanent human-readable Markdown + Artifact Archive Vault (`data/archives/`).
 * Never auto-deletes user business archives.
 */
export class ArchiveVault {
  constructor(private readonly archivesDir: string) {
    this.ensureBaseDirs();
  }

  private ensureBaseDirs(): void {
    for (const sub of [
      'knowledge/specialists',
      'knowledge/benchmarks',
      'interviews',
      'consultations',
      'deliverables',
      'projects',
    ]) {
      fs.mkdirSync(path.join(this.archivesDir, sub), { recursive: true });
    }
  }

  getRunDir(targetRepo: string, runId: string): string {
    const projectSlug = safeSlug(path.basename(targetRepo || 'workspace'), 'workspace');
    const dir = path.join(this.archivesDir, 'projects', projectSlug, runId);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  exportSpecialistManual(specialist: SpecialistProfile, activeLessons: LessonRecord[] = []): string {
    const filePath = path.join(this.archivesDir, 'knowledge', 'specialists', `${safeSlug(specialist.id)}.md`);
    const displayName = specialist.personaName ? `${specialist.personaName}（${specialist.name}）` : specialist.name;
    const lines = [
      `# ${displayName} · v${specialist.version}`,
      '',
      `- **角色 ID**: \`${specialist.id}\``,
      `- **职位头衔**: ${specialist.roleTitle}`,
      `- **上岗状态**: ${specialist.hireStatus}`,
      `- **挂载引擎**: ${specialist.engineConfigured === false ? '待配置引擎' : `\`${specialist.engine}\` / \`${specialist.model}\` (effort=\`${specialist.effort}\`, sandbox=\`${specialist.sandbox}\`)`}`,
      `- **侧重点标签**: ${(specialist.specialtyTags || []).join('、') || '通用'}`,
      `- **绑定 Skills**: ${(specialist.boundSkills || []).join('、') || '无'}`,
      '',
      '## 一句话定位',
      specialist.tagline,
    ];

    if (specialist.outputContract) {
      lines.push(
        '',
        '## 目标结果契约（双受众）',
        `- **面向用户的目标结果**：${specialist.outputContract.userGoal}`,
        `- **面向下一位专家的交接包**：${specialist.outputContract.nextSpecialistGoal}`,
        `- **必含章节**：${specialist.outputContract.requiredSections.join(' / ')}`,
      );
    }

    lines.push(
      '',
      '## 允许能力（放权范围）',
      ...specialist.allowedCapabilities.map((c) => `- ${c}`),
      '',
      '## 严禁越权（红线边界）',
      ...specialist.forbiddenCapabilities.map((c) => `- ${c}`),
      '',
      '## System Prompt',
      '```markdown',
      specialist.systemPrompt,
      '```',
    );

    if (activeLessons.length > 0) {
      lines.push('', '## 已激活经验记忆（L1/L3）');
      for (const l of activeLessons) {
        lines.push(`- **${l.id} [${l.tier}] ${l.title}**：${l.rule}（边界：${l.boundary}）`);
      }
    }

    fs.writeFileSync(filePath, `${lines.join('\n')}\n`, 'utf-8');
    return filePath;
  }

  exportInterviewTranscript(specialist: SpecialistProfile, attempt: InterviewAttempt): string {
    const dir = path.join(this.archivesDir, 'interviews', safeSlug(specialist.id));
    fs.mkdirSync(dir, { recursive: true });
    const filePath = path.join(dir, `${safeSlug(attempt.id)}.md`);
    const displayName = specialist.personaName ? `${specialist.personaName}（${specialist.name}）` : specialist.name;

    const sections = [
      `# 面试归档：${displayName} · v${attempt.candidateVersion}`,
      '',
      `- **记录 ID**: \`${attempt.id}\``,
      `- **时间**: ${attempt.createdAt}`,
      `- **引擎 / 模型**: \`${attempt.engine}\` / \`${attempt.model}\``,
      `- **耗时 / 退出码**: ${attempt.durationMs}ms / exit=${attempt.exitCode}`,
      `- **评分 / 裁决**: ${attempt.score ?? '未评分'} / ${attempt.verdict}`,
      `- **已注入经验**: ${(attempt.injectedLessonIds || []).join(', ') || '无'}`,
      '',
      `## 面试题：${attempt.caseTitle}`,
      attempt.prompt,
      '',
      '## 思考推理过程（Thinking）',
      attempt.thinking || '（无独立思考记录）',
      '',
      '## 正式回答（Answer）',
      attempt.response || '（无输出）',
    ];

    if (attempt.interviewerEval) {
      sections.push(
        '',
        '## 首席面试官初评建议',
        `- **建议分**: ${attempt.interviewerEval.suggestedScore}/100`,
        `- **建议结论**: ${attempt.interviewerEval.recommendation}`,
        `- **总结**: ${attempt.interviewerEval.summary}`,
      );
    }
    if (attempt.reviewerNotes) {
      sections.push('', '## 老板评审备注', attempt.reviewerNotes);
    }

    fs.writeFileSync(filePath, `${sections.join('\n')}\n`, 'utf-8');
    return filePath;
  }

  exportDeliverableArtifact(
    specialist: SpecialistProfile | undefined,
    artifact: Omit<SpecialistArtifactRecord, 'filePath' | 'sha256'>,
  ): { filePath: string; sha256: string } {
    const dir = path.join(this.archivesDir, 'deliverables', safeSlug(artifact.specialistId));
    fs.mkdirSync(dir, { recursive: true });
    const datePrefix = (artifact.createdAt || new Date().toISOString()).slice(0, 10);
    const filePath = path.join(dir, `${datePrefix}-${safeSlug(artifact.id)}.md`);
    const displayName = specialist?.personaName || specialist?.name || artifact.specialistId;

    const body = [
      '---',
      `id: ${artifact.id}`,
      `specialistId: ${artifact.specialistId}`,
      `specialistVersion: ${artifact.specialistVersion}`,
      `engine: ${artifact.engine}`,
      `moduleKey: ${artifact.moduleKey || ''}`,
      `source: ${artifact.source}`,
      `sourceRefId: ${artifact.sourceRefId}`,
      `humanEdited: ${artifact.humanEdited}`,
      `createdAt: ${artifact.createdAt}`,
      '---',
      '',
      `# ${artifact.title}`,
      '',
      `- **产出专家**：${displayName} (v${artifact.specialistVersion} · ${artifact.engine})`,
      artifact.moduleKey ? `- **归属模块**：\`${artifact.moduleKey}\`` : '',
      artifact.projectRepo ? `- **目标仓库**：\`${artifact.projectRepo}\`` : '',
      artifact.humanEdited ? `- **人工调优定稿**：是（${artifact.humanEditNote || '已人工微调定稿'}）` : '',
      '',
      '## 原始需求背景',
      artifact.requirementExcerpt || '（无）',
      '',
      '## 最终交付产物（面向用户）',
      artifact.finalContent,
      '',
      '## 下游专家交接包（Handoff）',
      artifact.handoffSummary || '（无独立交接摘要）',
    ]
      .filter((line) => line !== undefined)
      .join('\n');

    fs.writeFileSync(filePath, `${body}\n`, 'utf-8');
    return { filePath, sha256: sha256Text(artifact.finalContent) };
  }

  exportConsultSession(specialist: SpecialistProfile | undefined, session: ConsultSession): string {
    const dir = path.join(this.archivesDir, 'consultations', safeSlug(session.specialistId));
    fs.mkdirSync(dir, { recursive: true });
    const filePath = path.join(dir, `${safeSlug(session.id)}.md`);
    const displayName = specialist?.personaName || specialist?.name || session.specialistId;

    const lines = [
      `# 单专家直连对话：${session.title}`,
      '',
      `- **专家**：${displayName} (\`${session.specialistId}\`)`,
      `- **目标工作区**：\`${session.targetRepo || '未指定（纯咨询）'}\``,
      `- **沙箱模式**：\`${session.sandbox}\``,
      session.moduleKey ? `- **归属模块**：\`${session.moduleKey}\`` : '',
      `- **更新时间**：${session.updatedAt}`,
      '',
    ].filter(Boolean);

    for (const msg of session.messages || []) {
      const who =
        msg.role === 'user'
          ? '👤 用户提问'
          : msg.role === 'resource_submission'
            ? '📦 用户补充资源'
            : `🤖 ${displayName}`;
      lines.push(`## ${who}（${msg.createdAt.slice(0, 19).replace('T', ' ')}）`, '', msg.content, '');
      if (msg.handoff) {
        lines.push('### 交接摘要（Handoff）', msg.handoff, '');
      }
    }

    fs.writeFileSync(filePath, `${lines.join('\n')}\n`, 'utf-8');
    return filePath;
  }

  writeRunManifest(run: WorkflowRunRecord): ArchiveManifest {
    const runDir = run.artifactsDir;
    fs.mkdirSync(runDir, { recursive: true });
    const projectSlug = safeSlug(path.basename(run.targetRepo || 'workspace'), 'workspace');
    const files: ArchiveManifest['files'] = [];

    const walk = (dir: string): void => {
      for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        const abs = path.join(dir, ent.name);
        if (ent.isDirectory()) {
          walk(abs);
        } else if (ent.isFile() && ent.name !== 'manifest.json') {
          const stat = fs.statSync(abs);
          files.push({
            relativePath: path.relative(runDir, abs).replace(/\\/g, '/'),
            sizeBytes: stat.size,
            sha256: sha256File(abs),
          });
        }
      }
    };
    walk(runDir);

    const manifest: ArchiveManifest = {
      runId: run.id,
      workflowId: run.workflowId,
      workflowName: run.workflowName,
      projectSlug,
      requirement: run.requirement,
      status: run.status,
      archivedAt: new Date().toISOString(),
      files,
    };

    fs.writeFileSync(path.join(runDir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf-8');
    return manifest;
  }
}
