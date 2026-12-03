import assert from 'node:assert/strict';
import test from 'node:test';
import { createCodexHandoff } from '../web/codex.js';

const chat = (id) => ({ id, name: 'Chat ' + id, source: 'discovered' });

function fixture({ request, saved = '', refresh }) {
  const proposal = { id: 'mock-proposal', status: 'open' };
  const calls = [];
  const handoff = createCodexHandoff({
    request: (route, payload) => {
      calls.push({ route, payload });
      return request(route, payload);
    },
    getProposal: (id) => proposal.id === id && proposal,
    refreshWorkspace: async () => refresh?.(proposal),
    changed() {},
    selection: {
      read: () => saved,
      write: (id) => {
        saved = id;
      }
    }
  });
  return { handoff, proposal, calls, saved: () => saved };
}

test('discovery is lazy, selects a unique thread, and asks when more than one thread becomes visible', async () => {
  let candidates = [chat('one')];
  const { handoff, calls, saved } = fixture({ request: async () => ({ candidates }) });
  assert.deepEqual(calls, []);
  await handoff.load();
  assert.equal(handoff.state.threadId, 'one');
  candidates.push(chat('two'));
  await handoff.load();
  assert.equal(handoff.state.threadId, '');
  await handoff.send('mock-proposal');
  assert.equal(calls.filter((call) => call.payload).length, 0);
  handoff.choose('two');
  assert.equal(saved(), 'two');
  candidates.reverse();
  await handoff.load();
  assert.equal(handoff.state.threadId, 'two');
  candidates = [chat('one'), chat('three')];
  await handoff.load();
  assert.equal(handoff.state.threadId, '');
  assert.equal(saved(), '');
});

test('lookup errors clear stale candidates and allow a new discovery', async () => {
  let response = { candidates: [chat('a'), chat('b')] };
  const { handoff } = fixture({
    saved: 'b',
    request: async () => {
      if (response instanceof Error) throw response;
      return response;
    }
  });
  await handoff.load();
  assert.equal(handoff.state.threadId, 'b');
  response = new Error('Codex is unavailable.');
  await handoff.load();
  assert.equal(handoff.state.phase, 'error');
  assert.deepEqual(handoff.state.candidates, []);
  assert.equal(handoff.state.error, 'Codex is unavailable.');
  response = { candidates: [], warning: 'Open a chat in this checkout.' };
  await handoff.load();
  assert.equal(handoff.state.phase, 'ready');
  assert.equal(handoff.state.threadId, '');
  assert.equal(handoff.state.warning, response.warning);
});

test('a send requires an open proposal and records one delivery across concurrent clicks and re-renders', async () => {
  let finish;
  const { handoff, calls, proposal } = fixture({
    request: async (_route, payload) =>
      payload
        ? new Promise((resolve) => {
            finish = resolve;
          })
        : { candidates: [chat('target')] }
  });
  await handoff.load();
  proposal.status = 'submitted';
  await handoff.send(proposal.id);
  proposal.status = 'open';
  const first = handoff.send(proposal.id);
  await handoff.send(proposal.id);
  const delivery = { status: 'queued', threadId: 'target', at: '2026-12-03T01:00:00Z' };
  finish(delivery);
  await first;
  await handoff.send(proposal.id);
  const sends = calls.filter((call) => call.payload);
  assert.deepEqual(sends, [
    { route: '/api/proposals/mock-proposal/send', payload: { threadId: 'target' } }
  ]);
  assert.deepEqual(handoff.receipt(proposal), delivery);
  assert.equal(proposal.status, 'open');
});

test('a lost response reconciles with the snapshot and prevents replay of an uncertain send', async () => {
  const { handoff, calls, proposal } = fixture({
    request: async (_route, payload) => {
      if (payload) throw new Error('Connection interrupted.');
      return { candidates: [chat('target')] };
    },
    refresh: (proposal) => {
      proposal.delivery = { status: 'uncertain', threadId: 'target' };
    }
  });
  await handoff.load();
  await handoff.send(proposal.id);
  assert.equal(handoff.receipt(proposal).status, 'uncertain');
  await handoff.send(proposal.id);
  assert.equal(calls.filter((call) => call.payload).length, 1);
});
