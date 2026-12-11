import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { collectCodexMacCandidates } from '../server/engines/codexAdapter.js';
import { buildExtraPathDirs, resolveNvmDefaultBinDir } from '../server/engines/processRunner.js';

const tempDirs: string[] = [];

function tmpHome(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-guild-home-'));
  tempDirs.push(dir);
  return dir;
}

function touch(filePath: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, '');
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore windows locked file cleanup
    }
  }
});

describe('Codex macOS bundle discovery', () => {
  it('finds ChatGPT.app bundles, the plugin appserver, and the newest VS Code extension binary', () => {
    const home = tmpHome();
    const appRoot = path.join(home, 'Applications');
    const appBin = path.join(appRoot, 'ChatGPT.app/Contents/Resources/codex-cli/bin/codex');
    const pluginBin = path.join(home, '.codex/plugins/.plugin-appserver/codex-cli/bin/codex');
    const extOld = path.join(
      home,
      '.vscode/extensions/openai.chatgpt-26.1204.51411-darwin-arm64/bin/macos-aarch64/codex',
    );
    const extNew = path.join(
      home,
      '.vscode/extensions/openai.chatgpt-26.1209.21055-darwin-arm64/bin/macos-aarch64/codex',
    );
    for (const p of [appBin, pluginBin, extOld, extNew]) touch(p);

    const candidates = collectCodexMacCandidates(home, { appRoots: [appRoot] });

    expect(candidates).toContain(appBin);
    expect(candidates).toContain(pluginBin);
    expect(candidates).toContain(extNew);
    expect(candidates).toContain(extOld);
    expect(candidates.indexOf(extNew)).toBeLessThan(candidates.indexOf(extOld));
    expect(candidates.every((p) => fs.existsSync(p))).toBe(true);
  });

  it('returns only candidates that actually exist', () => {
    const home = tmpHome();
    expect(collectCodexMacCandidates(home, { appRoots: [path.join(home, 'Applications')] })).toEqual([]);
  });
});

describe('Enhanced PATH extras', () => {
  it('prefers the nvm default alias version, then falls back to the newest installed version', () => {
    const home = tmpHome();
    fs.mkdirSync(path.join(home, '.nvm/alias'), { recursive: true });
    fs.writeFileSync(path.join(home, '.nvm/alias/default'), '22\n');
    touch(path.join(home, '.nvm/versions/node/v20.1.0/bin/node'));
    touch(path.join(home, '.nvm/versions/node/v22.22.1/bin/node'));

    // Alias "22" is a major-only alias that does not map to a literal directory,
    // so the newest matching installed version wins.
    expect(resolveNvmDefaultBinDir(home)).toBe(path.join(home, '.nvm/versions/node/v22.22.1/bin'));

    fs.writeFileSync(path.join(home, '.nvm/alias/default'), 'v20.1.0\n');
    expect(resolveNvmDefaultBinDir(home)).toBe(path.join(home, '.nvm/versions/node/v20.1.0/bin'));
  });

  it('returns null without nvm and includes mise shims plus the nvm bin directory in extras', () => {
    const empty = tmpHome();
    expect(resolveNvmDefaultBinDir(empty)).toBeNull();

    const home = tmpHome();
    const nvmBin = path.join(home, '.nvm/versions/node/v22.22.1/bin');
    touch(path.join(nvmBin, 'node'));
    const miseShims = path.join(home, '.local/share/mise/shims');
    touch(path.join(miseShims, 'node'));

    const extras = buildExtraPathDirs(home, 'darwin');
    expect(extras).toContain(miseShims);
    expect(extras).toContain(nvmBin);
  });
});
