import { lstat, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { analyzeSource } from './analyze.js';
import type { Diagnostic, ScanResult } from './types.js';

const extensions = /\.(?:[cm]?[jt]s|[jt]sx)$/i;
const declarationFile = /\.d\.[cm]?ts$/i;
const ignoredDirectories = new Set(['node_modules', '.git', 'dist', 'build', 'target', 'coverage', '.next', '.nuxt', '.runes', '.agents', '.codex', '.turbo', 'vendor']);
export interface RunesConfig {
  version: 1;
  include?: string[];
  exclude?: string[];
}
export interface ScanOptions {
  /** Relative to root; defaults to runes.config.json if present. */
  config?: string;
}
const slash = (value: string) => value.split(path.sep).join('/');
const inside = (root: string, candidate: string) => {
  const relative = path.relative(root, candidate);
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
};

export function validateConfig(value: unknown): RunesConfig {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Runes config must be an object.');
  const config = value as Record<string, unknown>;
  const unknown = Object.keys(config).filter(key => !['$schema', 'version', 'include', 'exclude'].includes(key));
  if (unknown.length) throw new Error(`Unknown config key(s): ${unknown.join(', ')}.`);
  if (config.$schema !== undefined && typeof config.$schema !== 'string') throw new Error('$schema must be a string.');
  if (config.version !== 1) throw new Error('Runes config version must be 1.');
  for (const key of ['include', 'exclude']) {
    const entries = config[key];
    if (entries !== undefined && (!Array.isArray(entries) || entries.some(item => typeof item !== 'string' || !item.trim() || /[*?\[\]{}]/.test(item)))) {
      throw new Error(`${key} must be an array of nonempty relative file/directory paths; globs are not supported.`);
    }
  }
  return config as unknown as RunesConfig;
}

// # £scanProject.func id=runes.scan-project feature=markers
export async function scanProject(root = '.', options: ScanOptions = {}): Promise<ScanResult> {
  return analyzeProject(root, options);
}

/** Consumers that need source evidence receive the exact text used for each inventory record. */
export async function analyzeProject(root: string, options: ScanOptions, collect?: (file: string, text: string) => void): Promise<ScanResult> {
  const base = path.resolve(root);
  if (!(await lstat(base)).isDirectory()) throw new Error(`Project root must be a directory: ${base}`);
  const configPath = path.resolve(base, options.config ?? 'runes.config.json');
  let config: RunesConfig = { version: 1 };
  try {
    config = validateConfig(JSON.parse((await readFile(configPath, 'utf8')).replace(/^\uFEFF/, '')));
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT' && !options.config)) throw error;
  }
  const resolveLocal = (value: string) => {
    if (path.isAbsolute(value)) throw new Error(`Config paths must be relative: ${value}`);
    const resolved = path.resolve(base, value);
    if (!inside(base, resolved)) throw new Error(`Config path escapes the project root: ${value}`);
    return resolved;
  };
  const excluded = (config.exclude ?? []).map(resolveLocal);
  const isExcluded = (value: string) => excluded.some(item => inside(item, value));
  const files = new Set<string>();
  const walk = async (entry: string) => {
    if (isExcluded(entry)) return;
    const info = await lstat(entry);
    if (info.isSymbolicLink()) return;
    if (info.isDirectory()) {
      if (entry !== base && ignoredDirectories.has(path.basename(entry))) return;
      const children = await readdir(entry);
      for (const child of children.sort()) await walk(path.join(entry, child));
    } else if (info.isFile() && extensions.test(entry) && !declarationFile.test(entry)) {
      files.add(entry);
    }
  };
  for (const entry of config.include ?? ['.']) {
    const resolved = resolveLocal(entry);
    // Do not traverse a symlink even if it is an intermediate include path component.
    const parts = path.relative(base, resolved).split(path.sep).filter(Boolean);
    let current = base;
    let linked = false;
    for (const part of parts) {
      current = path.join(current, part);
      if (ignoredDirectories.has(part) || (await lstat(current)).isSymbolicLink()) { linked = true; break; }
    }
    if (!linked) await walk(resolved);
  }
  const result: ScanResult = { schemaVersion: '0.1', files: [], nodes: [], diagnostics: [] };
  for (const file of [...files].sort()) {
    const relative = slash(path.relative(base, file));
    const source = await readFile(file, 'utf8');
    const analyzed = analyzeSource(source, relative);
    collect?.(relative, source);
    result.files.push(...analyzed.files);
    result.nodes.push(...analyzed.nodes);
    result.diagnostics.push(...analyzed.diagnostics);
  }
  const ids = new Map<string, typeof result.nodes>();
  for (const node of result.nodes) {
    const group = ids.get(node.id);
    if (group) group.push(node);
    else ids.set(node.id, [node]);
  }
  for (const [id, group] of ids) {
    if (group.length < 2) continue;
    for (const node of group) {
      const locations = group.filter(other => other !== node).map(other => `${other.file}:${other.marker.start.line}`);
      result.diagnostics.push({ code: 'RUNES011', severity: 'error', file: node.file, range: node.marker,
        message: `Duplicate id "${id}"; also used at ${locations.join(', ')}.` });
    }
  }
  const origin = { line: 1, column: 1, offset: 0 };
  const warn = (code: string, message: string): Diagnostic => ({ code, message, severity: 'warning', file: '.', range: { start: origin, end: origin } });
  if (!result.files.length) result.diagnostics.push(warn('RUNES012', 'No supported source files found. Check include/exclude paths.'));
  else if (!result.nodes.length && !result.diagnostics.some(item => item.severity === 'error')) {
    result.diagnostics.push(warn('RUNES013', 'No markers found. Add markers to feature boundaries before relying on this inventory.'));
  }
  result.diagnostics.sort((a, b) => a.file.localeCompare(b.file, 'en') || a.range.start.offset - b.range.start.offset || a.code.localeCompare(b.code, 'en'));
  return result;
}
