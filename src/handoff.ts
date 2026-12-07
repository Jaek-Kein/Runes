import path from 'node:path';
import { CodexDeliveryError, discoverCodexThreads, queueCodexMessage, type CodexThread } from './codex-client.js';
import { forgetRegisteredThread, listRegisteredThreads } from './codex-sessions.js';
import type { FlowGraph } from './graph.js';
import { getProposal, ProposalError, writeDelivery, type Delivery } from './proposals.js';

const recentWindow = 7 * 24 * 60 * 60 * 1000;
type Candidate = CodexThread & { source: 'registered' | 'discovered' };
interface Sessions { candidates: Candidate[]; warning?: string }

// # £projectSessions.func id=runes.project-sessions feature=collaboration
export async function projectSessions(root: string, codexCwd?: string): Promise<Sessions> {
  const registered = (await listRegisteredThreads(root).catch(() => []))
    .filter(thread => Date.parse(thread.updatedAt) >= Date.now() - recentWindow)
    .map(thread => ({ ...thread, source: 'registered' as const }));
  // A direct observation can predate Codex indexing the chat or point to a
  // project the agent opened from a different starting directory.
  if (registered.length === 1) return { candidates: registered };
  let known: CodexThread[];
  try {
    known = await discoverCodexThreads(root, codexCwd);
  } catch (error) {
    // A newly started chat can register locally even on a CLI without thread/list.
    return { candidates: registered,
      warning: error instanceof Error ? error.message : 'Could not look up Codex chats.' };
  }
  if (registered.length) {
    const names = new Map(known.map(thread => [thread.id, thread.name]));
    return { candidates: registered.map(thread => {
      const name = names.get(thread.id);
      return name ? { ...thread, name } : thread;
    }) };
  }
  return { candidates: known.map(thread => ({ ...thread, source: 'discovered' })) };
}

function shellPath(value: string): string {
  if (process.platform !== 'win32') return "'" + value.replaceAll("'", "'\\''") + "'";
  const plain = value.replace(/^\\\\\?\\UNC\\/i, '\\\\').replace(/^\\\\\?\\/, '');
  return "'" + plain.replace(/['\u2018-\u201b]/g, quote => "'" + quote) + "'";
}

export function proposalMessage(root: string, id: string, exe?: string, config?: string): string {
  const args = exe ? [exe] : [process.execPath, path.join(path.dirname(path.resolve(process.argv[1]!)), 'cli.js')];
  const command = [...args, 'proposal', 'show', id, root, ...(config ? ['--config', config] : [])].map(shellPath).join(' ');
  const windows = process.platform === 'win32';
  return ['Use $runes-markers to inspect and implement this Runes proposal. Read its current status and changes, claim it if open, then verify and submit your work.',
    windows ? 'Read the proposal in PowerShell:' : 'Read the proposal in the shell:',
    windows ? '& ' + command + ' | Out-String' : command].join('\n');
}

function replay(delivery: Delivery, threadId: string): Delivery {
  if (delivery.threadId !== threadId) throw new ProposalError('This proposal already has a delivery to another chat.', 409);
  return delivery;
}

// # £sendProposal.func id=runes.send-proposal feature=collaboration
export async function sendProposal(root: string, id: string, input: unknown, graph: FlowGraph,
  options: { exe?: string; config?: string; codexCwd?: string; message?: string } = {}): Promise<Delivery> {
  if (!input || typeof input !== 'object' || Object.keys(input).length !== 1 || !('threadId' in input) ||
    typeof input.threadId !== 'string' || !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(input.threadId)) {
    throw new ProposalError('Choose a Codex chat for this project.');
  }
  const threadId = input.threadId.toLowerCase();
  const getOpen = async () => {
    const proposal = await getProposal(root, id, graph);
    if (!proposal.delivery && proposal.status !== 'open') throw new ProposalError('Only open proposals can be sent.', 409);
    return proposal.delivery;
  };
  const previous = await getOpen();
  if (previous) return replay(previous, threadId);
  const { candidates, warning } = await projectSessions(root, options.codexCwd);
  if (!candidates.some(chat => chat.id.toLowerCase() === threadId)) {
    if (!candidates.length && warning) throw new ProposalError(warning, 503);
    throw new ProposalError('This chat is no longer a candidate for this project. Refresh the chat list.', 409);
  }
  const message = options.message ?? proposalMessage(root, id, options.exe, options.config);
  const pending: Delivery = { status: 'pending', threadId, at: new Date().toISOString() };
  for (;;) {
    const concurrent = await getOpen();
    if (concurrent) return replay(concurrent, threadId);
    if (await writeDelivery(root, id, pending)) break;
  }
  let result: Delivery;
  try {
    const receipt = await queueCodexMessage(threadId, message, root);
    result = { ...pending, status: 'queued', receipt };
  } catch (error) {
    if (error instanceof CodexDeliveryError && !error.uncertain) {
      await writeDelivery(root, id, null);
      if (error.unavailableThread) {
        await forgetRegisteredThread(root, threadId).catch(() => {});
        throw new ProposalError(error.message + ' Refresh chats to choose another destination.', 409);
      }
      throw new ProposalError(error.message, 503);
    }
    result = { ...pending, status: 'uncertain' };
  }
  await writeDelivery(root, id, result);
  return result;
}
