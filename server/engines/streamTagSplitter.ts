/**
 * Incremental tag router that separates <thinking>...</thinking> / <think>...</think>
 * from response text during live streaming without leaking raw thinking tags into response.
 */
export class StreamingThinkSplitter {
  private inThinking = false;
  private carry = '';

  push(
    delta: string,
    emitThinking: (chunk: string) => void,
    emitResponse: (chunk: string) => void,
  ): void {
    if (!delta) return;
    let buf = this.carry + delta;
    this.carry = '';

    while (buf.length > 0) {
      if (!this.inThinking) {
        const openMatch = buf.match(/<(?:thinking|think)>/i);
        if (openMatch && openMatch.index !== undefined) {
          const before = buf.slice(0, openMatch.index);
          if (before) emitResponse(before);
          buf = buf.slice(openMatch.index + openMatch[0].length);
          this.inThinking = true;
          continue;
        }
        // Keep trailing partial "<think..." prefix in carry
        const lastLt = buf.lastIndexOf('<');
        if (lastLt !== -1 && buf.length - lastLt < 12) {
          const safe = buf.slice(0, lastLt);
          if (safe) emitResponse(safe);
          this.carry = buf.slice(lastLt);
          return;
        }
        emitResponse(buf);
        return;
      } else {
        const closeMatch = buf.match(/<\/(?:thinking|think)>/i);
        if (closeMatch && closeMatch.index !== undefined) {
          const inner = buf.slice(0, closeMatch.index);
          if (inner) emitThinking(inner);
          buf = buf.slice(closeMatch.index + closeMatch[0].length);
          this.inThinking = false;
          continue;
        }
        const lastLt = buf.lastIndexOf('<');
        if (lastLt !== -1 && buf.length - lastLt < 13) {
          const safe = buf.slice(0, lastLt);
          if (safe) emitThinking(safe);
          this.carry = buf.slice(lastLt);
          return;
        }
        emitThinking(buf);
        return;
      }
    }
  }

  flush(emitThinking: (chunk: string) => void, emitResponse: (chunk: string) => void): void {
    if (!this.carry) return;
    const rem = this.carry;
    this.carry = '';
    if (this.inThinking) emitThinking(rem);
    else emitResponse(rem);
  }
}
