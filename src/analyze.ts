import ts from 'typescript';
import { parseMarker, rangeOf } from './marker.js';
import type { Diagnostic, MarkerNode, ScanResult } from './types.js';

interface Target {
  name: string | undefined;
  kind: MarkerNode['declarationKind'];
  node: ts.Node;
  supported: boolean;
}

/** Analyze declarations and real comments; never execute the input source. */
export function analyzeSource(text: string, file = 'source.ts'): ScanResult {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const diagnostics: Diagnostic[] = [];
  const syntax = (source as ts.SourceFile & { parseDiagnostics: readonly ts.DiagnosticWithLocation[] }).parseDiagnostics;
  for (const diagnostic of syntax) {
    const start = diagnostic.start ?? 0;
    diagnostics.push({ code: 'RUNES010', severity: 'error',
      message: ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'), file,
      range: rangeOf(source, start, start + (diagnostic.length ?? 0)) });
  }
  // Recovery nodes may be incomplete or invented, so reject malformed source before traversal.
  if (syntax.length) return { schemaVersion: '0.1', files: [file], nodes: [], diagnostics };
  const nodes: MarkerNode[] = [];
  const attached = new Set<number>();
  const targets = new Map<number, Target>();
  const opaque: Array<{ start: number; end: number }> = [];
  const visit = (node: ts.Node) => {
    if (ts.isStringLiteralLike(node) || ts.isRegularExpressionLiteral(node)
      || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)
      || node.kind === ts.SyntaxKind.JsxText) {
      opaque.push({ start: node.kind === ts.SyntaxKind.JsxText ? node.pos : node.getStart(source), end: node.end });
    }
    if (ts.isFunctionDeclaration(node)) {
      targets.set(node.getStart(source), { name: node.name?.text, kind: 'function', node, supported: !!node.name && !!node.body });
    } else if (ts.isClassDeclaration(node)) {
      targets.set(node.getStart(source), { name: node.name?.text, kind: 'class', node, supported: !!node.name });
    } else if (ts.isVariableStatement(node)) {
      const declarations = node.declarationList.declarations;
      if (declarations.length === 0) {
        // TypeScript reports empty declaration lists in its semantic pass, which we
        // intentionally do not run. Still reject this common incomplete-edit shape.
        diagnostics.push({ code: 'RUNES010', severity: 'error', file,
          message: 'Variable declaration list cannot be empty.',
          range: rangeOf(source, node.getStart(source), node.end) });
      }
      const first = declarations[0];
      const name = first && ts.isIdentifier(first.name) ? first.name.text : undefined;
      targets.set(node.getStart(source), { name, kind: 'variable', node,
        supported: declarations.length === 1 && name !== undefined && first?.initializer !== undefined });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  if (diagnostics.length) return { schemaVersion: '0.1', files: [file], nodes: [], diagnostics };
  opaque.sort((a, b) => a.start - b.start);
  // The scanner alone misreads comment-like text inside regexes, templates and JSX.
  // Literal spans from the parser let us skip those regions without skipping expressions.
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, false, ts.LanguageVariant.Standard, text);
  let span = 0;
  for (let token = scanner.scan(); token !== ts.SyntaxKind.EndOfFileToken; token = scanner.scan()) {
    const start = scanner.getTokenPos();
    while (span < opaque.length && opaque[span]!.end <= start) span++;
    const literal = opaque[span];
    if (literal && literal.start <= start && start < literal.end) {
      scanner.setTextPos(literal.end);
      continue;
    }
    if (token !== ts.SyntaxKind.SingleLineCommentTrivia && token !== ts.SyntaxKind.MultiLineCommentTrivia) continue;
    const end = scanner.getTextPos();
    const raw = text.slice(start, end);
    const body = token === ts.SyntaxKind.SingleLineCommentTrivia ? raw.slice(2) : raw.slice(2, -2);
    if (!/^\s*#\s*£/.test(body)) continue;
    const range = rangeOf(source, start, end);
    const issue = (code: string, message: string, severity: Diagnostic['severity'] = 'error') => {
      diagnostics.push({ code, severity, message, file, range });
    };
    if (token !== ts.SyntaxKind.SingleLineCommentTrivia) {
      issue('RUNES004', 'Markers must use a standalone // line comment.');
      continue;
    }
    const lineStart = source.getPositionOfLineAndCharacter(range.start.line - 1, 0);
    if (text.slice(lineStart, start).trim()) {
      issue('RUNES004', 'Place the marker on its own line before a declaration.');
      continue;
    }
    const parsed = parseMarker(body, file, range);
    diagnostics.push(...parsed.diagnostics);
    if (!parsed.marker) continue;
    const marker = parsed.marker;
    const next = ts.createScanner(ts.ScriptTarget.Latest, true, ts.LanguageVariant.Standard, text);
    next.setTextPos(end);
    next.scan();
    const target = targets.get(next.getTokenPos());
    if (!target) {
      issue('RUNES005', 'Marker has no supported declaration immediately after it.');
      continue;
    }
    if (!target.supported) {
      issue('RUNES006', 'Use a named function with a body, named class, or one initialized identifier variable per statement.');
      continue;
    }
    if (marker.name !== target.name) {
      issue('RUNES007', `Marker names "${marker.name}" but the declaration is "${target.name}". Keep id stable when renaming.`);
      continue;
    }
    const declaration = rangeOf(source, target.node.getStart(source), target.node.end);
    if (attached.has(declaration.start.offset)) {
      issue('RUNES008', 'Only one marker may attach to a declaration.');
      continue;
    }
    attached.add(declaration.start.offset);
    if (!marker.id) issue('RUNES009', 'Add id= for identity that survives renames and file moves.', 'warning');
    nodes.push({
      id: marker.id ?? `location:${file}:${declaration.start.offset}:${marker.name}`,
      identity: marker.id ? 'explicit' : 'location', name: marker.name, role: marker.role,
      features: marker.features, ...(marker.label !== undefined ? { label: marker.label } : {}),
      file, declarationKind: target.kind, marker: marker.range, declaration,
    });
  }
  return { schemaVersion: '0.1', files: [file], nodes, diagnostics };
}
