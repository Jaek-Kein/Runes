import ts from 'typescript';
import { createHash } from 'node:crypto';
import { lstatSync } from 'node:fs';
import path from 'node:path';
import { analyzeProject, type ScanOptions } from './project.js';
import { rangeOf } from './marker.js';
import type { Diagnostic, MarkerNode, SourceRange } from './types.js';

export interface GraphNode {
  id: string;
  name: string;
  role: string;
  features: string[];
  file: string;
  declaration: SourceRange;
  identity: 'explicit' | 'location' | 'endpoint';
  label?: string;
}

export interface GraphEdge {
  source: string;
  target: string;
  kind: 'call' | 'render' | 'event' | 'request' | 'read' | 'write';
  certainty: 'verified' | 'inferred';
  file: string;
  range: SourceRange;
  callSite?: string;
  callEndOffset?: number;
}

// Hash the caller on either side of the selected call. Replacing that call or moving
// the whole declaration keeps the anchor; replacing a neighboring call does not.
// Snapshot incremental hashes so a long function with many calls is scanned twice.
function anchorCalls(text: string, owner: GraphNode, calls: { edge: GraphEdge; end: number }[]) {
  const start = owner.declaration.start.offset;
  const bytes = Buffer.from(text.slice(start, owner.declaration.end.offset), 'utf16le');
  function prefixes(offsets: number[]) {
    const hashes = new Map<number, string>(), hash = createHash('sha256');
    let previous = 0;
    for (const offset of [...new Set(offsets)].sort((a, b) => a - b)) {
      hash.update(bytes.subarray(previous, offset));
      hashes.set(offset, hash.copy().digest('hex'));
      previous = offset;
    }
    return hashes;
  }
  const left = ({ edge }: typeof calls[number]) => 2 * (edge.range.start.offset - start);
  const right = ({ end }: typeof calls[number]) => bytes.length - 2 * (end - start);
  const before = prefixes(calls.map(left));
  bytes.reverse();
  const after = prefixes(calls.map(right));
  for (const call of calls) {
    call.edge.callSite = createHash('sha256').update(before.get(left(call))!).update(after.get(right(call))!).digest('hex');
    call.edge.callEndOffset = call.end;
  }
}

export interface FlowGraph {
  schemaVersion: '1.0';
  files: string[];
  nodes: GraphNode[];
  edges: GraphEdge[];
  diagnostics: Diagnostic[];
}

// Verification uses the exact source snapshot behind the graph, including unmarked declarations.
const snapshots = new WeakMap<FlowGraph, { root: string; files: Map<string, string> }>();
export function declarationRemains(graph: FlowGraph, file: string, name: string): boolean | undefined {
  const snapshot = snapshots.get(graph);
  if (!snapshot) return undefined;
  const text = snapshot.files.get(file);
  if (text === undefined) {
    // An existing file may have been excluded by a config edit.
    if (path.isAbsolute(file) || file.split(/[\\/]/).includes('..')) return undefined;
    try { return lstatSync(path.join(snapshot.root, file), { throwIfNoEntry: false }) ? undefined : false; }
    catch { return undefined; }
  }
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest);
  function named(node: ts.Node): true | undefined {
    if ((ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node) || ts.isVariableDeclaration(node))
      && node.name && ts.isIdentifier(node.name) && node.name.text === name) return true;
    return ts.forEachChild(node, named);
  }
  return Boolean(named(source));
}

// The prefix through the preceding site and suffix from the following site survive deleting
// the selected occurrence. Counts and both boundaries distinguish parallel arrows.
export function retainedSites(graph: FlowGraph, source: GraphNode, left: GraphEdge[], right: GraphEdge[]) {
  const text = snapshots.get(graph)?.files.get(source.file);
  if (text === undefined) return undefined;
  const previous = left.at(-1), next = right[0];
  const prefix = previous ? text.slice(source.declaration.start.offset, previous.callEndOffset ?? previous.range.end.offset) : '';
  const suffix = next ? text.slice(next.range.start.offset, source.declaration.end.offset) : '';
  return createHash('sha256').update(JSON.stringify([left.length, right.length, prefix, suffix])).digest('hex');
}

// Use an isolated virtual root. Module resolution can only see the files selected
// by the scanner, including when following an import through a barrel module.
function createProgram(files: Map<string, string>): ts.Program {
  const root = '/runes/';
  const compilerOptions: ts.CompilerOptions = {
    allowJs: true, jsx: ts.JsxEmit.Preserve, noLib: true, types: [],
    module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    target: ts.ScriptTarget.Latest,
  };
  const read = (path: string) => path.startsWith(root) ? files.get(path.slice(root.length)) : undefined;
  const host: ts.CompilerHost = {
    getCurrentDirectory: () => '/runes',
    getDefaultLibFileName: () => '',
    getCanonicalFileName: path => path,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => '\n',
    fileExists: path => read(path) !== undefined,
    readFile: read,
    getSourceFile(path) {
      const text = read(path);
      return text === undefined ? undefined : ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
    },
    writeFile() {},
  };
  return ts.createProgram([...files.keys()].map(file => root + file), compilerOptions, host);
}

function unwrap(node: ts.Expression): ts.Expression {
  while (isWrapper(node)) node = node.expression;
  return node;
}

function isWrapper(node: ts.Node): node is ts.ParenthesizedExpression | ts.AsExpression | ts.TypeAssertion
  | ts.NonNullExpression | ts.SatisfiesExpression {
  return ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)
    || ts.isNonNullExpression(node) || ts.isSatisfiesExpression(node);
}

function isNativeFetch(node: ts.Expression, checker: ts.TypeChecker): boolean {
  const expr = unwrap(node);
  if (ts.isIdentifier(expr)) return expr.text === 'fetch' && !checker.getSymbolAtLocation(expr);
  return ts.isPropertyAccessExpression(expr) && expr.name.text === 'fetch' && ts.isIdentifier(expr.expression)
    && ['window', 'globalThis'].includes(expr.expression.text) && !checker.getSymbolAtLocation(expr.expression)?.declarations?.length;
}

/** A spread or a computed key can override an earlier literal method. */
function requestMethod(options?: ts.Expression): string | undefined {
  if (!options) return 'GET';
  const value = unwrap(options);
  if (!ts.isObjectLiteralExpression(value)) return undefined;
  let method: string | undefined = 'GET';
  for (const prop of value.properties) {
    if (ts.isSpreadAssignment(prop) || ts.isComputedPropertyName(prop.name)) method = undefined;
    else if ((ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name)) && prop.name.text === 'method') {
      const initializer = ts.isPropertyAssignment(prop) ? unwrap(prop.initializer) : undefined;
      method = initializer && ts.isStringLiteralLike(initializer) && /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(initializer.text)
        ? initializer.text : undefined;
      if (method && /^(delete|get|head|options|post|put)$/i.test(method)) method = method.toUpperCase();
    }
  }
  return method;
}

function storeAccess(node: ts.Node): 'read' | 'write' | 'update' {
  let expression = node;
  for (;;) {
    const parent = expression.parent;
    if ((ts.isPropertyAccessExpression(parent) || ts.isElementAccessExpression(parent) || isWrapper(parent)) && parent.expression === expression) {
      expression = parent;
    } else break;
  }
  const parent = expression.parent;
  if (ts.isBinaryExpression(parent) && parent.left === expression && parent.operatorToken.kind >= ts.SyntaxKind.FirstAssignment
    && parent.operatorToken.kind <= ts.SyntaxKind.LastAssignment) {
    return parent.operatorToken.kind === ts.SyntaxKind.EqualsToken ? 'write' : 'update';
  }
  if (ts.isDeleteExpression(parent)) return 'write';
  if ((ts.isPrefixUnaryExpression(parent) || ts.isPostfixUnaryExpression(parent))
    && (parent.operator === ts.SyntaxKind.PlusPlusToken || parent.operator === ts.SyntaxKind.MinusMinusToken)) return 'update';
  return 'read';
}

function toGraphNode(marker: MarkerNode): GraphNode {
  const { id, name, role, features, file, declaration, identity, label } = marker;
  return { id, name, role, features, file, declaration, identity, ...(label === undefined ? {} : { label }) };
}

// # £buildGraph.func id=runes.build-graph feature=graph
export async function buildGraph(root = '.', options: ScanOptions = {}): Promise<FlowGraph> {
  const files = new Map<string, string>();
  const inventory = await analyzeProject(root, options, (file, text) => files.set(file, text));
  const graph: FlowGraph = { schemaVersion: '1.0', files: inventory.files, nodes: [], edges: [], diagnostics: inventory.diagnostics };
  snapshots.set(graph, { root: path.resolve(root), files });
  const counts = new Map<string, number>();
  for (const marker of inventory.nodes) counts.set(marker.id, (counts.get(marker.id) ?? 0) + 1);
  const positions = new Map<string, Map<number, GraphNode>>();
  for (const marker of inventory.nodes) {
    if (counts.get(marker.id) !== 1) continue;
    const node = toGraphNode(marker);
    graph.nodes.push(node);
    if (!positions.has(node.file)) positions.set(node.file, new Map());
    positions.get(node.file)!.set(node.declaration.start.offset, node);
  }
  if (!graph.nodes.length) return graph;
  for (const issue of graph.diagnostics) if (issue.code === 'RUNES010') files.delete(issue.file);
  const program = createProgram(files);
  const checker = program.getTypeChecker();
  const bindings = new Map<ts.Symbol, GraphNode>();
  const declarations = new Map<ts.Node, GraphNode>();
  const sources = new Map<string, ts.SourceFile>();
  for (const file of graph.files) {
    const source = program.getSourceFile('/runes/' + file);
    const markers = positions.get(file);
    if (!source || !markers) continue;
    sources.set(file, source);
    const bind = (node: ts.Node) => {
      const name = ts.isVariableStatement(node) ? node.declarationList.declarations[0]?.name
        : ts.isClassDeclaration(node) || ts.isFunctionDeclaration(node) ? node.name : undefined;
      if (name && ts.isIdentifier(name)) {
        const marker = markers.get(node.getStart(source));
        const symbol = checker.getSymbolAtLocation(name);
        if (marker && symbol) {
          declarations.set(node, marker);
          bindings.set(symbol, marker);
        }
      }
      ts.forEachChild(node, bind);
    };
    bind(source);
  }

  function target(node: ts.Expression, seen = new Set<ts.Symbol>()): GraphNode | undefined {
    const expr = unwrap(node);
    if (!ts.isIdentifier(expr) && !ts.isPropertyAccessExpression(expr)) return;
    if (ts.isPropertyAccessExpression(expr)) {
      let receiver = unwrap(expr.expression);
      while (ts.isPropertyAccessExpression(receiver)) receiver = unwrap(receiver.expression);
      if (ts.isIdentifier(receiver) && checker.getSymbolAtLocation(receiver)?.declarations?.some(ts.isTypeOnlyImportOrExportDeclaration)) return;
    }
    const token = ts.isPropertyAccessExpression(expr) ? expr.name : expr;
    let symbol = ts.isShorthandPropertyAssignment(expr.parent)
      ? checker.getShorthandAssignmentValueSymbol(expr.parent) : checker.getSymbolAtLocation(token);
    if (!symbol) return;
    while (symbol.flags & ts.SymbolFlags.Alias) {
      if (seen.has(symbol) || symbol.declarations?.some(ts.isTypeOnlyImportOrExportDeclaration)) return;
      seen.add(symbol);
      symbol = checker.getImmediateAliasedSymbol(symbol);
      if (!symbol) return;
    }
    if (bindings.has(symbol)) return bindings.get(symbol);
    if (seen.has(symbol)) return;
    seen.add(symbol);
    const alias = symbol.valueDeclaration;
    if (alias && ts.isVariableDeclaration(alias) && ts.isIdentifier(alias.name) && alias.initializer
      && ts.isVariableDeclarationList(alias.parent) && alias.parent.flags & ts.NodeFlags.Const) {
      return target(alias.initializer, seen);
    }
  }

  const endpoints = new Map<string, GraphNode>();
  for (const [file, source] of sources) {
    const calls = new Map<GraphNode, { edge: GraphEdge; end: number }[]>();
    const evidence = (node: ts.Node) => rangeOf(source, node.getStart(source), node.end);
    const connect = (owner: GraphNode, dest: GraphNode, kind: GraphEdge['kind'], node: ts.Node, certainty: GraphEdge['certainty'] = 'verified') => {
      const edge = { source: owner.id, target: dest.id, kind, certainty, file, range: evidence(node) };
      graph.edges.push(edge);
      if ((kind === 'call' || kind === 'request') && certainty === 'verified') {
        if (!calls.has(owner)) calls.set(owner, []);
        // Call evidence spans the callee, while HTTP evidence spans the whole fetch expression.
        calls.get(owner)!.push({ edge, end: kind === 'request' ? node.end : node.parent.end });
      }
    };
    function request(owner: GraphNode, node: ts.CallExpression) {
      const first = node.arguments[0];
      const url = first && unwrap(first);
      const method = requestMethod(node.arguments[1]);
      if (!url || !ts.isStringLiteralLike(url) || !method) {
        graph.diagnostics.push({ code: 'RUNES014', severity: 'warning', file, range: evidence(node),
          message: 'The fetch URL or HTTP method cannot be resolved statically.' });
        return;
      }
      const name = method + ' ' + url.text;
      const id = 'endpoint:' + name;
      let endpoint = endpoints.get(id);
      if (!endpoint) {
        endpoint = { id, name, role: 'endpoint', identity: 'endpoint', features: [], file, declaration: evidence(url) };
        endpoints.set(id, endpoint);
        graph.nodes.push(endpoint);
      }
      endpoint.features = [...new Set([...endpoint.features, ...owner.features])].sort();
      connect(owner, endpoint, 'request', node);
    }
    function visit(node: ts.Node, owner?: GraphNode, eventCallback?: ts.Node) {
      if (ts.isTypeNode(node)) return;
      const marked = declarations.get(node);
      if (marked) {
        owner = marked;
        eventCallback = undefined;
      } else if (ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) {
        owner = undefined;
      } else if ((ts.isArrowFunction(node) || ts.isFunctionExpression(node)) && node !== eventCallback) {
        let parent = node.parent;
        while (isWrapper(parent)) parent = parent.parent;
        if (!ts.isVariableDeclaration(parent) || !declarations.has(parent.parent.parent)) owner = undefined;
      }
      if (owner) {
        if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
          const tag = node.tagName;
          if (ts.isPropertyAccessExpression(tag) || ts.isIdentifier(tag) && !/^[a-z]/.test(tag.text)) {
            const component = target(tag);
            if (component) connect(owner, component, 'render', tag);
          }
        } else if (ts.isJsxAttribute(node) && ts.isIdentifier(node.name) && /^on[A-Z]/.test(node.name.text)
          && node.initializer && ts.isJsxExpression(node.initializer) && node.initializer.expression) {
          const expression = unwrap(node.initializer.expression);
          const handler = target(expression);
          if (handler) connect(owner, handler, 'event', expression);
          if (ts.isArrowFunction(expression) || ts.isFunctionExpression(expression)) {
            visit(expression, owner, expression);
            return;
          }
        } else if (ts.isCallExpression(node)) {
          const callee = target(node.expression);
          if (callee) connect(owner, callee, eventCallback ? 'event' : 'call', node.expression, eventCallback ? 'inferred' : 'verified');
          else if (isNativeFetch(node.expression, checker)) request(owner, node);
        } else if (ts.isIdentifier(node) && ((node.parent as ts.NamedDeclaration).name !== node
          || ts.isPropertyAccessExpression(node.parent) || ts.isShorthandPropertyAssignment(node.parent))) {
          const reference = ts.isPropertyAccessExpression(node.parent) && node.parent.name === node ? node.parent : node;
          const store = target(reference);
          if (store?.role === 'store' && !(ts.isCallExpression(reference.parent) && reference.parent.expression === reference)) {
            const access = storeAccess(reference);
            if (access !== 'write') connect(owner, store, 'read', reference);
            if (access !== 'read') connect(owner, store, 'write', reference);
          }
        }
      }
      ts.forEachChild(node, child => visit(child, owner, eventCallback));
    }
    visit(source);
    for (const [owner, edges] of calls) anchorCalls(source.text, owner, edges);
  }
  graph.diagnostics.sort((a, b) => a.file.localeCompare(b.file, 'en') || a.range.start.offset - b.range.start.offset || a.code.localeCompare(b.code, 'en'));
  return graph;
}
