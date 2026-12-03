import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { project } from './helpers.mjs';

const script = fileURLToPath(new URL('../.github/scripts/release-notes.mjs', import.meta.url));
const url = 'https://github.com/example/Runes';

async function repository(t) {
  const dir = await project(t, {});
  const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
    GIT_AUTHOR_NAME: 'Fixture', GIT_COMMITTER_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'fixture@example.test', GIT_COMMITTER_EMAIL: 'fixture@example.test' };
  const opts = { cwd: dir, encoding: 'utf8', env, windowsHide: true };
  const git = (...args) => execFileSync('git', args, opts).trim();
  git('init', '-q', '-b', 'main');
  const commit = subject => { git('commit', '--allow-empty', '-qm', subject); return git('rev-parse', 'HEAD'); };
  const notes = (head, tags = []) => {
    const dest = path.join(dir, 'notes.md');
    execFileSync(process.execPath, [script, head, 'example/Runes', dest], { ...opts, input: tags.join('\n') });
    return readFileSync(dest, 'utf8');
  };
  return { git, commit, notes, opts };
}

test('uses published ancestors by graph distance and peels annotated tags regardless of list/build order', async t => {
  const { git, commit, notes } = await repository(t);
  const first = commit('initial'), legacy = 'main-80-' + first.slice(0, 8);
  git('tag', legacy);
  const release = commit('old release'), base = 'v0.2.0-rc.1+nightly.build.3';
  git('tag', '-a', '-m', 'published', base);
  git('branch', 'other', first);
  const fix = commit('fix(ui): Restore playback');
  git('tag', 'v0.2.0+build.4'); // Draft or failed release omitted by the caller.
  git('tag', 'unrelated');
  git('tag', 'v0.2.0-01+build.55'); // Invalid SemVer prerelease.
  git('tag', 'main-90-00000000'); // The tag suffix does not match its target.
  const head = commit('feat!: Change the preview format');
  git('tag', 'v0.3.0+build.5'); // A rerun of this release must use the previous range.
  commit('future'); git('tag', 'v0.4.0+build.99');
  git('switch', '-q', 'other'); commit('other branch'); git('tag', 'v1.0.0+build.120');
  const tags = [legacy, base, 'v1.0.0+build.120', 'v0.3.0+build.5', 'v0.4.0+build.99', 'unrelated', 'v0.2.0-01+build.55', 'main-90-00000000'];
  const body = notes(head, tags);
  assert.equal(body, notes(head, tags.reverse()));
  assert.ok(body.includes(url + '/compare/' + encodeURIComponent(base) + '...' + head));
  assert.ok(body.includes('### Breaking changes\n\n- Change the preview format'));
  assert.ok(body.includes('### Fixes\n\n- ui — Restore playback'));
  assert.ok(body.includes(url + '/commit/' + fix)); assert.ok(body.includes(url + '/commit/' + head));
  assert.ok(!body.includes('/commit/' + release)); assert.ok(!body.includes('future'));
  assert.ok(notes(fix, [legacy]).includes('/compare/' + legacy + '...' + fix));
});

test('summarizes a PR merge once, links squash PRs, and keeps untrusted titles inert', async t => {
  const { git, commit, notes } = await repository(t);
  const base = commit('initial'); git('tag', 'v1.0.0+build.1');
  git('switch', '-qc', 'topic'); commit('branch implementation detail');
  git('switch', '-q', 'main'); commit('Update guides (#16)');
  git('merge', '-q', '--no-ff', 'topic', '-m', 'Merge pull request #21 from example/topic', '-m', 'feat: Publish waveform previews');
  const merge = git('rev-parse', 'HEAD');
  commit('1. Adjust the playback label');
  const head = commit('fix: [fake](https://example.invalid) ' + String.fromCharCode(96) + ' @team <img> \u202e');
  const body = notes(head, ['v1.0.0+build.1']);
  assert.ok(body.includes('Publish waveform previews ([#21](' + url + '/pull/21)'));
  assert.ok(body.includes(url + '/commit/' + merge));
  assert.ok(body.includes('Update guides ([#16](' + url + '/pull/16)'));
  assert.ok(body.includes('- ` 1. Adjust the playback label ` (['));
  assert.ok(!body.includes('branch implementation detail')); assert.ok(!body.includes('\u202e')); assert.ok(!body.includes('/commit/' + base));
  const hostile = body.split('\n').find(line => line.includes('example.invalid'));
  assert.ok(hostile.startsWith('- ' + String.fromCharCode(96).repeat(2) + ' '));
  assert.ok(hostile.includes(' ' + String.fromCharCode(96).repeat(2) + ' (['));
});

test('prefers first-parent ties but can select a closer published release through a merge', async t => {
  const { git, commit, notes } = await repository(t);
  const base = commit('initial'); git('branch', 'feature', base);
  const main = commit('main release'); git('tag', 'v1.0.0+build.1');
  git('switch', '-q', 'feature'); commit('feature release'); git('tag', 'v1.0.0+build.9');
  git('switch', '-q', 'main'); git('merge', '-q', '--no-ff', 'feature', '-m', 'Merge feature');
  const tags = ['v1.0.0+build.9', 'v1.0.0+build.1'];
  assert.ok(notes(git('rev-parse', 'HEAD'), tags).includes('/compare/v1.0.0%2Bbuild.1...'));
  git('switch', '-qc', 'other-main', main);
  commit('later on main');
  git('merge', '-q', '--no-ff', 'feature', '-m', 'Merge feature later');
  assert.ok(notes(git('rev-parse', 'HEAD'), tags).includes('/compare/v1.0.0%2Bbuild.9...'));
});

test('caps large first releases while retaining complete history and meaningful single-group headings', async t => {
  const { git, notes, opts } = await repository(t);
  let input = '';
  for (let i = 1; i <= 83; i++) {
    const message = 'feat: Item ' + i;
    input += 'commit refs/heads/main\nmark :' + i + '\ncommitter Fixture <fixture@example.test> ' + (1700000000 + i) + ' +0000\ndata ' +
      Buffer.byteLength(message) + '\n' + message + '\n' + (i > 1 ? 'from :' + (i - 1) + '\n' : '') + '\n';
  }
  execFileSync('git', ['fast-import', '--quiet'], { ...opts, input: input + 'done\n' });
  const head = git('rev-parse', 'main'), body = notes(head);
  assert.ok(body.includes('**Runes.exe**')); assert.ok(body.includes('### Features\n'));
  assert.equal(body.split('\n').filter(line => line.startsWith('- ')).length, 75);
  assert.ok(body.includes('Item 83')); assert.ok(!body.includes('Item 1 ('));
  assert.ok(body.includes('Showing the latest 75 entries')); assert.ok(body.includes('/commits/' + head));
});
