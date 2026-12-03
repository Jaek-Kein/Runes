import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzeSource } from '../dist/index.js';
import { mark } from './helpers.mjs';

test('attaches semantic metadata to exported functions with precise locations', () => {
  const text = '// # £login.http feature=checkout,auth id=auth.request label="Create a session"\nexport async function login() { return fetch("/api/login"); }';
  const result = analyzeSource(text, 'src/api.ts');
  assert.deepEqual(result.diagnostics, []);
  assert.equal(result.nodes.length, 1);
  const node = result.nodes[0];
  assert.equal(node.id, 'auth.request');
  assert.equal(node.identity, 'explicit');
  assert.equal(node.label, 'Create a session');
  assert.equal(node.role, 'http');
  assert.deepEqual(node.features, ['auth', 'checkout']);
  assert.equal(node.marker.start.line, 1);
  assert.equal(node.declaration.start.line, 2);
  assert.equal(text.slice(node.declaration.start.offset, node.declaration.end.offset), text.split('\n')[1]);
  assert.equal(node.declaration.end.column, text.split('\n')[1].length + 1);
});

test('keeps explicit identity across a symbol rename and file move', () => {
  const before = analyzeSource(mark('login', 'auth.session'), 'old.ts').nodes[0];
  const after = analyzeSource(`\n\n${mark('createSession', 'auth.session')}`, 'new/api.ts').nodes[0];
  assert.equal(before.id, after.id);
  assert.notEqual(before.name, after.name);
  assert.notEqual(before.file, after.file);
});

test('accepts arrow variables, object stores, named classes, and nested declarations', () => {
  const result = analyzeSource(`
// # £useAuth.hook id=auth.hook
export const useAuth = () => null;
// # £session.store id=auth.store
const session = { user: null };
// # £LoginView.component id=auth.view
export class LoginView {}
function outer() {
  // # £submit.func id=auth.submit
  async function submit() {}
}
`);
  assert.deepEqual(result.diagnostics, []);
  assert.deepEqual(result.nodes.map(node => node.declarationKind), ['variable', 'variable', 'class', 'function']);
});

test('handles Unicode identifiers, BOM, CRLF, comments, and decorators', () => {
  const result = analyzeSource('\uFEFF// # £로그인.func id=auth.login\r\n\r\n/* explanation */\r\nexport async function 로그인() {}\r\n// # £View.component id=auth.view\r\n@component\r\nexport class View {}', 'page.ts');
  assert.deepEqual(result.diagnostics, []);
  assert.equal(result.nodes.length, 2);
  assert.equal(result.nodes[0].declaration.start.line, 4);
});

test('ignores marker text in strings, regex literals, template text and JSX text', () => {
  const text = [
    'const a = "// # £fake.func";',
    'const b = /\\/\\/ # £fake.func/;',
    'const c = `text',
    '// # £fake.func',
    '${1}',
    '// # £fake.func',
    '`;',
    'const d = <div>',
    '// # £fake.func',
    '<span title="// # £fake.func">hello</span>',
    '</div>;',
    mark('real'),
  ].join('\n');
  const result = analyzeSource(text, 'app.tsx');
  assert.deepEqual(result.diagnostics, []);
  assert.deepEqual(result.nodes.map(node => node.name), ['real']);
});

test('recognizes actual comments inside template and JSX expressions', () => {
  const result = analyzeSource([
    'const template = `value ${(() => {',
    '// # £inner.func id=test.inner',
    'function inner() {}',
    'return inner();',
    '})()}`;',
    'const view = <div>{(() => {',
    '// # £other.func id=test.other',
    'function other() {}',
    'return other();',
    '})()}</div>;',
  ].join('\n'), 'app.tsx');
  assert.deepEqual(result.diagnostics, []);
  assert.deepEqual(result.nodes.map(node => node.name), ['inner', 'other']);
});

test('rejects malformed headers, roles, and metadata', () => {
  for (const [header, code] of [
    ['#£login.func id=x', 'RUNES001'],
    ['# £login.magic id=x', 'RUNES002'],
    ['# £login.func id=x id=y', 'RUNES003'],
    ['# £login.func unknown=x', 'RUNES003'],
    ['# £login.func id=', 'RUNES003'],
    ['# £login.func id="bad id"', 'RUNES003'],
    ['# £login.func feature=auth,,cart', 'RUNES003'],
    ['# £login.func feature=auth,auth', 'RUNES003'],
    ['# £login.func label="unterminated', 'RUNES003'],
    ['# £login.func label="bad\\q"', 'RUNES003'],
    ['# £login.func label="x"id=a', 'RUNES003'],
    ['# £login.func label="\\n"', 'RUNES003'],
    ['# £login.func label=""', 'RUNES003'],
  ]) {
    const result = analyzeSource(`// ${header}\nfunction login() {}`);
    assert.ok(result.diagnostics.some(item => item.code === code), header);
    assert.equal(result.nodes.length, 0, header);
  }
});

test('supports escaped quotes in labels and metadata order', () => {
  const result = analyzeSource('// # £login.func label="Say \\"hello\\"" id=x\nfunction login() {}');
  assert.deepEqual(result.diagnostics, []);
  assert.equal(result.nodes[0].label, 'Say "hello"');
});

test('rejects inline and block marker placement', () => {
  for (const text of [
    'const a = 1; // # £login.func id=x\nfunction login() {}',
    '/* # £login.func id=x */\nfunction login() {}',
  ]) {
    const result = analyzeSource(text);
    assert.ok(result.diagnostics.some(item => item.code === 'RUNES004'));
    assert.equal(result.nodes.length, 0);
  }
});

test('does not attach through intervening executable code or to methods', () => {
  for (const text of [
    '// # £login.func id=x\nconsole.log("x");\nfunction login() {}',
    'class Client {\n// # £login.http id=x\nlogin() {}\n}',
    '// # £login.func id=x',
  ]) {
    assert.ok(analyzeSource(text).diagnostics.some(item => item.code === 'RUNES005'));
  }
});

test('rejects ambiguous, anonymous, uninitialized, and signature-only targets', () => {
  for (const text of [
    '// # £a.func id=x\nconst a = 1, b = 2;',
    '// # £a.func id=x\nconst { a } = { a: 1 };',
    '// # £a.func id=x\nexport default function() {}',
    '// # £a.func id=x\ndeclare function a(): void;',
    '// # £a.store id=x\ndeclare const a: number;',
  ]) {
    const result = analyzeSource(text);
    assert.ok(result.diagnostics.some(item => item.code === 'RUNES006'), text);
    assert.equal(result.nodes.length, 0);
  }
});

test('reports a stale symbol name and stacked markers', () => {
  const stale = analyzeSource('// # £old.func id=x\nfunction renamed() {}');
  assert.equal(stale.diagnostics[0].code, 'RUNES007');
  assert.equal(stale.nodes.length, 0);
  const stacked = analyzeSource('// # £a.func id=x\n// # £a.func id=y\nfunction a() {}');
  assert.ok(stacked.diagnostics.some(item => item.code === 'RUNES008'));
  assert.equal(stacked.nodes.length, 1);
});

test('accepts legacy markers with an explicitly unstable identity warning', () => {
  const result = analyzeSource('// # £login.http\nfunction login() {}', 'api.ts');
  assert.equal(result.diagnostics[0].code, 'RUNES009');
  assert.equal(result.diagnostics[0].severity, 'warning');
  assert.equal(result.nodes[0].identity, 'location');
  assert.match(result.nodes[0].id, /^location:api.ts:/);
});

test('syntax errors suppress recovered nodes without requiring dependencies or type checking', () => {
  const invalid = analyzeSource(`${mark('login')}\nconst broken = ;`);
  assert.ok(invalid.diagnostics.some(item => item.code === 'RUNES010'));
  assert.equal(invalid.nodes.length, 0);
  const valid = analyzeSource(`import missing from 'not-installed';\n${mark('login')}`);
  assert.deepEqual(valid.diagnostics, []);
  assert.equal(valid.nodes.length, 1);
});

test('handles incomplete edits without crashing on parser recovery nodes', () => {
  for (const source of ['const ;', 'export const', 'function (', 'const [ = ;', 'export class {', 'const a = <div>']) {
    const result = analyzeSource(`${mark('known')}\n${source}`, 'editing.tsx');
    assert.ok(result.diagnostics.some(item => item.code === 'RUNES010'), source);
    assert.equal(result.nodes.length, 0, source);
  }
});
