import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { registerAppTool, registerAppResource, RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import { buildGraph } from '../../src/graph.ts';
import { analyzeProject } from '../../src/project.ts';
import { createProposal, getProposal, listProposals, updateProposal, writeDelivery } from '../../src/proposals.ts';
import { projectSessions, proposalMessage, sendProposal } from '../../src/handoff.ts';
import { relationshipInsertion } from '../../web/ui.js';

const directory = path.dirname(path.resolve(process.argv[1]));
const manifest = JSON.parse(readFileSync(path.join(directory, '../../../plugin.json'), 'utf8'));
const uri = 'ui://runes/workspace-' + manifest.version + '.html';
// Codex can retire the install directory while a chat is still using this server.
const sidebarHtml = readFileSync(path.join(directory, 'sidebar.html'), 'utf8');
const logo = readFileSync(path.join(directory, '../../../assets/icon.png')).toString('base64');
const icons = [{ src: 'data:image/png;base64,' + logo, mimeType: 'image/png' }];
const server = new McpServer({ name: 'runes', title: 'Runes', version: manifest.version, icons });
const viewOnly = { readOnlyHint: true, openWorldHint: false };
const appOnly = { ui: { visibility: ['app'] } };
const project = { projectRoot: z.string().min(1), config: z.string().min(1).optional() };
const result = (data, message) => ({
  content: message ? [{ type: 'text', text: message }] : [],
  _meta: { 'runes/data': data },
});

async function scope({ projectRoot, config }) {
  if (!path.isAbsolute(projectRoot)) throw new Error('Enter an absolute local project folder.');
  const root = await realpath(projectRoot);
  const filename = config ?? 'runes.config.json';
  if (path.isAbsolute(filename)) throw new Error('Config paths must be relative to the project.');
  const file = await realpath(path.resolve(root, filename)).catch(error => {
    if (!config && error.code === 'ENOENT') return null;
    throw error;
  });
  if (file) {
    const relative = path.relative(root, file);
    if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative))
      throw new Error('Choose a config inside the project folder.');
  }
  return { root, options: config ? { config } : {} };
}

const readSidebar = async requested => ({
  contents: [{
    uri: requested.href, mimeType: RESOURCE_MIME_TYPE, text: sidebarHtml,
    _meta: {
      ui: { csp: { connectDomains: [], resourceDomains: [] } },
      // In a Codex chat, fullscreen mounts the widget in the conversation's side panel.
      'openai/ui': { availableDisplayModes: ['fullscreen', 'inline'], preferredDisplayMode: 'fullscreen' },
    },
  }],
});
registerAppResource(server, 'Runes workspace', uri, {}, readSidebar);
// Open tabs keep their original resource URI when Codex reconnects to a newer server.
server.registerResource('Existing Runes panels', new ResourceTemplate('ui://runes/workspace-{version}.html', { list: undefined }),
  { mimeType: RESOURCE_MIME_TYPE }, readSidebar);

registerAppTool(server, 'open_map', {
  title: 'Runes', icons, description: 'Open the Runes app to inspect the local project flow map, source and proposals.',
  inputSchema: { ...project, projectRoot: project.projectRoot.optional() },
  annotations: viewOnly,
  _meta: {
    ui: { resourceUri: uri },
    'openai/ui': { entrypoints: [{ type: 'global' }, { type: 'thread' }] },
  },
}, async ({ projectRoot, config }) => {
  const folders = [];
  if (!projectRoot && server.server.getClientCapabilities()?.roots) {
    const roots = await server.server.listRoots(undefined, { timeout: 2000 }).catch(() => null);
    for (const item of roots?.roots ?? []) {
      if (item.uri.startsWith('file:')) folders.push(fileURLToPath(item.uri));
    }
  }
  return result({ projectRoot, config, folders }, 'Runes ' + manifest.version);
});

server.registerTool('read_workspace', {
  description: 'Read the local flow graph and verified proposal states.', inputSchema: project, annotations: viewOnly, _meta: appOnly,
}, async input => {
  const { root, options } = await scope(input);
  const graph = await buildGraph(root, options);
  return result({ project: path.basename(root), graph, proposals: await listProposals(root, graph) });
});

server.registerTool('read_source', {
  description: 'Read a source file included by the Runes scanner.', inputSchema: { ...project, file: z.string() },
  annotations: viewOnly, _meta: appOnly,
}, async input => {
  const { root, options } = await scope(input);
  let content;
  await analyzeProject(root, options, (name, text) => { if (name === input.file) content = text; });
  if (content === undefined) throw new Error('Choose a source file in this graph.');
  return result({ file: input.file, content });
});

server.registerTool('list_project_chats', {
  description: 'List candidate Codex chats for a proposal handoff.', inputSchema: project, annotations: viewOnly, _meta: appOnly,
}, async input => {
  const { root } = await scope(input);
  return result(await projectSessions(root));
});

server.registerTool('change_proposal', {
  description: 'Create or review a Runes proposal in the selected project.',
  inputSchema: { ...project, id: z.string().optional(), payload: z.record(z.string(), z.unknown()) },
  annotations: { readOnlyHint: false, openWorldHint: false }, _meta: appOnly,
}, async input => {
  const { root, options } = await scope(input);
  const graph = await buildGraph(root, options);
  return result(input.id ? await updateProposal(root, input.id, input.payload, graph)
    : await createProposal(root, input.payload, graph));
});

server.registerTool('send_proposal', {
  description: 'Send a proposal to the Codex chat selected by the user.',
  inputSchema: { ...project, id: z.string(), threadId: z.string() },
  annotations: { readOnlyHint: false, openWorldHint: true }, _meta: appOnly,
}, async input => {
  const { root, options } = await scope(input);
  return result(await sendProposal(root, input.id, { threadId: input.threadId }, await buildGraph(root, options), options));
});

// The MCP host addresses its active chat without exposing a Codex thread UUID.
// Use the same durable delivery slot as the CLI so another panel cannot send it twice.
const activeChat = 'mcp:active';
server.registerTool('prepare_panel_message', {
  title: '채팅 전송 준비', annotations: { readOnlyHint: false, openWorldHint: false },
  description: 'Reserve a proposal for a user-initiated message in the current chat.',
  inputSchema: { ...project, id: z.string() }, _meta: appOnly,
}, async input => {
  const { root, options } = await scope(input);
  const graph = await buildGraph(root, options);
  const pending = { status: 'pending', threadId: activeChat, at: new Date().toISOString(), receipt: randomUUID() };
  for (;;) {
    const proposals = await listProposals(root, graph);
    const proposal = proposals.find(p => p.id === input.id);
    if (!proposal) throw new Error('이 프로젝트에서 제안을 찾을 수 없습니다.');
    if (proposal.delivery) return result({ delivery: proposal.delivery });
    if (proposal.status !== 'open') throw new Error('열린 제안만 보낼 수 있습니다.');
    if (await writeDelivery(root, input.id, pending)) {
      const names = new Map(graph.nodes.map(n => [n.id, n.name]));
      for (const p of proposals) {
        const [card] = p.changes;
        if (p.changes.length === 1 && card.op === 'add-node' && !names.has(card.id)) names.set(card.id, card.name ?? p.title);
      }
      const step = proposal.changes.find(c => c.op === 'insert-step') ?? relationshipInsertion(proposal.changes);
      const route = step && [step.source, step.via, step.target].map(id => names.get(id) ?? id).join(' → ');
      const text = [proposal.title, route, '', proposalMessage(root, input.id, undefined, input.config)].filter(line => line !== undefined).join('\n');
      return result({ token: pending.receipt, text });
    }
  }
});

server.registerTool('finish_panel_message', {
  title: '채팅 전송 기록', annotations: { readOnlyHint: false, openWorldHint: false },
  description: 'Record the host response to the reserved chat message.',
  inputSchema: { ...project, id: z.string(), token: z.string().uuid(), outcome: z.enum(['queued', 'uncertain', 'rejected']) }, _meta: appOnly,
}, async input => {
  const { root, options } = await scope(input);
  const { delivery } = await getProposal(root, input.id, await buildGraph(root, options));
  if (delivery?.threadId !== activeChat || delivery.receipt !== input.token) throw new Error('전송 기록이 변경되었습니다.');
  if (delivery.status !== 'pending') return result(delivery);
  if (input.outcome === 'rejected') {
    await writeDelivery(root, input.id, null);
    return result(null);
  }
  const completed = { ...delivery, status: input.outcome };
  await writeDelivery(root, input.id, completed);
  return result(completed);
});

server.connect(new StdioServerTransport()).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
