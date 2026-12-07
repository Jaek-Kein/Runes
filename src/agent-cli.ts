import { buildGraph, type FlowGraph } from './graph.js';
import { getProposal, listProposals, updateProposal, type Proposal } from './proposals.js';
import { registerSession } from './codex-sessions.js';

const help = `Usage:
  runes proposal list [root] [--config <path>]
  runes proposal <show|verify> <id> [root] [--config <path>]
  runes proposal <claim|submit> <id> [root] [--config <path>] [--actor <name>] [--note <text>]

Outputs JSON. verify exits 0 for matched expectations and 1 for differences or blocked analysis.`;

function context(proposal: Proposal, graph: FlowGraph) {
  const ids = new Set(proposal.changes.flatMap(change => change.op === 'add-node' ? [change.id] :
    change.op === 'insert-step' ? [change.source, change.via, change.target] : [change.source, change.target]));
  const nodes = graph.nodes.filter(node => ids.has(node.id));
  const edges = graph.edges.filter(edge => ids.has(edge.source) || ids.has(edge.target));
  const files = [...new Set([...nodes.map(node => node.file), ...edges.map(edge => edge.file)])].sort();
  return { proposal, context: { nodes, edges, files, diagnostics: graph.diagnostics,
    expectations: proposal.changes.map((change, i) => ({ change, check: proposal.verification.checks[i] })) } };
}

// # £runAgentCommand.entry id=runes.proposal-cli feature=collaboration
export async function runAgentCommand(args: string[]): Promise<number> {
  try {
    const [action, ...rest] = args;
    if (action === '--help' || action === '-h' || action === 'help') { console.log(help); return 0; }
    if (!action || !['list', 'show', 'claim', 'submit', 'verify'].includes(action)) throw new Error(help);
    const writing = action === 'claim' || action === 'submit';
    const positional: string[] = [];
    const options = new Map<string, string>();
    for (let i = 0; i < rest.length; i++) {
      const arg = rest[i]!;
      if (!arg.startsWith('-')) { positional.push(arg); continue; }
      if (!(arg === '--config' || (writing && (arg === '--actor' || arg === '--note')))) throw new Error(`Unknown option: ${arg}.\n${help}`);
      if (options.has(arg)) throw new Error(`Duplicate option: ${arg}.`);
      const value = rest[++i];
      if (!value?.trim() || value.startsWith('--')) throw new Error(`${arg} requires a value.`);
      options.set(arg, value);
    }
    const id = action === 'list' ? undefined : positional.shift();
    const root = positional.shift() ?? '.';
    if ((action !== 'list' && !id) || positional.length) throw new Error(help);
    const config = options.get('--config');
    await registerSession(root).catch(() => {});
    const graph = await buildGraph(root, config ? { config } : {});
    if (action === 'list') {
      console.log(JSON.stringify(await listProposals(root, graph), null, 2));
      return 0;
    }
    const proposal = writing
      ? await updateProposal(root, id!, { status: action === 'claim' ? 'in-progress' : 'submitted',
        actor: options.get('--actor') ?? 'agent', note: options.get('--note') }, graph)
      : await getProposal(root, id!, graph);
    console.log(JSON.stringify(context(proposal, graph), null, 2));
    return action === 'verify' && proposal.verification.state !== 'matched' ? 1 : 0;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 2;
  }
}
