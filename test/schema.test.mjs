import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import Ajv from 'ajv';
import { scanProject, validateConfig } from '../dist/index.js';
import { mark, project } from './helpers.mjs';

const load = async name => JSON.parse(await readFile(new URL(`../schemas/${name}.schema.json`, import.meta.url), 'utf8'));

test('valid and failing inventories conform to the published output schema', async t => {
  const validate = new Ajv({ allErrors: true }).compile(await load('scan-result'));
  const valid = await project(t, { 'a.ts': mark('a') });
  const invalid = await project(t, { 'a.ts': `${mark('a', 'shared')}${mark('b', 'shared')}`, 'b.ts': 'const bad = ;' });
  const empty = await project(t, {});
  for (const root of [valid, invalid, empty]) {
    const result = await scanProject(root);
    assert.ok(validate(result), JSON.stringify(validate.errors));
  }
});

test('configuration schema and runtime agree on structural constraints', async () => {
  const validate = new Ajv({ allErrors: true }).compile(await load('config'));
  const cases = [
    { version: 1 }, { version: 1, include: ['src'], exclude: ['src/generated'] },
    { $schema: './schema.json', version: 1, include: [] },
    { version: 2 }, { version: 1, typo: true }, { version: 1, include: '**/*.ts' },
    { version: 1, include: ['**/*.ts'] }, { version: 1, include: [''] },
    { version: 1, include: ['   '] }, { version: 1, $schema: 42 },
  ];
  for (const value of cases) {
    let accepted = true;
    try { validateConfig(value); } catch { accepted = false; }
    assert.equal(validate(value), accepted, JSON.stringify(value));
  }
});
