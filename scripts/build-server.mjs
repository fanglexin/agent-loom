import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');
const outDir = path.join(projectRoot, 'dist-server');

const requireFromVite = createRequire(import.meta.resolve('vite'));
const esbuild = requireFromVite('esbuild');

fs.mkdirSync(outDir, { recursive: true });

await esbuild.build({
  entryPoints: [path.join(projectRoot, 'server', 'index.ts')],
  outfile: path.join(outDir, 'runner.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: false,
  banner: {
    js: "import { createRequire as __agCreateRequire } from 'node:module'; const require = __agCreateRequire(import.meta.url);",
  },
});

fs.copyFileSync(
  path.join(projectRoot, 'server', 'storage', 'schema.sql'),
  path.join(outDir, 'schema.sql'),
);

console.log('[build-server] Bundled dist-server/runner.mjs + schema.sql');
