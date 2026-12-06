import { cp, mkdir, realpath, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../', import.meta.url));
const marketplace = path.join(root, 'dist', 'codex-marketplace');
const plugin = path.join(marketplace, 'plugins', 'runes');
const skill = path.join(plugin, 'skills', 'runes-markers');
const require = createRequire(import.meta.url);
const typescript = path.dirname(require.resolve('typescript/package.json'));

// Build before replacing the previous package. Publish its catalog last.
const bundle = await build({
  absWorkingDir: root,
  entryPoints: ['codex-plugin/cli.mjs'],
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  legalComments: 'inline',
  write: false,
});
await mkdir(path.dirname(marketplace), { recursive: true });
if (await realpath(path.dirname(marketplace)) !== path.join(await realpath(root), 'dist')) {
  throw new Error('The plugin output must be inside the checkout’s dist directory.');
}
await rm(marketplace, { recursive: true, force: true });
await cp(path.join(root, '.agents', 'skills', 'runes-markers'), skill, { recursive: true });
await mkdir(path.join(skill, 'scripts'), { recursive: true });
await Promise.all([
  cp(path.join(root, 'codex-plugin', 'plugin.json'), path.join(plugin, '.codex-plugin', 'plugin.json')),
  cp(path.join(root, 'desktop', 'icons', 'icon.png'), path.join(plugin, 'assets', 'icon.png')),
  cp(path.join(root, 'LICENSE'), path.join(plugin, 'LICENSE')),
  cp(path.join(typescript, 'LICENSE.txt'), path.join(plugin, 'licenses', 'typescript-LICENSE.txt')),
  cp(path.join(typescript, 'ThirdPartyNoticeText.txt'), path.join(plugin, 'licenses', 'typescript-NOTICES.txt')),
  writeFile(path.join(skill, 'scripts', 'runes.cjs'), bundle.outputFiles[0].contents),
]);
await cp(path.join(root, 'codex-plugin', 'marketplace.json'), path.join(marketplace, '.agents', 'plugins', 'marketplace.json'));
console.log(`Built Runes plugin marketplace at ${marketplace}`);
