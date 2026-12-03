import assert from 'node:assert/strict';
import { symlink } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { scanProject, validateConfig } from '../dist/index.js';
import { mark, project } from './helpers.mjs';

test('detects duplicate IDs across files and features at both locations', async t => {
  const root = await project(t, { 'a.ts': mark('first', 'shared'), 'b.ts': mark('second', 'shared') });
  const result = await scanProject(root);
  assert.equal(result.nodes.length, 2);
  assert.equal(result.diagnostics.filter(item => item.code === 'RUNES011').length, 2);
  assert.match(result.diagnostics[0].message, /b.ts:1/);
});

test('detects duplicate IDs within one file', async t => {
  const root = await project(t, { 'a.ts': `${mark('first', 'shared')}${mark('second', 'shared')}` });
  const result = await scanProject(root);
  assert.equal(result.diagnostics.filter(item => item.code === 'RUNES011').length, 2);
});

test('respects include/exclude, deduplicates overlapping includes, and normalizes paths', async t => {
  const root = await project(t, {
    'runes.config.json': JSON.stringify({ version: 1, include: ['src', 'src/a.ts'], exclude: ['src/generated'] }),
    'src/a.ts': mark('a'), 'src/nested/b.tsx': mark('b'),
    'src/generated/c.ts': mark('c'), 'outside.ts': mark('outside'),
  });
  const result = await scanProject(root);
  assert.deepEqual(result.files, ['src/a.ts', 'src/nested/b.tsx']);
  assert.deepEqual(result.diagnostics, []);
  assert.deepEqual(await scanProject(root), result);
});

test('scans JS/TS variants while skipping generated files, declarations and dependencies', async t => {
  const files = Object.fromEntries(['js', 'jsx', 'mjs', 'cjs', 'ts', 'tsx', 'mts', 'cts'].map((ext, index) => [`source${index}.${ext}`, mark(`source${index}`)]));
  Object.assign(files, {
    'node_modules/a.js': mark('dependency'), 'dist/a.js': mark('output'),
    '.agents/skills/a.ts': mark('skill'), 'types.d.ts': 'invalid source', 'types.d.mts': 'invalid source', 'types.d.cts': 'invalid source',
  });
  const root = await project(t, files);
  const result = await scanProject(root);
  assert.equal(result.files.length, 8);
  assert.equal(result.nodes.length, 8);
  assert.deepEqual(result.diagnostics, []);
});

test('explicit includes cannot bypass dependency directory exclusions', async t => {
  const root = await project(t, {
    'runes.config.json': JSON.stringify({ version: 1, include: ['node_modules/lib/src/a.ts'] }),
    'node_modules/lib/src/a.ts': mark('dependency'),
  });
  const result = await scanProject(root);
  assert.deepEqual(result.files, []);
  assert.equal(result.diagnostics[0].code, 'RUNES012');
});

test('skips linked directories, including intermediate include components', async t => {
  const root = await project(t, { 'actual/a.ts': mark('a') });
  try { await symlink(path.join(root, 'actual'), path.join(root, 'linked'), 'junction'); }
  catch (error) { if (['EPERM', 'EACCES'].includes(error.code)) { t.skip('Symlinks unavailable on this host'); return; } throw error; }
  const all = await scanProject(root);
  assert.deepEqual(all.files, ['actual/a.ts']);
  const { writeFile } = await import('node:fs/promises');
  await writeFile(path.join(root, 'runes.config.json'), JSON.stringify({ version: 1, include: ['linked/a.ts'] }));
  const direct = await scanProject(root);
  assert.deepEqual(direct.files, []);
});

test('warns when scan is empty or marker-free', async t => {
  const empty = await project(t, {});
  assert.equal((await scanProject(empty)).diagnostics[0].code, 'RUNES012');
  const plain = await project(t, { 'a.ts': 'export const a = 1;' });
  assert.equal((await scanProject(plain)).diagnostics[0].code, 'RUNES013');
});

test('validates config version, keys, paths, and missing includes', async t => {
  for (const invalid of [null, [], {}, { version: 2 }, { version: 1, typo: true }, { version: 1, include: 'src' }, { version: 1, exclude: ['**/generated'] }]) {
    assert.throws(() => validateConfig(invalid));
  }
  for (const include of ['../outside', path.resolve('outside'), 'missing']) {
    const root = await project(t, { 'runes.config.json': JSON.stringify({ version: 1, include: [include] }) });
    await assert.rejects(scanProject(root));
  }
  const root = await project(t, { 'runes.config.json': '{broken json' });
  await assert.rejects(scanProject(root));
  await assert.rejects(scanProject(root, { config: 'missing.json' }));
});

test('supports an explicitly selected config and UTF-8 BOM', async t => {
  const root = await project(t, { 'custom.json': '\uFEFF' + JSON.stringify({ version: 1, include: ['src'] }), 'src/a.ts': mark('a') });
  const result = await scanProject(root, { config: 'custom.json' });
  assert.deepEqual(result.diagnostics, []);
  assert.equal(result.nodes.length, 1);
});
