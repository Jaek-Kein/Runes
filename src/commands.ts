import { mkdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { FlowGraph } from './graph.js';
import type { ScanResult } from './types.js';
import type { ScanOptions } from './project.js';
import { registerSession } from './codex-sessions.js';

type Serve = (root: string | undefined, options: ScanOptions & { port?: number }) => Promise<number>;

function usage(executable: string, serve?: Serve) {
  return `Runes — semantic marker tools

Usage: ${executable} <scan|validate|graph${serve ? '|serve' : ''}> [project-root] [options]
       ${executable} proposal <list|show|claim|submit|verify> [arguments]

  scan / validate       Inspect declaration inventory or validate markers
  graph                 Analyze source-located relationships (default: JSON)
${serve ? '  serve                 Start the interactive local workspace, Ctrl+C to stop\n' : ''}  proposal              Agent handoff and source verification (proposal --help)

  --format <text|json>  Output format (scan and validate default to text)
  --config <path>       Config file, relative to project-root
  --feature <slug>      Filter scan nodes or graph with adjacent dependencies
  --out <path>          Write report to a file, relative to the working directory
  --strict              Exit 1 on warnings as well as errors
${serve ? '  --port <number>       Local workspace port (default: 4173, use 0 for any free port)\n' : ''}  --help, -h            Show usage
  --version            Show version

Exit codes: 0 valid, 1 marker/source diagnostics, 2 usage/config/I/O failure.
The workspace stores proposal history in the target project's .runes directory.
`;
}

function render(result: ScanResult, command: string): string {
  const errors = result.diagnostics.filter(item => item.severity === 'error').length;
  const warnings = result.diagnostics.length - errors;
  const lines = result.diagnostics.map(item => `${item.file}:${item.range.start.line}:${item.range.start.column} ${item.severity} ${item.code}: ${item.message}`);
  if (command === 'scan') {
    lines.push(...result.nodes.map(node => `${node.id} [${node.role}] ${node.name} — ${node.file}:${node.declaration.start.line}`));
  }
  lines.push(`${result.files.length} file(s), ${result.nodes.length} marker(s), ${errors} error(s), ${warnings} warning(s).`);
  return `${lines.join('\n')}\n`;
}

function featureGraph(graph: FlowGraph, feature: string): FlowGraph {
  const members = new Set(graph.nodes.filter(node => node.features.includes(feature)).map(node => node.id));
  const edges = graph.edges.filter(edge => members.has(edge.source) || members.has(edge.target));
  const visible = new Set([...members, ...edges.flatMap(edge => [edge.source, edge.target])]);
  return { ...graph, nodes: graph.nodes.filter(node => visible.has(node.id)), edges };
}

function renderGraph(graph: FlowGraph) {
  return [
    ...graph.nodes.map(node => `${node.id} [${node.role}] ${node.name} — ${node.file}:${node.declaration.start.line}`),
    ...graph.edges.map(edge => `${edge.source} → ${edge.target} [${edge.kind}, ${edge.certainty}] — ${edge.file}:${edge.range.start.line}`),
    ...graph.diagnostics.map(d => `${d.file}:${d.range.start.line} ${d.severity} ${d.code}: ${d.message}`),
    `${graph.nodes.length} node(s), ${graph.edges.length} relationship(s).\n`,
  ].join('\n');
}

// # £runCli.entry id=runes.command-line feature=markers,workspace
export async function runCli(args: string[], serve?: Serve, executable = serve ? 'runes' : 'Runes.exe'): Promise<number> {
  const help = usage(executable, serve);
  if (args.length === 0 || args[0] === '--help' || args[0] === '-h') { process.stdout.write(help); return 0; }
  if (args.length === 1 && args[0] === '--version') { process.stdout.write('0.1.0\n'); return 0; }
  const command = args.shift();
  if (command === 'proposal') return (await import('./agent-cli.js')).runAgentCommand(args);
  if (command !== 'scan' && command !== 'validate' && command !== 'graph' && !(command === 'serve' && serve)) {
    throw new Error(`Unknown command. Run ${executable} --help.`);
  }
  let root: string | undefined;
  let format: string | undefined;
  let config: string | undefined;
  let feature: string | undefined;
  let out: string | undefined;
  let strict = false;
  let port: number | undefined;
  while (args.length) {
    const arg = args.shift()!;
    if (arg === '--help' || arg === '-h') { process.stdout.write(help); return 0; }
    if (arg === '--strict') { strict = true; continue; }
    if (['--format', '--config', '--feature', '--out', '--port'].includes(arg)) {
      const value = args.shift();
      if (!value || value.startsWith('-')) throw new Error(`${arg} needs a value.`);
      if (arg === '--format') format = value;
      if (arg === '--config') config = value;
      if (arg === '--feature') feature = value;
      if (arg === '--out') out = value;
      if (arg === '--port') {
        if (!/^\d+$/.test(value) || Number(value) > 65535) throw new Error('--port must be an integer between 0 and 65535.');
        port = Number(value);
      }
    } else if (arg.startsWith('-')) throw new Error(`Unknown option: ${arg}`);
    else if (root !== undefined) throw new Error('Only one project root is accepted.');
    else root = arg;
  }
  const options = config !== undefined ? { config } : {};
  if (command === 'serve' && serve) {
    if (feature || out || strict || format) throw new Error('serve accepts --config and --port.');
    await registerSession(root ?? '.').catch(() => {});
    return serve(root, { ...options, ...(port !== undefined && { port }) });
  }
  if (port !== undefined) throw new Error('--port is supported by serve only.');
  if (format && !['text', 'json'].includes(format)) throw new Error('--format must be text or json.');
  if (feature && command === 'validate') throw new Error('validate checks the complete project. Use scan or graph with --feature.');
  await registerSession(root ?? '.').catch(() => {});
  let result: FlowGraph | ScanResult;
  let output: string;
  if (command === 'graph') {
    const graph = await (await import('./graph.js')).buildGraph(root, options);
    result = feature ? featureGraph(graph, feature) : graph;
    output = format === 'text' ? renderGraph(result) : `${JSON.stringify(result, null, 2)}\n`;
  } else {
    const inventory = await (await import('./project.js')).scanProject(root, options);
    result = feature ? { ...inventory, nodes: inventory.nodes.filter(node => node.features.includes(feature)) } : inventory;
    output = format === 'json' ? `${JSON.stringify(result, null, 2)}\n` : render(result, command);
  }
  if (out !== undefined) {
    const destination = path.resolve(out);
    // A report must never overwrite any scanned source file or the active configuration.
    const base = path.resolve(root ?? '.');
    const inputs = [...result.files.map(file => path.resolve(base, file)), path.resolve(base, config ?? 'runes.config.json')];
    if (inputs.some(file => file.toLowerCase() === destination.toLowerCase()) || /\.(?:[cm]?[jt]s|[jt]sx)$/i.test(destination)) {
      throw new Error('--out must not overwrite source files or the active configuration.');
    }
    await mkdir(path.dirname(destination), { recursive: true });
    const actualDestination = path.join(await realpath(path.dirname(destination)), path.basename(destination));
    const actualConfig = await realpath(inputs[inputs.length - 1]!).catch(() => inputs[inputs.length - 1]!);
    const proposalDir = path.join(await realpath(base), '.runes', 'proposals');
    if (actualDestination.toLowerCase() === actualConfig.toLowerCase() ||
        actualDestination.toLowerCase().startsWith(proposalDir.toLowerCase() + path.sep)) {
      throw new Error('--out must not overwrite the active configuration or proposal history.');
    }
    // Replace a report atomically rather than following a pre-existing symlink.
    const temporary = path.join(path.dirname(destination), `.${path.basename(destination)}.${randomUUID()}.tmp`);
    try {
      await writeFile(temporary, output, { encoding: 'utf8', flag: 'wx' });
      await rename(temporary, destination);
    } finally {
      await rm(temporary, { force: true });
    }
    process.stderr.write(`Report written to ${destination}\n`);
  } else process.stdout.write(output);
  return result.diagnostics.some(item => item.severity === 'error' || strict) ? 1 : 0;
}
