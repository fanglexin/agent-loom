import type { PeerRejectPayload, PromptMode, ResourceRequestItem, ResourceRequestPayload } from '../../shared/types.js';
import { splitThinkingAndAnswer } from './thinkingParser.js';

export interface ParsedSpecialistOutput {
  thinking: string;
  answer: string;
  handoff: string;
  resourceRequest: ResourceRequestPayload | null;
  peerReject: PeerRejectPayload | null;
}

function tryParseJson(raw: string): Record<string, unknown> | null {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function normalizeResourceRequest(obj: Record<string, unknown> | null): ResourceRequestPayload | null {
  if (!obj || !Array.isArray(obj.items) || obj.items.length === 0) return null;
  const items: ResourceRequestItem[] = [];
  for (const raw of obj.items) {
    if (!raw || typeof raw !== 'object') continue;
    const rec = raw as Record<string, unknown>;
    const key = String(rec.key || '').trim();
    const label = String(rec.label || key).trim();
    if (!key && !label) continue;
    const rawType = String(rec.type || 'text');
    const validTypes = ['text', 'textarea', 'url', 'file_or_url', 'select', 'boolean'] as const;
    const type = (validTypes as readonly string[]).includes(rawType)
      ? (rawType as ResourceRequestItem['type'])
      : 'text';
    items.push({
      key: key || `field_${items.length + 1}`,
      label: label || key,
      type,
      required: rec.required !== false,
      hint: rec.hint ? String(rec.hint) : undefined,
      options: Array.isArray(rec.options) ? rec.options.map(String).filter(Boolean) : undefined,
    });
  }
  if (items.length === 0) return null;
  return {
    reason: String(obj.reason || '需要补充以下外部关键资源以便继续产出准确结果').trim(),
    canProceedWithAssumptions: obj.canProceedWithAssumptions !== false,
    defaultAssumption: obj.defaultAssumption ? String(obj.defaultAssumption).trim() : undefined,
    items,
  };
}

function normalizePeerReject(obj: Record<string, unknown> | null): PeerRejectPayload | null {
  if (!obj) return null;
  const reason = String(obj.reason || '').trim();
  if (!reason) return null;
  const fixes = Array.isArray(obj.requiredFixes)
    ? obj.requiredFixes.map(String).map((s) => s.trim()).filter(Boolean)
    : [];
  const criteria = Array.isArray(obj.acceptanceCriteria)
    ? obj.acceptanceCriteria.map(String).map((s) => s.trim()).filter(Boolean)
    : undefined;
  return {
    targetNodeId: obj.targetNodeId ? String(obj.targetNodeId).trim() : undefined,
    severity: obj.severity === 'high' ? 'high' : 'blocking',
    reason,
    requiredFixes: fixes.length > 0 ? fixes : [reason],
    acceptanceCriteria: criteria && criteria.length > 0 ? criteria : undefined,
  };
}

/**
 * Unified fault-tolerant protocol parser separating:
 * <thinking>, <resource_request>, <peer_reject>, <handoff>, and <answer> (deliverable body).
 */
export function parseSpecialistOutput(
  rawText: string,
  nativeThinking: string = '',
  opts: { promptMode?: PromptMode } = {},
): ParsedSpecialistOutput {
  if (!rawText) {
    return {
      thinking: nativeThinking.trim(),
      answer: '',
      handoff: '',
      resourceRequest: null,
      peerReject: null,
    };
  }

  let working = rawText;

  // 1. Extract <resource_request>...</resource_request>
  let resourceRequest: ResourceRequestPayload | null = null;
  const rrMatch = working.match(/<resource_request>([\s\S]*?)<\/resource_request>/i);
  if (rrMatch) {
    resourceRequest = normalizeResourceRequest(tryParseJson(rrMatch[1]));
    if (resourceRequest) {
      working = working.replace(rrMatch[0], '').trim();
    }
  }

  // 2. Extract <peer_reject>...</peer_reject>
  let peerReject: PeerRejectPayload | null = null;
  const prMatch = working.match(/<peer_reject>([\s\S]*?)<\/peer_reject>/i);
  if (prMatch) {
    peerReject = normalizePeerReject(tryParseJson(prMatch[1]));
    if (peerReject) {
      working = working.replace(prMatch[0], '').trim();
    }
  }

  // 3. Extract <handoff>...</handoff>
  let handoff = '';
  const hoMatch = working.match(/<handoff>([\s\S]*?)<\/handoff>/i);
  if (hoMatch) {
    handoff = hoMatch[1].trim();
    working = working.replace(hoMatch[0], '').trim();
  }

  // 4. Separate <thinking> and <answer>
  const { thinking, answer } = splitThinkingAndAnswer(working, nativeThinking);
  const finalAnswer = answer || working.trim();

  // In native mode, if no explicit <handoff> tag was emitted, build a concise tail summary automatically
  if (!handoff && opts.promptMode === 'native' && finalAnswer) {
    handoff = finalAnswer.length <= 1200 ? finalAnswer : `${finalAnswer.slice(0, 600)}\n...\n${finalAnswer.slice(-500)}`;
  }

  return {
    thinking,
    answer: finalAnswer,
    handoff,
    resourceRequest,
    peerReject,
  };
}

/**
 * Shared prompt protocol footer injected into specialist executions so every expert
 * follows Self-Sufficiency First + Standard Output Contract + Standard Resource/Reject/Handoff protocols.
 */
export function buildExecutionProtocolInstructions(opts: {
  allowPeerReject?: boolean;
  upstreamNodes?: Array<{ nodeId: string; label: string; rejectHint?: string }>;
}): string {
  const lines = [
    '## 统一执行与交付协议（强制遵守）',
    '1. **自主执行优先铁律**：凡是依靠推理、查看目标工作区代码/文件、采用一线大厂合理默认值能够自己完成的任务，**必须直接做完并交付完整标准结果，严禁反问琐碎问题**。',
    '2. **仅缺外部硬资源时走标准提问接口**：只有真正缺少你无法自行获取的外部资源（如外部账号/Token、测试环境 URL、私有设计稿/素材、核心业务二选一拍板）时，才输出以下 JSON 块向用户表单提问（否则绝不输出该标签）：',
    '```xml',
    '<resource_request>',
    '{"reason":"缺失原因","canProceedWithAssumptions":true,"defaultAssumption":"若用户不提供则按此假设完成","items":[{"key":"field_key","label":"资源名称","type":"url","required":true,"hint":"填写提示"}]}',
    '</resource_request>',
    '```',
    '3. **面向下一位专家的交接包**：在最终结果末尾附带 `<handoff>...</handoff>`，用精炼条目写清「已冻结核心结论 / 产物与变更路径 / 下一位专家必须继承的前提与待办」，供下游专家精准接力。',
  ];

  if (opts.allowPeerReject) {
    const upstreamHint =
      opts.upstreamNodes && opts.upstreamNodes.length > 0
        ? `可选打回目标节点（按根因精准选择 targetNodeId，打回上游后将自动按链路重跑后续节点）：\n${opts.upstreamNodes
            .map((u) => `  - \`${u.nodeId}\`（${u.label}）${u.rejectHint ? `：${u.rejectHint}` : ''}`)
            .join('\n')}`
        : '';
    lines.push(
      `4. **专家互审打回协议**：若发现上游专家产物存在**阻断级缺陷**且不能直接通过时，输出以下 JSON 块打回对应责任上游返工（必须写明具体原因、必填修改清单与验收标准；无阻断问题请勿输出）：\n${upstreamHint}`,
      '```xml',
      '<peer_reject>',
      '{"targetNodeId":"上游节点ID","severity":"blocking","reason":"阻断级打回原因","requiredFixes":["具体修改项1","具体修改项2"],"acceptanceCriteria":["复审通过标准"]}',
      '</peer_reject>',
      '```',
    );
  }

  return lines.join('\n');
}
