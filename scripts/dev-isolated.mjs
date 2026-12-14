import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');
const isolatedDataDir = path.join(projectRoot, 'data-test');

const args = new Set(process.argv.slice(2));
const fresh = args.has('--fresh');
const desktop = args.has('--desktop');

if (fresh && fs.existsSync(isolatedDataDir)) {
  fs.rmSync(isolatedDataDir, { recursive: true, force: true });
  console.log(`[dev-isolated] Cleared previous isolated data dir: ${isolatedDataDir}`);
}

fs.mkdirSync(isolatedDataDir, { recursive: true });
console.log(`[dev-isolated] Using isolated AGENTLOOM_DATA_DIR=${isolatedDataDir}`);

const targetScript = desktop ? 'desktop:dev' : 'dev';
const cargoBin = path.join(process.env.USERPROFILE || process.env.HOME || '', '.cargo', 'bin');
const nextPath = cargoBin && fs.existsSync(cargoBin)
  ? `${cargoBin}${path.delimiter}${process.env.PATH || ''}`
  : process.env.PATH || '';

const child = spawn(`pnpm ${targetScript}`, {
  cwd: projectRoot,
  stdio: 'inherit',
  shell: true,
  env: {
    ...process.env,
    PATH: nextPath,
    AGENTLOOM_DATA_DIR: isolatedDataDir,
    WORTHYHALL_DATA_DIR: isolatedDataDir,
    AGENT_GUILD_DATA_DIR: isolatedDataDir,
    ...(desktop && !process.env.RUSTUP_TOOLCHAIN
      ? { RUSTUP_TOOLCHAIN: 'stable-x86_64-pc-windows-msvc' }
      : {}),
  },
});

child.on('exit', (code) => {
  process.exit(code ?? 0);
});
