export const MARKER_ROLES = ['entry', 'component', 'func', 'hook', 'store', 'http'] as const;
export type MarkerRole = (typeof MARKER_ROLES)[number];

/** All coordinates are 1-based; offsets use UTF-16 and ranges are end-exclusive. */
export interface Position {
  line: number;
  column: number;
  offset: number;
}

export interface SourceRange {
  start: Position;
  end: Position;
}

export interface Diagnostic {
  code: string;
  severity: 'error' | 'warning';
  message: string;
  file: string;
  range: SourceRange;
}

export interface Marker {
  name: string;
  role: MarkerRole;
  id?: string;
  features: string[];
  label?: string;
  range: SourceRange;
}

export interface MarkerNode {
  id: string;
  identity: 'explicit' | 'location';
  name: string;
  role: MarkerRole;
  features: string[];
  label?: string;
  file: string;
  declarationKind: 'function' | 'variable' | 'class';
  marker: SourceRange;
  declaration: SourceRange;
}

export interface ScanResult {
  schemaVersion: '0.1';
  files: string[];
  nodes: MarkerNode[];
  diagnostics: Diagnostic[];
}
