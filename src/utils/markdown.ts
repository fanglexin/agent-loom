/**
 * Clean streaming-only XML protocol wrappers and balance any unclosed code fences
 * so partial mid-stream Markdown always renders smoothly without flickering raw backticks.
 */
export function prepareStreamingMarkdown(raw: string, streaming: boolean): string {
  if (!raw) return '';
  let text = raw
    .replace(/<\/?(?:thinking|answer)>/gi, '')
    .replace(/<\/?(?:thin|answ)[^>]*$/i, '')
    .trim();

  if (streaming) {
    const fenceMatches = text.match(/^```/gm);
    if (fenceMatches && fenceMatches.length % 2 === 1) {
      text += '\n```';
    }
  }
  return text;
}
