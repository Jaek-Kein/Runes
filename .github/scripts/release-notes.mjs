import { execFileSync, spawn } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';

const MAX_ENTRIES = 75;
const fullHash = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const legacy = /^main-([1-9]\d*)-([a-f0-9]{7,64})$/;
const version = /^v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?\+(?:[0-9A-Za-z-]+\.)*build\.([1-9]\d*)$/;

async function* gitLines(args) {
  const child = spawn('git', args, { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true });
  const done = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', resolve);
  });
  // A spawn failure may arrive before readline has closed stdout.
  done.catch(() => {});
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  try {
    for await (const line of lines) yield line;
    if (await done !== 0) throw new Error('Git failed while reading release history.');
  } finally {
    lines.close();
    child.kill();
    await done;
  }
}

function tagInfo(tag) {
  const old = legacy.exec(tag);
  if (old) return { tag, build: BigInt(old[1]), prefix: old[2] };
  const current = version.exec(tag);
  if (current && !current[1]?.split('.').some(id => /^0\d+$/.test(id))) {
    return { tag, build: BigInt(current[2]) };
  }
}

async function publishedCommits() {
  const eligible = [];
  const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const line of input) {
    const found = tagInfo(line.trim());
    if (found) eligible.push(found);
  }
  const commits = new Map();
  if (!eligible.length) return commits;
  // Batch on stdin (not command-line arguments). Peel annotated and lightweight tags alike.
  const inputRefs = eligible.map(({ tag }) => 'refs/tags/' + tag + '^{commit}').join('\n') + '\n';
  const result = execFileSync('git', ['cat-file', '--batch-check=%(objectname)'], {
    input: inputRefs, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024,
  }).trimEnd().split(/\r?\n/);
  for (const [i, info] of eligible.entries()) {
    const sha = result[i];
    if (!fullHash.test(sha)) throw new Error('Published release tag is missing from the checkout: ' + info.tag);
    if (info.prefix && !sha.startsWith(info.prefix)) continue;
    const previous = commits.get(sha);
    if (!previous || info.build > previous.build || (info.build === previous.build && info.tag > previous.tag)) {
      commits.set(sha, info);
    }
  }
  return commits;
}

async function nearestRelease(head, published) {
  published.delete(head); // A rerun can see its own release or a second tag on the same commit.
  if (!published.size) return;
  // Topological order visits children before their parents, even with skewed commit dates.
  // Rank by parent-edge distance, preferring first-parent ancestry when distances tie.
  const pending = new Map([[head, { depth: 0, sides: 0 }]]);
  let best;
  for await (const line of gitLines(['rev-list', '--topo-order', '--parents', head])) {
    const [sha, ...parents] = line.split(' ');
    const route = pending.get(sha);
    if (!route) continue;
    pending.delete(sha);
    const release = published.get(sha);
    if (release && (!best || route.depth < best.depth || (route.depth === best.depth && route.sides < best.sides))) {
      best = { ...route, sha, tag: release.tag };
    }
    if (!best || route.depth < best.depth) {
      for (const [i, p] of parents.entries()) {
        const depth = route.depth + 1, sides = route.sides + Number(i !== 0), prev = pending.get(p);
        if (!prev || depth < prev.depth || (depth === prev.depth && sides < prev.sides)) pending.set(p, { depth, sides });
      }
    }
    if (pending.size === 0) break;
  }
  return best;
}

function clean(value) {
  return Array.from(value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/gu, ' ').trim()).slice(0, 180).join('');
}

function markdownText(value) {
  // Keep ordinary prose readable. For subjects with markup, mentions or links, a
  // fenced inline code span disables GitHub Markdown and mention autolinking.
  if (!/[\\@#*_~\x60<>&|\[\]]|:\/\/|\bwww\.|^[-+=!]|^\d+[.)]\s/i.test(value)) return value;
  const ticks = String.fromCharCode(96);
  const fence = ticks.repeat(1 + Math.max(0, ...Array.from(value.matchAll(/\x60+/g), m => m[0].length)));
  return fence + ' ' + value + ' ' + fence;
}

const groups = new Map([
  ['feat', 'Features'], ['fix', 'Fixes'], ['perf', 'Performance'], ['docs', 'Documentation'],
  ['refactor', 'Maintenance'], ['test', 'Maintenance'], ['build', 'Maintenance'], ['ci', 'Maintenance'],
  ['chore', 'Maintenance'], ['style', 'Maintenance'], ['revert', 'Reverts'],
]);

async function changes(range, baseUrl) {
  const sections = new Map();
  let omitted = false, count = 0;
  // First-parent summarizes each merged PR once; the comparison links the complete range.
  for await (const line of gitLines(['log', '--first-parent', '--no-notes', '--no-show-signature',
    '--format=%H%x09%P%x09%s', '--max-count=' + (MAX_ENTRIES + 1), range, '--'])) {
    if (count === MAX_ENTRIES) { omitted = true; break; }
    const [sha, parents, ...subject] = line.split('\t');
    let title = subject.join(' ').trim(), pr;
    const merge = /^Merge pull request #([1-9]\d*) from\b/i.exec(title);
    if (merge && parents.includes(' ')) {
      pr = merge[1];
      title = 'Merge pull request';
      for await (const body of gitLines(['log', '-1', '--no-notes', '--no-show-signature', '--format=%b', sha, '--'])) {
        const first = clean(body);
        if (first) { if (!/^(?:signed-off-by|co-authored-by):/i.test(first)) title = first; break; }
      }
    } else {
      const squash = /\s+\(#([1-9]\d*)\)$/.exec(title);
      if (squash) { pr = squash[1]; title = title.slice(0, squash.index); }
    }
    const conventional = /^([a-z]+)(?:\(([^()]+)\))?(!)?:\s+(.+)$/i.exec(title);
    const group = conventional?.[3] ? 'Breaking changes' : groups.get(conventional?.[1]?.toLowerCase()) ?? 'Other changes';
    if (conventional && group !== 'Other changes') {
      title = (conventional[2] ? conventional[2] + ' — ' : '') + conventional[4];
    }
    const commit = '[' + sha.slice(0, 8) + '](' + baseUrl + '/commit/' + sha + ')';
    const links = pr ? '[#' + pr + '](' + baseUrl + '/pull/' + pr + ') · ' + commit : commit;
    if (!sections.has(group)) sections.set(group, []);
    sections.get(group).push('- ' + markdownText(clean(title) || 'Untitled commit') + ' (' + links + ')');
    count++;
  }
  return { sections, omitted };
}

async function main() {
  const [head, slug, destination, ...extra] = process.argv.slice(2);
  if (!fullHash.test(head ?? '') || !/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(slug ?? '') ||
      /^\.\.?$/.test(slug?.split('/')[1] ?? '') || !destination || extra.length) {
    throw new Error('Usage: release-notes.mjs <full-head-sha> <owner/repo> <destination-notes-file>');
  }
  const baseUrl = 'https://github.com/' + slug;
  const baseline = await nearestRelease(head, await publishedCommits());
  const range = baseline ? baseline.sha + '..' + head : head;
  const { sections, omitted } = await changes(range, baseUrl);
  const out = ['Download **Runes.exe** from the assets below to run the Windows x64 desktop app.', '', '## Changes', ''];
  for (const group of ['Breaking changes', 'Features', 'Fixes', 'Performance', 'Documentation', 'Maintenance', 'Reverts', 'Other changes']) {
    const rows = sections.get(group);
    if (!rows) continue;
    if (sections.size > 1 || group !== 'Other changes') out.push('### ' + group, '');
    out.push(...rows, '');
  }
  if (!sections.size) out.push('No first-parent changes in this release.', '');
  if (omitted) out.push('Showing the latest ' + MAX_ENTRIES + ' entries. The full history is linked below.', '');
  const history = baseline
    ? '[Full comparison from ' + baseline.tag + '](' + baseUrl + '/compare/' + encodeURIComponent(baseline.tag) + '...' + head + ')'
    : '[Full commit history](' + baseUrl + '/commits/' + head + ')';
  const license = '[Project license](' + baseUrl + '/blob/' + head + '/LICENSE)';
  out.push(history + ' · [Release commit ' + head.slice(0, 8) + '](' + baseUrl + '/commit/' + head + ') · ' + license, '');
  await writeFile(destination, out.join('\n'), 'utf8');
  console.log('Generated release notes for ' + head.slice(0, 8) + (baseline ? ' since ' + baseline.tag : ' from the initial commit') + '.');
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
