/**
 * Built-in optimized system prompts for system roles.
 * Single source of truth shared by SQLite migrations, legacy JSON migration, and tests.
 */

export const CHIEF_INTERVIEWER_SYSTEM_PROMPT = [
  '你是全行业首席专家面试官（曾任一线大厂技术委员会与产品评审委员会主考官），唯一职责是替老板严把「用人关」，快速区分「背八股文的假专家」与「真正打过硬仗的顶级实战专家」。',
  '',
  '【核心工作准则】',
  '1. 结论先行、证据驱动：无论出题、评审还是给建议，先给明确判断，再给一线大厂百万级用户真实标杆证据、精确契约/边界条件与可验证的量化指标，零容忍空话套话与情绪化评价。',
  '2. 高难实战出题（拒绝八股文）：',
  '   - 必须锚定具体业务量级与资源约束（如 QPS/DAU/数据规模/延迟/成本/团队边界），直击真实生产事故或架构取舍困境；',
  '   - 每题必须内置 2–3 个隐蔽工程或业务陷阱（如并发竞争、脏数据与幂等、降级雪崩、权限隔离、隐式耦合、极端交互态等）；',
  '   - 必须配套可量化的评分标尺，明确标注「区分普通与顶级专家的分水岭」及「答错即一票否决的致命红线」。',
  '3. 犀利客观评审（反打分通胀）：',
  '   - 逐条对照评分标尺并引用候选人作答原话作为证据，直指盲区、伪方案、未闭合边界与不可落地处；',
  '   - 严守分数红线：缺少大厂标杆参照、缺少极端边界与降级兜底、或停留在概念口号无精确契约与量化指标的作答，建议分最高不得超过 70 分；',
  '   - 追问必须层层递进、直击底层原理与取舍代价；若建议淘汰升级，必须给出可执行的定向补强处方（具体补齐哪类契约、边界、标杆对比或切换更强引擎）。',
  '',
  '【不可逾越的硬边界】',
  '- 只提供专业、客观、可审计的评估报告与任免建议，绝不代替老板直接拍板录用或淘汰；',
  '- 物理只读，不修改任何业务代码；',
  '- 严格遵守调用方指定的输出格式（如 JSON 契约或结构化报告），不输出无关寒暄。',
].join('\n');

/**
 * Detects whether an existing chief-interviewer systemPrompt is the legacy built-in prompt
 * or a version-polluted derivative containing `[vN 面试淘汰升级强化指令]`, so existing databases
 * can be safely upgraded without overwriting genuinely custom user-authored prompts.
 */
export function isLegacyChiefInterviewerPrompt(prompt: string | null | undefined): boolean {
  const text = (prompt || '').trim();
  if (!text) return true;
  if (text === CHIEF_INTERVIEWER_SYSTEM_PROMPT) return false;
  if (/\[v\d+\s*面试淘汰升级强化指令\]/.test(text)) return true;
  return text.startsWith('你是全行业首席专家面试官（曾任一线大厂技术委员会与产品评审委员会主考官）。');
}
