import fs from 'node:fs';
import type {
  ConsultMessage,
  ConsultSession,
  SandboxMode,
  SpecialistArtifactRecord,
} from '../../shared/types.js';
import { parseSpecialistOutput } from '../engines/protocolParser.js';
import type { EngineRegistry } from '../engines/registry.js';
import { StreamingThinkSplitter } from '../engines/streamTagSplitter.js';
import type { ArchiveVault } from '../storage/archiveVault.js';
import { AppError, type IGuildRepository } from '../storage/repository.js';
import { formatLessonsForPrompt, retrieveContextualLessons } from './learningService.js';
import { composeSpecialistPrompt } from './promptBuilder.js';

export type ConsultEventEmitter = (event: string, payload: unknown) => void;

export function createConsultSession(
  repo: IGuildRepository,
  input: {
    specialistId: string;
    title?: string;
    targetRepo?: string;
    sandbox?: SandboxMode;
    moduleKey?: string;
  },
): ConsultSession {
  const sp = repo.getSpecialist(input.specialistId);
  if (!sp) throw new AppError('NOT_FOUND', `未找到专家角色 ${input.specialistId}`, 404);
  const now = new Date().toISOString();
  const sandbox: SandboxMode =
    sp.engine === 'codex' || sp.engine === 'ocr' ? 'read-only' : input.sandbox || 'read-only';

  const session: ConsultSession = {
    id: `CS-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
    specialistId: sp.id,
    title: input.title?.trim() || `与 ${sp.personaName || sp.name} 的直连咨询`,
    targetRepo: input.targetRepo?.trim() || sp.defaultWorkingDir?.trim() || undefined,
    sandbox,
    moduleKey: input.moduleKey?.trim() || undefined,
    createdAt: now,
    updatedAt: now,
  };
  return repo.createConsultSession(session);
}

export async function askConsultSpecialist(
  repo: IGuildRepository,
  engines: EngineRegistry,
  vault: ArchiveVault,
  params: {
    sessionId: string;
    content: string;
    role?: 'user' | 'resource_submission';
    resourceResponse?: Record<string, unknown>;
    dryRun?: boolean;
    emit?: ConsultEventEmitter;
  },
): Promise<{
  session: ConsultSession;
  userMessage: ConsultMessage;
  assistantMessage: ConsultMessage;
  artifact?: SpecialistArtifactRecord;
}> {
  const session = repo.getConsultSession(params.sessionId);
  if (!session) throw new AppError('NOT_FOUND', `未找到会话 ${params.sessionId}`, 404);

  const sp = repo.getSpecialist(session.specialistId);
  if (!sp) throw new AppError('NOT_FOUND', `未找到专家角色 ${session.specialistId}`, 404);

  const text = params.content.trim();
  if (!text) throw new AppError('VALIDATION_ERROR', '提问内容不能为空', 400);

  const emit = params.emit || (() => {});
  const now = new Date().toISOString();

  // Auto-title session from first user question
  const history = session.messages || [];
  if (history.length === 0 && session.title.startsWith('与 ')) {
    repo.updateConsultSession(session.id, { title: text.slice(0, 34) });
  }

  const userMessage: ConsultMessage = {
    id: `CM-${Date.now().toString(36)}-u`,
    sessionId: session.id,
    role: params.role || 'user',
    content: text,
    thinking: '',
    handoff: '',
    resourceResponse: params.resourceResponse || null,
    createdAt: now,
  };
  repo.addConsultMessage(userMessage);

  // Build multi-turn context window (last 8 messages)
  const recentTurns = [...history, userMessage]
    .slice(-8)
    .map((m) => {
      const label =
        m.role === 'user'
          ? '用户'
          : m.role === 'resource_submission'
            ? '用户补充资源'
            : sp.personaName || sp.name;
      return `【${label}】\n${m.content.slice(0, 2400)}`;
    })
    .join('\n\n---\n\n');

  const lessons = retrieveContextualLessons(repo, sp.id, session.moduleKey, 6);
  const moduleRefs = session.moduleKey
    ? repo.listArtifacts({ moduleKey: session.moduleKey, limit: 2 })
    : [];

  const taskPrompt = [
    session.targetRepo ? `目标工作区：${session.targetRepo}` : '模式：单专家直接咨询（无特定代码仓限制）',
    `多轮对话上下文：\n${recentTurns}`,
    '请直接响应用户最新一轮提问：能自己完成的直接交付标准高质量结果；仅缺少无法自行获取的外部硬资源时才输出 <resource_request>。',
  ].join('\n\n');

  const fullPrompt = composeSpecialistPrompt(sp, taskPrompt, {
    injectedLessonsMarkdown: formatLessonsForPrompt(lessons),
    moduleReferenceArtifacts: moduleRefs,
    allowPeerReject: false,
    includeExecutionProtocol: true,
  });

  emit('consult:start', { sessionId: session.id, specialistId: sp.id, engine: sp.engine });

  let rawOutput = '';
  let nativeThinking = '';
  let durationMs = 0;
  let actualEngine = sp.engine;

  if (params.dryRun) {
    const t0 = Date.now();
    await new Promise((r) => setTimeout(r, 60));
    rawOutput = [
      `<thinking>分析用户提问「${text.slice(0, 40)}」，结合角色「${sp.personaName || sp.name}」契约输出直接可落地建议。</thinking>`,
      `<answer>### 核心结论摘要\n针对「${text.slice(0, 60)}」，已按 **${sp.personaName || sp.name}** 专家标准完成分析。\n\n### 可执行交付方案\n1. 对标一线大厂实践完成核心设计与边界收口；\n2. 已加载 ${lessons.length} 条生效经验与 ${moduleRefs.length} 份模块历史产物参考。\n\n### 风险与验收\n- 所有关键路径均具备明确回滚与量化验收标准。</answer>`,
      `<handoff>- 已交付方案摘要：${text.slice(0, 50)}\n- 可直接作为需求输入下游流程执行。</handoff>`,
    ].join('\n');
    durationMs = Date.now() - t0;
    emit('consult:chunk', { sessionId: session.id, channel: 'response', delta: rawOutput });
  } else {
    const effectiveRepo = session.targetRepo?.trim() || sp.defaultWorkingDir?.trim() || '';
    const cwd =
      effectiveRepo && fs.existsSync(effectiveRepo)
        ? effectiveRepo
        : repo.paths.projectRoot;
    const resolved = await engines.resolveExecutionEngine(sp.engine, repo);
    actualEngine = resolved.engine;
    const deviceConfig = resolved.config;
    const thinkSplitter = new StreamingThinkSplitter();
    const res = await engines.execute(
      {
        engine: resolved.engine,
        model: sp.model,
        effort: sp.effort,
        sandbox: session.sandbox,
        prompt: fullPrompt,
        cwd,
      },
      {
        onTrace: (event) => emit('consult:trace', { sessionId: session.id, event }),
        onThinkingDelta: (delta) =>
          emit('consult:chunk', { sessionId: session.id, channel: 'thinking', delta }),
        onResponseDelta: (delta) =>
          thinkSplitter.push(
            delta,
            (t) => emit('consult:chunk', { sessionId: session.id, channel: 'thinking', delta: t }),
            (r) => emit('consult:chunk', { sessionId: session.id, channel: 'response', delta: r }),
          ),
      },
      deviceConfig,
    );
    thinkSplitter.flush(
      (t) => emit('consult:chunk', { sessionId: session.id, channel: 'thinking', delta: t }),
      (r) => emit('consult:chunk', { sessionId: session.id, channel: 'response', delta: r }),
    );
    rawOutput = res.stdout || res.stderr || '(无输出)';
    nativeThinking = res.thinking || '';
    durationMs = res.durationMs;
  }

  const parsed = parseSpecialistOutput(rawOutput, nativeThinking);
  const assistantId = `CM-${Date.now().toString(36)}-a`;
  const finishedAt = new Date().toISOString();

  // Permanently archive every substantive deliverable answer into specialist_artifacts!
  let artifact: SpecialistArtifactRecord | undefined;
  if (!parsed.resourceRequest && parsed.answer.trim().length > 0 && !params.dryRun) {
    artifact = persistConsultArtifact(repo, vault, {
      sp,
      session,
      messageId: assistantId,
      question: text,
      answer: parsed.answer,
      handoff: parsed.handoff,
      createdAt: finishedAt,
    });
  } else if (!parsed.resourceRequest && parsed.answer.trim().length > 0 && params.dryRun) {
    artifact = persistConsultArtifact(repo, vault, {
      sp,
      session,
      messageId: assistantId,
      question: text,
      answer: parsed.answer,
      handoff: parsed.handoff,
      createdAt: finishedAt,
    });
  }

  const assistantMessage: ConsultMessage = {
    id: assistantId,
    sessionId: session.id,
    role: 'assistant',
    content: parsed.answer || (parsed.resourceRequest ? parsed.resourceRequest.reason : '(无输出)'),
    thinking: parsed.thinking,
    handoff: parsed.handoff,
    resourceRequest: parsed.resourceRequest,
    engine: actualEngine,
    durationMs,
    artifactId: artifact?.id,
    createdAt: finishedAt,
  };
  repo.addConsultMessage(assistantMessage);

  const freshSession = repo.getConsultSession(session.id)!;
  vault.exportConsultSession(sp, freshSession);
  emit('consult:done', { sessionId: session.id, message: assistantMessage, artifact });

  return { session: freshSession, userMessage, assistantMessage, artifact };
}

function persistConsultArtifact(
  repo: IGuildRepository,
  vault: ArchiveVault,
  args: {
    sp: NonNullable<ReturnType<IGuildRepository['getSpecialist']>>;
    session: ConsultSession;
    messageId: string;
    question: string;
    answer: string;
    handoff: string;
    createdAt: string;
  },
): SpecialistArtifactRecord {
  const artId = `ART-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
  const base = {
    id: artId,
    specialistId: args.sp.id,
    specialistVersion: args.sp.version,
    engine: args.sp.engine,
    moduleKey: args.session.moduleKey,
    source: 'consult' as const,
    sourceRefId: `${args.session.id}/${args.messageId}`,
    projectRepo: args.session.targetRepo,
    title: `${args.sp.personaName || args.sp.name}：${args.question.slice(0, 32)}`,
    requirementExcerpt: args.question.slice(0, 400),
    rawContent: args.answer,
    finalContent: args.answer,
    handoffSummary: args.handoff,
    humanEdited: false,
    humanEditNote: '',
    peerRejectCount: 0,
    tags: ['consult', args.sp.id, ...(args.session.moduleKey ? [args.session.moduleKey] : [])],
    lessonExtractedIds: [],
    createdAt: args.createdAt,
    updatedAt: args.createdAt,
  };
  const { filePath, sha256 } = vault.exportDeliverableArtifact(args.sp, base);
  return repo.upsertArtifact({ ...base, filePath, sha256 });
}
