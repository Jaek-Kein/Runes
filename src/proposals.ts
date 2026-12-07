import { randomUUID } from 'node:crypto';
import { link, lstat, mkdir, open, readdir, readFile, unlink } from 'node:fs/promises';
import path from 'node:path';
import { declarationRemains, retainedSites, type FlowGraph, type GraphEdge } from './graph.js';
import { MARKER_ROLES, type MarkerRole } from './types.js';

const edgeKinds = ['call', 'render', 'event', 'request', 'read', 'write'] as const;
const statuses = ['open', 'in-progress', 'submitted', 'accepted', 'rejected'] as const;
const slug = /^[A-Za-z0-9][A-Za-z0-9._:/-]*$/;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export type ProposalStatus = (typeof statuses)[number];
export type Change =
  | { op: 'add-node'; id: string; role: MarkerRole; name?: string }
  | { op: 'remove-node'; id: string; role: MarkerRole; name: string; file: string }
  | { op: 'insert-step'; source: string; target: string; via: string; kind: 'call' | 'request'; site: { file: string; line: number; column: number; anchor: string } }
  | { op: 'add-edge'; source: string; target: string; kind: GraphEdge['kind'] }
  | { op: 'remove-edge'; source: string; target: string; kind: GraphEdge['kind'];
      site?: { file: string; line: number; column: number; anchor?: string }; retained?: { before: number; hash: string } };

export interface Verification {
  state: 'matched' | 'partial' | 'unmatched' | 'blocked';
  checks: { met: boolean; detail: string }[];
}

interface Intent {
  title: string;
  description: string;
  feature?: string;
  changes: Change[];
}

interface HistoryEntry {
  at: string;
  actor: string;
  status: ProposalStatus;
  note?: string;
  verification?: Verification['state'];
}

export interface Proposal extends Intent {
  id: string;
  status: ProposalStatus;
  createdAt: string;
  updatedAt: string;
  verification: Verification;
  history: HistoryEntry[];
  delivery?: Delivery;
}

export interface Delivery {
  status: 'pending' | 'uncertain' | 'queued';
  threadId: string;
  at: string;
  receipt?: string;
}

export class ProposalError extends Error {
  constructor(message: string, readonly statusCode: 400 | 404 | 409 | 503 = 400) { super(message); }
}

function record(input: unknown, allowed: string[]): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new ProposalError('Expected a JSON object.');
  for (const key of Object.keys(input)) {
    if (!allowed.includes(key)) throw new ProposalError(`Unknown field: ${key}.`);
  }
  return input as Record<string, unknown>;
}

function field(value: unknown, name: string, max = 512): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max || value.includes('\0')) {
    throw new ProposalError(`${name} must be a nonempty string of up to ${max} characters.`);
  }
  return value.trim();
}

function oneOf<T extends string>(value: unknown, choices: readonly T[], name: string): T {
  if (!choices.includes(value as T)) throw new ProposalError(`${name} must be one of: ${choices.join(', ')}.`);
  return value as T;
}

function slugField(value: unknown, name: string): string {
  const result = field(value, name);
  if (!slug.test(result)) throw new ProposalError(`Invalid ${name}: expected a marker slug.`);
  return result;
}

function parseChange(input: unknown): Change {
  if (input && typeof input === 'object' && 'op' in input && input.op === 'remove-node') {
    const { id, role, name, file } = record(input, ['op', 'id', 'role', 'name', 'file']);
    return { op: 'remove-node', id: slugField(id, 'id'), role: oneOf(role, MARKER_ROLES, 'role'),
      name: field(name, 'name'), file: field(file, 'file', 4096) };
  }
  if (input && typeof input === 'object' && 'op' in input && input.op === 'remove-edge' && 'site' in input) {
    const change = record(input, ['op', 'source', 'target', 'kind', 'site', 'retained']);
    const { file, line, column, anchor } = record(change.site, ['file', 'line', 'column', 'anchor']);
    if (typeof line !== 'number' || !Number.isSafeInteger(line) || line < 1 ||
        typeof column !== 'number' || !Number.isSafeInteger(column) || column < 1 ||
        (anchor !== undefined && (typeof anchor !== 'string' || !/^[a-f0-9]{64}$/.test(anchor)))) throw new ProposalError('Invalid edge site.');
    const result: Extract<Change, {op: 'remove-edge'}> = { op: 'remove-edge', source: field(change.source, 'source', 4096),
      target: field(change.target, 'target', 4096), kind: oneOf(change.kind, edgeKinds, 'kind'),
      site: { file: field(file, 'file', 4096), line, column, ...(anchor && { anchor }) } };
    if (change.retained !== undefined) {
      const { before, hash } = record(change.retained, ['before', 'hash']);
      if (typeof before !== 'number' || !Number.isSafeInteger(before) || before < 0 ||
        typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash)) throw new ProposalError('Invalid retained sites.');
      result.retained = { before, hash };
    }
    return result;
  }
  if (input && typeof input === 'object' && 'op' in input && input.op === 'insert-step') {
    const change = record(input, ['op', 'source', 'target', 'via', 'kind', 'site']);
    const { file, line, column, anchor } = record(change.site, ['file', 'line', 'column', 'anchor']);
    if (typeof line !== 'number' || !Number.isSafeInteger(line) || line < 1 ||
        typeof column !== 'number' || !Number.isSafeInteger(column) || column < 1 ||
        typeof anchor !== 'string' || !/^[a-f0-9]{64}$/.test(anchor)) throw new ProposalError('Invalid call site.');
    const kind = oneOf(change.kind, ['call', 'request'] as const, 'kind');
    const target = kind === 'request' ? field(change.target, 'target', 4096) : slugField(change.target, 'target');
    const source = slugField(change.source, 'source'), via = slugField(change.via, 'via');
    if (source === via || target === via) throw new ProposalError('Choose an intermediate node distinct from both ends.');
    return { op: 'insert-step', kind, source, target, via,
      site: { file: field(file, 'file', 4096), line, column, anchor } };
  }
  if (input && typeof input === 'object' && 'op' in input && input.op === 'add-node') {
    const { id, role, name } = record(input, ['op', 'id', 'role', 'name']);
    return { op: 'add-node', id: slugField(id, 'id'), role: oneOf(role, MARKER_ROLES, 'role'),
      ...(name === undefined ? {} : { name: field(name, 'name') }) };
  }
  const { op, source, target, kind } = record(input, ['op', 'source', 'target', 'kind']);
  return { op: oneOf(op, ['add-edge', 'remove-edge'] as const, 'op'), source: field(source, 'source', 4096),
    target: field(target, 'target', 4096), kind: oneOf(kind, edgeKinds, 'kind') };
}

function parseIntent(input: unknown): Intent {
  const { title, description, feature, changes } = record(input, ['title', 'description', 'feature', 'changes']);
  if (!Array.isArray(changes) || changes.length === 0 || changes.length > 100) {
    throw new ProposalError('A proposal needs between 1 and 100 changes.');
  }
  const parsed = changes.map(parseChange);
  const expectations = new Set<string>();
  for (const change of parsed) {
    const key = JSON.stringify('id' in change ? [change.id] : change.op === 'insert-step'
      ? [change.source, change.site.anchor] : [change.source, change.kind, change.target]);
    if (expectations.has(key)) throw new ProposalError('Each node or relationship can have only one requested change.');
    expectations.add(key);
  }
  return { title: field(title, 'title', 240), description: description === undefined || description === '' ? '' : field(description, 'description', 10000),
    ...(feature === undefined || feature === '' ? {} : { feature: slugField(feature, 'feature') }), changes: parsed };
}

function validateReferences(intent: Intent, graph: FlowGraph) {
  const existing = new Map(graph.nodes.map(node => [node.id, node]));
  const added = new Set(intent.changes.flatMap(change => change.op === 'add-node' ? [change.id] : []));
  const removed = new Set(intent.changes.flatMap(change => change.op === 'remove-node' ? [change.id] : []));
  for (const change of intent.changes) {
    if (change.op === 'add-node') continue;
    if (change.op === 'remove-node') {
      const node = existing.get(change.id);
      if (node?.identity !== 'explicit' || node.name !== change.name || node.role !== change.role || node.file !== change.file)
        throw new ProposalError('The selected declaration changed. Refresh the map and select it again.', 409);
      continue;
    }
    for (const id of change.op === 'insert-step' ? [change.source, change.via, change.target] : [change.source, change.target]) {
      if (!existing.has(id) && !added.has(id)) throw new ProposalError(`Unknown node "${id}". Include a node addition for the new declaration.`);
      if (existing.get(id)?.identity === 'location') throw new ProposalError(`Assign a durable marker ID to "${id}" before proposing changes.`);
      if (removed.has(id)) throw new ProposalError('A removed declaration cannot be an endpoint of a separate relationship change.');
    }
    if (change.op === 'insert-step' && !graph.edges.some(e => e.kind === change.kind && e.certainty === 'verified'
      && e.source === change.source && e.target === change.target && e.callSite === change.site.anchor
      && e.file === change.site.file && e.range.start.line === change.site.line && e.range.start.column === change.site.column))
      throw new ProposalError('The selected call site changed. Refresh the map and select it again.', 409);
    if (change.op === 'remove-edge' && change.site) {
      const site = change.site;
      const peers = matchingEdges(graph, change);
      const index = peers.findIndex(e => e.file === site.file && e.range.start.line === site.line &&
        e.range.start.column === site.column && (!site.anchor || e.callSite === site.anchor));
      const source = existing.get(change.source);
      const hash = index >= 0 && source && retainedSites(graph, source, peers.slice(0, index), peers.slice(index + 1));
      if (!hash) throw new ProposalError('The selected connection changed. Refresh the map and select it again.', 409);
      change.retained = { before: index, hash };
    }
  }
}

function matchingEdges(graph: FlowGraph, change: {source: string; target: string; kind: GraphEdge['kind']}) {
  return graph.edges.filter(e => e.source === change.source && e.target === change.target && e.kind === change.kind)
    .sort((a, b) => a.range.start.offset - b.range.start.offset);
}

// # £verifyChanges.func id=runes.verify-proposal feature=collaboration
export function verifyChanges(changes: Change[], graph: FlowGraph): Verification {
  const error = graph.diagnostics.find(item => item.severity === 'error');
  if (error) return { state: 'blocked', checks: changes.map(() => ({ met: false,
    detail: `Source analysis is blocked by ${error.code} in ${error.file}: ${error.message}` })) };
  const nodes = new Map(graph.nodes.map(node => [node.id, node]));
  const checks = changes.map(change => {
    if (change.op === 'remove-node') {
      if (nodes.has(change.id)) return { met: false, detail: `Declaration "${change.id}" is still in the graph.` };
      const remains = declarationRemains(graph, change.file, change.name);
      const met = remains === false && !graph.diagnostics.some(d => d.file === change.file);
      return { met, detail: met ? `Removed "${change.id}" and its declaration in ${change.file}.` :
        `Could not confirm removal of the declaration "${change.name}" in ${change.file}.` };
    }
    if (change.op === 'add-node') {
      const node = nodes.get(change.id);
      const met = node?.identity === 'explicit' && node.role === change.role && (!change.name || node.name === change.name);
      return { met, detail: met ? `Found ${node.name} (${node.role}) in ${node.file}.` : `Expected ${change.role} declaration "${change.id}"${change.name ? ` named ${change.name}` : ''}.` };
    }
    if (change.op === 'insert-step') {
      const routed = graph.edges.find(e => e.kind === 'call' && e.certainty === 'verified' &&
        e.source === change.source && e.target === change.via && e.callSite === change.site.anchor);
      const toTarget = graph.edges.filter(e => e.kind === change.kind && e.certainty === 'verified' && e.target === change.target);
      const onward = toTarget.find(e => e.source === change.via);
      const loc = `${change.site.file}:${change.site.line}:${change.site.column}`;
      if (!routed) return { met: false, detail: `Could not verify a call to "${change.via}" at the selected site originally at ${loc}.` };
      if (routed.callEndOffset === undefined || toTarget.some(e => e.source === change.source &&
        e.file === routed.file && e.range.start.offset >= routed.range.start.offset && e.range.start.offset < routed.callEndOffset!))
        return { met: false, detail: `Cannot verify that the intermediate call replaced the direct call at ${loc}.` };
      if (!onward) return { met: false, detail: `The selected call now reaches "${change.via}", but its ${change.kind} to "${change.target}" is unverified.` };
      return { met: true, detail: `Verified the routed call at ${routed.file}:${routed.range.start.line} and the onward ${change.kind} at ${onward.file}:${onward.range.start.line}.` };
    }
    const source = nodes.get(change.source);
    const target = nodes.get(change.target);
    // A literal endpoint is derived from its call sites. Removing its last
    // request also removes that endpoint from the new graph.
    const removedEndpoint = change.op === 'remove-edge' && change.kind === 'request' && change.target.startsWith('endpoint:') && change.target.includes(' ');
    if (!source || (!target && !removedEndpoint)) return { met: false, detail: `Cannot check relationship: missing node "${source ? change.target : change.source}".` };
    const candidates = matchingEdges(graph, change);
    if (change.op === 'remove-edge' && change.site) {
      const baseline = change.retained;
      const met = Boolean(baseline && !graph.diagnostics.some(d => d.file === source.file || d.file === target?.file) &&
        retainedSites(graph, source, candidates.slice(0, baseline.before), candidates.slice(baseline.before)) === baseline.hash);
      return { met, detail: `${met ? 'Verified removal of' : 'Could not confirm removal of'} the selected ${change.kind} at ${change.site.file}:${change.site.line}:${change.site.column} with the other sites retained.` };
    }
    const verified = candidates.find(edge => edge.certainty === 'verified');
    if (verified) return { met: change.op === 'add-edge', detail: `Found ${change.kind} in ${verified.file}:${verified.range.start.line}.` };
    if (candidates.length) return { met: false, detail: 'Only inferred evidence is available for this relationship.' };
    if (change.op === 'remove-edge') {
      const warning = graph.diagnostics.find(item => item.file === source.file || item.file === target?.file);
      if (warning) return { met: false, detail: `Removal is inconclusive: ${warning.code} in ${warning.file}.` };
      return { met: true, detail: `No static ${change.kind} edge from "${change.source}" to "${change.target}" remains.` };
    }
    return { met: false, detail: `No verified ${change.kind} edge from "${change.source}" to "${change.target}".` };
  });
  const matched = checks.filter(check => check.met).length;
  return { state: matched === checks.length ? 'matched' : matched ? 'partial' : 'unmatched', checks };
}

function fsCode(error: unknown, code: string) {
  return error instanceof Error && 'code' in error && error.code === code;
}

async function storeDirectory(root: string, create: boolean) {
  let dir = path.resolve(root);
  for (const part of ['.runes', 'proposals']) {
    dir = path.join(dir, part);
    if (create) {
      try { await mkdir(dir); } catch (error) { if (!fsCode(error, 'EEXIST')) throw error; }
    }
    try {
      if (!(await lstat(dir)).isDirectory()) throw new Error(`Proposal storage must be a directory inside the project: ${dir}`);
    } catch (error) {
      if (fsCode(error, 'ENOENT') && !create) return undefined;
      throw error;
    }
  }
  return dir;
}

function entryPath(dir: string, id: string, revision: number) {
  return path.join(dir, `${id}.${String(revision).padStart(8, '0')}.json`);
}

function initialEntryPath(dir: string, id: string, version: number) {
  return version === 1 ? entryPath(dir, id, 0) : path.join(dir, `${id}.00000000.v${version}.json`);
}

// Publish a fully written immutable entry. link() fails atomically when another
// writer already claimed the revision, including writers in other processes.
async function publishRecord(dir: string, destination: string, data: unknown) {
  const temp = path.join(dir, `.${randomUUID()}.tmp`);
  const file = await open(temp, 'wx', 0o600);
  try {
    try {
      await file.writeFile(JSON.stringify(data) + '\n', 'utf8');
      await file.sync();
    } finally { await file.close(); }
    try { await link(temp, destination); }
    catch (error) { if (fsCode(error, 'EEXIST')) return false; throw error; }
    return true;
  } finally { await unlink(temp); }
}

function appendEntry(dir: string, id: string, revision: number, data: unknown) {
  return publishRecord(dir, entryPath(dir, id, revision), data);
}

async function readEntry(file: string) {
  if (!(await lstat(file)).isFile()) throw new Error(`Invalid proposal record: ${file}`);
  return JSON.parse(await readFile(file, 'utf8')) as unknown;
}

function historyEntry(input: unknown): HistoryEntry {
  const entry = record(input, ['at', 'actor', 'status', 'note', 'verification']);
  return { at: field(entry.at, 'at'), actor: field(entry.actor, 'actor', 128), status: oneOf(entry.status, statuses, 'status'),
    ...(entry.note === undefined ? {} : { note: field(entry.note, 'note', 10000) }),
    ...(entry.verification === undefined ? {} : { verification: oneOf(entry.verification, ['matched', 'partial', 'unmatched', 'blocked'] as const, 'verification') }) };
}

function checkId(id: string) {
  if (!uuid.test(id)) throw new ProposalError('Invalid proposal ID.');
}

async function readDelivery(dir: string, id: string): Promise<Delivery | undefined> {
  let input: unknown;
  try { input = await readEntry(path.join(dir, id + '.delivery.json')); }
  catch (error) { if (fsCode(error, 'ENOENT')) return; throw error; }
  try { input = await readEntry(path.join(dir, id + '.delivery-result.json')); }
  catch (error) { if (!fsCode(error, 'ENOENT')) throw error; }
  const row = record(input, ['status', 'threadId', 'at', 'receipt']);
  return {
    status: oneOf(row.status, ['pending', 'uncertain', 'queued'] as const, 'delivery status'),
    threadId: field(row.threadId, 'threadId', 36), at: field(row.at, 'at', 40),
    ...(row.receipt === undefined ? {} : { receipt: field(row.receipt, 'receipt') }),
  };
}

// Reserve before starting an external process. Only the process that wins the
// exclusive link may publish the outcome or release a definitively failed attempt.
export async function writeDelivery(root: string, id: string, delivery: Delivery | null): Promise<boolean> {
  checkId(id);
  const dir = await storeDirectory(root, false);
  if (!dir) throw new ProposalError('Proposal storage was removed.', 404);
  const file = path.join(dir, id + '.delivery.json');
  if (delivery === null) { await unlink(file); return true; }
  // Keep both records immutable. Windows readers can hold the reservation
  // open while the queue acknowledgement is being published.
  if (delivery.status === 'pending') return publishRecord(dir, file, delivery);
  if (!await publishRecord(dir, path.join(dir, id + '.delivery-result.json'), delivery)) {
    throw new ProposalError('A delivery result was already recorded.', 409);
  }
  return true;
}

async function loadProposal(dir: string, id: string, graph: FlowGraph): Promise<Proposal> {
  let initial: unknown;
  for (const version of [1, 2, 3, 4]) {
    try { initial = await readEntry(initialEntryPath(dir, id, version)); break; }
    catch (error) { if (!fsCode(error, 'ENOENT')) throw error; }
  }
  if (initial === undefined) throw new ProposalError(`Proposal not found: ${id}.`, 404);
  const { version, intent, entry } = record(initial, ['version', 'intent', 'entry']);
  if (version !== 1 && version !== 2 && version !== 3 && version !== 4) throw new Error(`Unsupported proposal version for ${id}.`);
  const parsed = parseIntent(intent);
  const first = historyEntry(entry);
  const history = [first];
  for (;;) {
    try { history.push(historyEntry(await readEntry(entryPath(dir, id, history.length)))); }
    catch (error) { if (fsCode(error, 'ENOENT')) break; throw error; }
  }
  const last = history[history.length - 1]!;
  const delivery = await readDelivery(dir, id);
  return { ...parsed, id, createdAt: first.at, updatedAt: last.at, status: last.status, history, verification: verifyChanges(parsed.changes, graph),
    ...(delivery ? { delivery } : {}) };
}

export async function getProposal(root: string, id: string, graph: FlowGraph): Promise<Proposal> {
  checkId(id);
  const dir = await storeDirectory(root, false);
  if (!dir) throw new ProposalError(`Proposal not found: ${id}.`, 404);
  return loadProposal(dir, id, graph);
}

export async function listProposals(root: string, graph: FlowGraph): Promise<Proposal[]> {
  const dir = await storeDirectory(root, false);
  if (!dir) return [];
  const ids = (await readdir(dir)).filter(name => /\.00000000(?:\.v[234])?\.json$/.test(name)).map(name => name.split('.')[0]!).filter(id => uuid.test(id));
  const proposals = await Promise.all(ids.map(id => loadProposal(dir, id, graph)));
  return proposals.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
}

// # £createProposal.func id=runes.create-proposal feature=design
export async function createProposal(root: string, input: unknown, graph: FlowGraph): Promise<Proposal> {
  const intent = parseIntent(input);
  validateReferences(intent, graph);
  const dir = (await storeDirectory(root, true))!;
  const id = randomUUID();
  const entry: HistoryEntry = { at: new Date().toISOString(), actor: 'developer', status: 'open' };
  // Older readers enumerate only formats they can verify.
  const steps = intent.changes.filter(c => c.op === 'insert-step');
  const hasDeletion = intent.changes.some(c => c.op === 'remove-node' || (c.op === 'remove-edge' && c.site));
  const version = hasDeletion ? 4 : steps.some(c => c.kind === 'request') ? 3 : steps.length ? 2 : 1;
  const initialPath = initialEntryPath(dir, id, version);
  if (!await publishRecord(dir, initialPath, { version, intent, entry })) throw new ProposalError('Proposal ID already exists.', 409);
  return loadProposal(dir, id, graph);
}

const transitions: Record<ProposalStatus, ProposalStatus[]> = {
  open: ['in-progress', 'rejected'],
  'in-progress': ['submitted', 'rejected'],
  submitted: ['in-progress', 'accepted', 'rejected'],
  accepted: [], rejected: [],
};

// # £updateProposal.func id=runes.update-proposal feature=collaboration
export async function updateProposal(root: string, id: string, input: unknown, graph: FlowGraph): Promise<Proposal> {
  checkId(id);
  const fields = record(input, ['status', 'actor', 'note']);
  const requested = fields.status === undefined ? undefined : oneOf(fields.status, statuses, 'status');
  const note = fields.note === undefined || fields.note === '' ? undefined : field(fields.note, 'note', 10000);
  const actor = fields.actor === undefined ? 'developer' : field(fields.actor, 'actor', 128);
  if (!requested && !note) throw new ProposalError('Supply a status change or a note.');
  const dir = await storeDirectory(root, false);
  if (!dir) throw new ProposalError(`Proposal not found: ${id}.`, 404);
  for (;;) {
    const current = await loadProposal(dir, id, graph);
    if (requested && !transitions[current.status].includes(requested)) throw new ProposalError(`Cannot move from ${current.status} to ${requested}.`, 409);
    if (requested === 'accepted' && current.verification.state !== 'matched') {
      throw new ProposalError(`Source verification is ${current.verification.state}. Only fully matched proposals can be accepted.`, 409);
    }
    const status = requested ?? current.status;
    const entry: HistoryEntry = { at: new Date().toISOString(), actor, status, ...(note ? { note } : {}),
      ...(requested === 'accepted' || requested === 'submitted' ? { verification: current.verification.state } : {}) };
    if (await appendEntry(dir, id, current.history.length, entry)) return loadProposal(dir, id, graph);
    // A concurrent writer won. Re-evaluate the requested transition against its event.
  }
}
