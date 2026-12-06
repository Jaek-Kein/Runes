import { access, cp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../', import.meta.url));
const marketplace = path.join(root, 'dist', 'codex-marketplace');
const plugin = path.join(marketplace, 'plugins', 'runes');
const skill = path.join(plugin, 'skills', 'runes-markers');
const scripts = path.join(skill, 'scripts');
const require = createRequire(import.meta.url);
const typescript = path.dirname(require.resolve('typescript/package.json'));
const viewerName = process.platform === 'win32' ? 'runes-viewer.exe' : 'runes-viewer';
const target = process.env.CARGO_TARGET_DIR ?? path.join(root, 'viewer', 'target');
const viewer = process.env.RUNES_VIEWER_BIN ?? path.join(target, 'release', viewerName);
try {
  await access(viewer);
} catch {
  throw new Error('Build the native viewer with npm run build:viewer before packaging, or set RUNES_VIEWER_BIN to its executable.');
}

// Build before replacing the previous package. Publish its catalog last.
const bundle = await build({
  absWorkingDir: root,
  entryPoints: ['src/cli.ts', 'src/workspace-bridge.ts'],
  outdir: scripts,
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  splitting: true,
  // Let Node load the TypeScript runtime as CommonJS, as it does in the checkout.
  external: ['typescript'],
  legalComments: 'inline',
  write: false,
});
const [server, widget, html, css, picker, pickerCss] = await Promise.all([
  build({ absWorkingDir: root, entryPoints: ['codex-plugin/sidebar/server.mjs'], platform: 'node', target: 'node22',
    format: 'cjs', external: ['typescript'], bundle: true, write: false, legalComments: 'inline' }),
  build({ absWorkingDir: root, entryPoints: ['codex-plugin/sidebar/widget.mjs'], platform: 'browser',
    target: 'es2022', format: 'iife', bundle: true, write: false, minify: true, legalComments: 'inline' }),
  ...['web/index.html', 'web/workspace.css', 'codex-plugin/sidebar/project-picker.html', 'codex-plugin/sidebar/widget.css']
    .map(file => readFile(path.join(root, file), 'utf8')),
]);
const appDocument = html
  .replace('<link rel="stylesheet" href="/workspace.css" />', () => '<style>' + css + '\n' + pickerCss + '</style>')
  .replace('<script type="module" src="/app.js"></script>', '')
  .replace('<main>', () => picker + '\n<main hidden>')
  .replace('</body>', () => '<script>' + widget.outputFiles[0].text.replace(/<\/script/gi, '<\\/script') + '</script></body>');
await mkdir(path.dirname(marketplace), { recursive: true });
if (await realpath(path.dirname(marketplace)) !== path.join(await realpath(root), 'dist')) {
  throw new Error('The plugin output must be inside the checkout’s dist directory.');
}
await rm(marketplace, { recursive: true, force: true });
await cp(path.join(root, '.agents', 'skills', 'runes-markers'), skill, { recursive: true });
await mkdir(scripts, { recursive: true });
await Promise.all([
  cp(path.join(root, 'codex-plugin', 'open-map'), path.join(plugin, 'skills', 'open-map'), { recursive: true }),
  cp(path.join(root, 'codex-plugin', 'runes.cjs'), path.join(scripts, 'runes.cjs')),
  cp(viewer, path.join(scripts, 'bin', viewerName)),
  cp(path.join(typescript, 'package.json'), path.join(scripts, 'node_modules', 'typescript', 'package.json')),
  cp(require.resolve('typescript'), path.join(scripts, 'node_modules', 'typescript', 'lib', 'typescript.js')),
  cp(path.join(root, 'codex-plugin', 'plugin.json'), path.join(plugin, 'plugin.json')),
  cp(path.join(root, 'codex-plugin', 'mcp.json'), path.join(plugin, 'mcp.json')),
  cp(path.join(root, 'desktop', 'icons', 'icon.png'), path.join(plugin, 'assets', 'icon.png')),
  cp(path.join(root, 'LICENSE'), path.join(plugin, 'LICENSE')),
  cp(path.join(typescript, 'LICENSE.txt'), path.join(plugin, 'licenses', 'typescript-LICENSE.txt')),
  cp(path.join(typescript, 'ThirdPartyNoticeText.txt'), path.join(plugin, 'licenses', 'typescript-NOTICES.txt')),
  writeFile(path.join(scripts, 'package.json'), '{"type":"module"}\n'),
  writeFile(path.join(scripts, 'sidebar.cjs'), server.outputFiles[0].contents),
  writeFile(path.join(scripts, 'sidebar.html'), appDocument),
  ...bundle.outputFiles.map(file => writeFile(file.path, file.contents)),
]);
await cp(path.join(root, 'codex-plugin', 'marketplace.json'), path.join(marketplace, '.agents', 'plugins', 'marketplace.json'));
console.log(`Built Runes plugin marketplace at ${marketplace}`);
