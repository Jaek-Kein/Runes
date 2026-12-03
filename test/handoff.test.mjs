import assert from 'node:assert/strict';
import test from 'node:test';
import { proposalCommand } from '../web/proposals.js';

test('desktop handoff keeps quoted executable, project and custom config as literal arguments', () => {
  const result = proposalCommand('proposal-id', {
    exe: "D:\\Runes (portable)\\Runes.exe",
    root: "C:\\Dev\\O'Brien $app",
    config: "configs/reviewer’s config.json"
  });
  assert.equal(result, "& 'D:\\Runes (portable)\\Runes.exe' proposal show 'proposal-id' 'C:\\Dev\\O''Brien $app' --config 'configs/reviewer'’s config.json' | Out-String");
});

test('desktop handoff uses the default config when omitted and the browser preserves its CLI example', () => {
  assert.equal(proposalCommand('123', { exe: 'Runes.exe', root: 'project' }),
    "& 'Runes.exe' proposal show '123' 'project' | Out-String");
  assert.equal(proposalCommand('123'), 'runes proposal show 123');
});
