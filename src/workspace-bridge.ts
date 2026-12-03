import path from 'node:path';
import { createProposal, listProposals, ProposalError, updateProposal } from './proposals.js';

async function main() {
  const [action, root, ...flags] = process.argv.slice(2);
  if (!root || !action || !['snapshot', 'create', 'update', 'sessions', 'send'].includes(action)) throw new Error('Expected a workspace operation and project root.');
  let id: string | undefined;
  let config: string | undefined;
  let exe: string | undefined;
  let codexCwd: string | undefined;
  while (flags.length) {
    const flag = flags.shift();
    const value = flags.shift();
    if (!value) throw new Error(`Missing value for ${flag}.`);
    if (flag === '--id') id = value;
    else if (flag === '--config') config = value;
    else if (flag === '--desktop-exe') exe = value;
    else if (flag === '--codex-cwd') codexCwd = value;
    else throw new Error(`Unknown option: ${flag}`);
  }
  if (action === 'sessions') {
    const { projectSessions } = await import('./handoff.js');
    return { ok: true, value: await projectSessions(root, codexCwd) };
  }
  const { buildGraph } = await import('./graph.js');
  const graph = await buildGraph(root, config !== undefined ? { config } : {});
  const snapshot = async () => ({ project: path.basename(path.resolve(root)), graph, proposals: await listProposals(root, graph) });
  if (action === 'snapshot') return { ok: true, value: await snapshot() };
  let raw = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) raw += chunk;
  let input: unknown;
  try { input = JSON.parse(raw); } catch { throw new ProposalError('Invalid JSON proposal.'); }
  if (action !== 'create' && !id) throw new ProposalError('Expected a proposal ID.');
  let value;
  if (action === 'send') {
    const { sendProposal } = await import('./handoff.js');
    value = await sendProposal(root, id!, input, graph, {
      ...(exe && { exe }), ...(config && { config }), ...(codexCwd && { codexCwd }),
    });
  } else if (action === 'update') {
    value = await updateProposal(root, id!, input, graph);
  } else {
    value = await createProposal(root, input, graph);
  }
  return { ok: true, value, snapshot: await snapshot() };
}

main().then(result => {
  process.stdout.write(JSON.stringify(result));
}).catch((error: unknown) => {
  process.stdout.write(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error),
    statusCode: error instanceof ProposalError ? error.statusCode : 500 }));
  process.exitCode = 1;
});
