import { describe, expect, it } from 'vitest';
import { buildPiArgs, parsePiEventLine, parsePiModelList } from '../server/engines/piAdapter.js';

describe('PiAdapter — JSON event stream parsing', () => {
  it('parses streaming text and thinking deltas with usage', () => {
    const text = parsePiEventLine(
      JSON.stringify({
        type: 'message_update',
        usage: { input: 100, output: 1, reasoning: 5, totalTokens: 101 },
        assistantMessageEvent: { type: 'text_delta', contentIndex: 0, delta: 'Hello' },
      }),
    );
    expect(text).toMatchObject({
      kind: 'response',
      text: 'Hello',
      usage: { inputTokens: 100, outputTokens: 1, thinkingTokens: 5, totalTokens: 101 },
    });

    const thinking = parsePiEventLine(
      JSON.stringify({
        type: 'message_update',
        assistantMessageEvent: { type: 'thinking_delta', contentIndex: 0, delta: '推理中' },
      }),
    );
    expect(thinking).toMatchObject({ kind: 'thinking', text: '推理中' });
  });

  it('parses tool execution and the authoritative final assistant message', () => {
    const tool = parsePiEventLine(
      JSON.stringify({ type: 'tool_execution_start', toolCallId: 'c1', toolName: 'read', args: { path: 'a.ts' } }),
    );
    expect(tool).toMatchObject({ kind: 'tool', toolName: 'read' });
    expect((tool as { detail?: string }).detail).toContain('a.ts');

    const final = parsePiEventLine(
      JSON.stringify({
        type: 'message_end',
        message: {
          role: 'assistant',
          content: [
            { type: 'thinking', thinking: '先读文件' },
            { type: 'text', text: '结论：OK' },
            { type: 'toolCall', id: 't1', name: 'read', arguments: {} },
          ],
        },
      }),
    );
    expect(final).toMatchObject({ kind: 'final', thinking: '先读文件', answer: '结论：OK' });
  });

  it('ignores non-JSON diagnostics and non-assistant message_end', () => {
    expect(parsePiEventLine('some stderr noise')).toBeNull();
    expect(
      parsePiEventLine('{"type":"message_end","message":{"role":"user","content":"hi"}}'),
    ).toMatchObject({ kind: 'ignore' });
  });
});

describe('PiAdapter — invocation args', () => {
  it('builds a non-interactive JSON invocation with read-only tools and model', () => {
    expect(
      buildPiArgs({ model: 'anthropic/claude-sonnet-5', effort: 'high', sandbox: 'read-only', prompt: '--help' }),
    ).toEqual([
      '--mode',
      'json',
      '--no-session',
      '--thinking',
      'high',
      '--tools',
      'read',
      '--model',
      'anthropic/claude-sonnet-5',
      '--',
      '--help',
    ]);
  });

  it('omits model/tools for default workspace-write runs', () => {
    expect(buildPiArgs({ model: 'default', effort: 'low', sandbox: 'workspace-write', prompt: 'do it' })).toEqual([
      '--mode',
      'json',
      '--no-session',
      '--thinking',
      'low',
      '--',
      'do it',
    ]);
  });
});

describe('PiAdapter — model discovery', () => {
  it('parses pi --list-models table into provider/model ids', () => {
    const stdout = [
      'provider   model                     context  max-out  thinking  images',
      'anthropic  claude-sonnet-5           1M       64K      yes       yes',
      'magpie     auto/deepseek-v4-pro      1.0M     393.2K   yes       yes',
      'anthropic  claude-sonnet-5           1M       64K      yes       yes',
    ].join('\n');
    expect(parsePiModelList(stdout)).toEqual(['anthropic/claude-sonnet-5', 'magpie/auto/deepseek-v4-pro']);
  });
});
