// Spike (claude 2.1.333): cuándo atiende `claude` un `interrupt` según el momento en que llega (junto al mensaje, tras el `init`, con el
// turno generando), con el código real de Mage (ClaudeAdapter) contra el CLI real y un servidor Anthropic FALSO: sin cuota.
//   node spike/interrupt-claude.mjs --build-only   solo empaqueta la entrada (comprueba que compila; sin CLI)
//   node spike/interrupt-claude.mjs                lanza `claude` tres veces contra el servidor falso (clave falsa, carpetas temporales)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { linguiCatalogPlugin } from '../scripts/lib/linguiEsbuildPlugin.mjs';

const self = fileURLToPath(import.meta.url);
const repo = path.resolve(path.dirname(self), '..');
const args = process.argv.slice(2);

async function build(outDir) {
  const require = createRequire(path.join(repo, 'package.json'));
  const esbuild = require(path.join(repo, 'node_modules/.pnpm/esbuild@0.25.12/node_modules/esbuild'));
  const outfile = path.join(outDir, 'interrupt-claude-bundle.cjs');
  await esbuild.build({
    entryPoints: [path.join(repo, 'spike/interrupt-claude-entry.ts')], bundle: true, platform: 'node', format: 'cjs', outfile,
    alias: { '@shared': path.join(repo, 'src/shared') }, plugins: [linguiCatalogPlugin(repo)], logLevel: 'error',
  });
  return outfile;
}

const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mage-interrupt-claude-bundle-'));
try {
  const bundle = await build(outDir);
  if (args.includes('--build-only')) {
    console.log('bundle ok');
  } else {
    const spike = createRequire(import.meta.url)(bundle);
    console.log(`claude: ${spike.claudeBinary()}`);
    console.log(JSON.stringify(args.includes('--complete') ? await spike.runComplete() : await spike.run(), null, 1));
  }
} finally {
  fs.rmSync(outDir, { recursive: true, force: true });
}
