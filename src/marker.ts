import ts from 'typescript';
import { MARKER_ROLES, type Diagnostic, type Marker, type MarkerRole, type SourceRange } from './types.js';

const identifier = '[$_\\p{ID_Start}][$_\\u200c\\u200d\\p{ID_Continue}]*';
const header = new RegExp(`^#\\s+£(${identifier})\\.([a-z]+)(?:\\s+|$)`, 'u');
const key = /^[a-z][a-zA-Z]*=/;
const slug = /^[A-Za-z0-9][A-Za-z0-9._:/-]*$/;

export function rangeOf(source: ts.SourceFile, start: number, end: number): SourceRange {
  const position = (offset: number) => {
    const point = source.getLineAndCharacterOfPosition(offset);
    return { line: point.line + 1, column: point.character + 1, offset };
  };
  return { start: position(start), end: position(end) };
}

export interface ParseMarkerResult {
  marker?: Marker;
  diagnostics: Diagnostic[];
}

/** Parse one comment body (without //). Non-marker comments return no diagnostics. */
export function parseMarker(body: string, file: string, range: SourceRange): ParseMarkerResult {
  const text = body.trim();
  if (!/^#\s*£/.test(text)) return { diagnostics: [] };
  const diagnostics: Diagnostic[] = [];
  const error = (code: string, message: string) => {
    diagnostics.push({ code, severity: 'error', message, file, range });
  };
  const match = header.exec(text);
  if (!match) {
    error('RUNES001', 'Expected # £Symbol.role followed by optional id=, feature= and label= metadata.');
    return { diagnostics };
  }
  const name = match[1]!;
  const role = match[2]!;
  if (!(MARKER_ROLES as readonly string[]).includes(role)) {
    error('RUNES002', `Unknown role "${role}". Expected ${MARKER_ROLES.join(', ')}.`);
  }
  let rest = text.slice(match[0].length).trim();
  const fields = new Map<string, string>();
  while (rest) {
    const field = key.exec(rest);
    if (!field) {
      error('RUNES003', `Invalid metadata near "${rest}".`);
      break;
    }
    const fieldName = field[0].slice(0, -1);
    rest = rest.slice(field[0].length);
    let value: string;
    if (rest.startsWith('"')) {
      const quoted = /^"(?:[^"\\\r\n]|\\.)*"/.exec(rest);
      if (!quoted) {
        error('RUNES003', `Unterminated quoted value for ${fieldName}.`);
        break;
      }
      try { value = JSON.parse(quoted[0]) as string; }
      catch {
        error('RUNES003', `Invalid JSON string for ${fieldName}.`);
        break;
      }
      rest = rest.slice(quoted[0].length);
      if (rest && !/^\s/.test(rest)) {
        error('RUNES003', 'Metadata fields must be separated by whitespace.');
        break;
      }
    } else {
      const token = /^\S+/.exec(rest);
      if (!token) {
        error('RUNES003', `Missing value for ${fieldName}.`);
        break;
      }
      value = token[0];
      rest = rest.slice(value.length);
    }
    if (!['id', 'feature', 'label'].includes(fieldName)) error('RUNES003', `Unknown metadata key "${fieldName}".`);
    if (fields.has(fieldName)) error('RUNES003', `Duplicate metadata key "${fieldName}".`);
    fields.set(fieldName, value);
    rest = rest.trimStart();
  }
  const id = fields.get('id');
  if (id !== undefined && !slug.test(id)) error('RUNES003', 'id must be a nonempty slug using letters, digits, dot, underscore, colon, slash or hyphen.');
  const features = fields.has('feature') ? fields.get('feature')!.split(',') : [];
  if (features.some(value => !slug.test(value)) || new Set(features).size !== features.length) {
    error('RUNES003', 'feature must contain unique, nonempty comma-separated slugs.');
  }
  const label = fields.get('label');
  if (label !== undefined && (!label.trim() || /[\r\n\u0000-\u001f]/.test(label))) {
    error('RUNES003', 'label must be nonempty and contain no control characters.');
  }
  if (diagnostics.length) return { diagnostics };
  return {
    marker: { name, role: role as MarkerRole, features: features.sort(), range,
      ...(id !== undefined ? { id } : {}), ...(label !== undefined ? { label } : {}) },
    diagnostics,
  };
}
