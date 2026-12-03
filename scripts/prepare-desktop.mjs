import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { gzip } from 'node:zlib';
import { build } from 'esbuild';

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL('../', import.meta.url));
const destination = path.join(root, 'desktop', 'bundle');
const compress = promisify(gzip);
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');

async function fetchText(url) {
  const reply = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!reply.ok) throw new Error(`Cannot read ${url} (HTTP ${reply.status}).`);
  return reply.text();
}

async function atomicWrite(filename, bytes) {
  const temporary = path.join(destination, `.${filename}.${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, bytes, { flag: 'wx' });
    await rename(temporary, path.join(destination, filename));
  } finally {
    await rm(temporary, { force: true });
  }
}

async function pack(filename, bytes) {
  const compressed = await compress(bytes, { level: 9 });
  await Promise.all([
    atomicWrite(filename, bytes),
    atomicWrite(filename + '.gz', compressed),
    atomicWrite(filename + '.sha256', digest(bytes) + '\n')
  ]);
  console.log(`Prepared ${filename} (${bytes.byteLength} bytes, ${compressed.byteLength} compressed).`);
}

async function prepare() {
  if (process.platform !== 'win32' || process.arch !== 'x64') {
    throw new Error('Build the Windows x64 desktop package using an official Windows x64 Node.js installation.');
  }
  const nodeVersion = process.version;
  const release = `https://nodejs.org/dist/${nodeVersion}`;
  const source = `https://raw.githubusercontent.com/nodejs/node/${nodeVersion}`;
  const tsDir = path.dirname(require.resolve('typescript/package.json'));
  const esbuildDir = path.dirname(require.resolve('esbuild/package.json'));
  const [runtime, sums, nodeLicense, tsLicense, tsNotices, esbuildLicense] = await Promise.all([
    readFile(process.execPath),
    fetchText(release + '/SHASUMS256.txt'),
    fetchText(source + '/LICENSE'),
    readFile(path.join(tsDir, 'LICENSE.txt'), 'utf8'),
    readFile(path.join(tsDir, 'ThirdPartyNoticeText.txt'), 'utf8'),
    readFile(path.join(esbuildDir, 'LICENSE.md'), 'utf8')
  ]);
  const expected = /^([a-f0-9]{64})\s+\*?win-x64\/node\.exe\s*$/m.exec(sums)?.[1];
  if (!expected || expected !== digest(runtime)) {
    throw new Error(`The running Node.js binary does not match the official ${nodeVersion} Windows x64 release.`);
  }

  const bundle = await build({
    absWorkingDir: root,
    entryPoints: ['scripts/desktop-bridge.mjs'],
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'cjs',
    charset: 'utf8',
    minifyWhitespace: true,
    legalComments: 'inline',
    write: false
  });
  const notices = [
    'Runes Desktop — third-party notices',
    `Node.js ${nodeVersion}\n${source}/LICENSE\n\n${nodeLicense}`,
    `TypeScript ${require('typescript/package.json').version}\n\n${tsLicense}\n\n${tsNotices}`,
    `esbuild ${require('esbuild/package.json').version}\n\n${esbuildLicense}`
  ].join('\n\n' + '='.repeat(70) + '\n\n');
  await mkdir(destination, { recursive: true });
  await Promise.all([
    pack('node.exe', runtime),
    pack('bridge.cjs', bundle.outputFiles[0].contents),
    pack('THIRD-PARTY-NOTICES.txt', Buffer.from(notices + '\n'))
  ]);
}

prepare().catch((error) => {
  console.error(`Runes desktop preparation failed: ${error.message}`);
  process.exitCode = 1;
});
