import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export async function project(t, files) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'runes-test-'));
  t.after(async () => {
    assert.equal(path.dirname(root), os.tmpdir());
    assert.ok(path.basename(root).startsWith('runes-test-'));
    // Windows can briefly retain WebView profile and executable handles after exit.
    await rm(root, { recursive: true, force: true, maxRetries: 12, retryDelay: 100 });
  });
  for (const [name, content] of Object.entries(files)) {
    const target = path.resolve(root, name);
    assert.ok(target.startsWith(`${root}${path.sep}`));
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, content, 'utf8');
  }
  return root;
}

// The CLI opportunistically registers its current chat. Keep subprocesses (and
// native viewer children) in the test profile when this suite runs inside Codex.
export async function isolateCodex(t) {
  const scratch = await project(t, {});
  const overrides = {
    CODEX_HOME: path.join(scratch, 'codex'),
    RUNES_STATE_DIR: path.join(scratch, 'runes'),
    RUNES_CODEX_BIN: path.join(scratch, 'unavailable-codex'),
  };
  const keys = new Set([...Object.keys(process.env).filter(key => /^(CODEX_|OPENAI_)/i.test(key)), ...Object.keys(overrides)]);
  const previous = new Map([...keys].map(key => [key, process.env[key]]));
  for (const key of keys) delete process.env[key];
  Object.assign(process.env, overrides);
  t.after(() => {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

export const mark = (name, id = `test.${name}`, role = 'func') => `// # £${name}.${role} id=${id}\nexport function ${name}() { return 1; }\n`;
