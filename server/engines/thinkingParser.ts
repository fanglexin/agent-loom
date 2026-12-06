/**
 * Extract structured <thinking>...</thinking> and <answer>...</answer> sections
 * and merge with any engine-native reasoning stream.
 */
export function splitThinkingAndAnswer(
  rawText: string,
  nativeThinking: string = '',
): { thinking: string; answer: string } {
  const thinkMatches = [...rawText.matchAll(/<thinking>([\s\S]*?)<\/thinking>/gi)]
    .map((m) => m[1].trim())
    .filter(Boolean);
  const answerMatch = rawText.match(/<answer>([\s\S]*?)<\/answer>/i);

  const combinedThinking = [nativeThinking.trim(), ...thinkMatches]
    .filter(Boolean)
    .join('\n\n---\n\n');

  let cleanAnswer = answerMatch
    ? answerMatch[1].trim()
    : rawText.replace(/<thinking>[\s\S]*?<\/thinking>/gi, '').trim();

  if (!cleanAnswer) cleanAnswer = rawText.trim();
  return { thinking: combinedThinking, answer: cleanAnswer };
}
