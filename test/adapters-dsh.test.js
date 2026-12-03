const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { parseEvents, slugToCwd } = require('../src/adapters/dsh');

// Helpers building REAL DSH v3 event lines: {"type":...,"seq":N,"time":<ms>,"data":{...}}
const J = (o) => JSON.stringify(o);
let seq = 0;
const ev = (type, time, data) => J({ type, seq: ++seq, time, data });
const contentArr = (items) => { const o = {}; items.forEach((b, i) => { o[i] = b; }); return o; };

const T0 = 1790695532908;

describe('dsh adapter (real session.v3 schema)', () => {
  it('maps user/message text blocks to prompt events (numeric-keyed content)', () => {
    const jsonl = [
      ev('user/message', T0 + 1000, { role: 'user', content: contentArr([{ type: 'text', text: 'hello world' }]) }),
    ].join('\n');
    const trace = parseEvents(jsonl, { sessionId: 'abc', cwd: '/home/test', sourcePath: '/tmp/x' });
    assert.equal(trace.events.length, 1);
    assert.equal(trace.events[0].kind, 'prompt');
    assert.equal(trace.events[0].role, 'user');
    assert.equal(trace.events[0].text, 'hello world');
    assert.equal(trace.events[0].ts, T0 + 1000);
  });

  it('maps assistant/message text block to response, ignores reasoning block', () => {
    const jsonl = [
      ev('assistant/message', T0 + 2000, { message: { source: { model: 'Qwen3.8' }, content: contentArr([
        { type: 'reasoning', text: 'thinking…' },
        { type: 'text', text: 'I can help' },
      ]) } }),
    ].join('\n');
    const trace = parseEvents(jsonl, { sessionId: 'abc', cwd: '/home/test', sourcePath: '/tmp/x' });
    assert.equal(trace.events.length, 1);
    assert.equal(trace.events[0].kind, 'response');
    assert.equal(trace.events[0].text, 'I can help');
    assert.equal(trace.model, 'Qwen3.8'); // from message.source when no model/selection seen
  });

  it('merges tool/call + tool/result into one tool event with ok=true', () => {
    const jsonl = [
      ev('tool/call', T0 + 3000, { callId: 'c1', name: 'bash', arguments: '{"command":"ls"}' }),
      ev('tool/result', T0 + 3500, { message: { source: { kind: 'tool', callId: 'c1' }, content: contentArr([{ type: 'tool-result', toolCallId: 'c1', content: 'file1', isError: false }]) } }),
    ].join('\n');
    const trace = parseEvents(jsonl, { sessionId: 'abc', cwd: '/home/test', sourcePath: '/tmp/x' });
    assert.equal(trace.events.length, 1);
    assert.equal(trace.events[0].kind, 'tool');
    assert.equal(trace.events[0].name, 'bash');
    assert.equal(trace.events[0].ok, true);
    assert.equal(trace.events[0].meta.callId, 'c1');
  });

  it('tool/result with isError=true sets ok=false', () => {
    const jsonl = [
      ev('tool/call', T0 + 3000, { callId: 'c2', name: 'bash', arguments: '{}' }),
      ev('tool/result', T0 + 3500, { message: { source: { kind: 'tool', callId: 'c2' }, content: contentArr([{ type: 'tool-result', toolCallId: 'c2', isError: true }]) } }),
    ].join('\n');
    const trace = parseEvents(jsonl, { sessionId: 'abc', cwd: '/home/test', sourcePath: '/tmp/x' });
    assert.equal(trace.events.length, 1);
    assert.equal(trace.events[0].ok, false);
  });

  it('command/run + command/done produce a command event with ok flag', () => {
    const jsonl = [
      ev('command/run', T0 + 4000, { commandId: 'k1', name: 'bash', args: 'npm test' }),
      ev('command/done', T0 + 4500, { commandId: 'k1', kind: 'success', text: 'PASS' }),
    ].join('\n');
    const trace = parseEvents(jsonl, { sessionId: 'abc', cwd: '/home/test', sourcePath: '/tmp/x' });
    assert.equal(trace.events.length, 1);
    assert.equal(trace.events[0].kind, 'command');
    assert.equal(trace.events[0].text, 'npm test');
    assert.equal(trace.events[0].ok, true);
  });

  it('command/done kind:error sets ok=false', () => {
    const jsonl = [
      ev('command/run', T0 + 4000, { commandId: 'k2', name: 'bash', args: 'false' }),
      ev('command/done', T0 + 4500, { commandId: 'k2', kind: 'error', text: 'exit 1' }),
    ].join('\n');
    const trace = parseEvents(jsonl, { sessionId: 'abc', cwd: '/home/test', sourcePath: '/tmp/x' });
    assert.equal(trace.events[0].ok, false);
  });

  it('approval/asked + approval/decided produce an approval event with decision', () => {
    const jsonl = [
      ev('approval/asked', T0 + 5000, { id: 'a1', toolName: 'bash', reason: 'escalate to danger-full-access' }),
      ev('approval/decided', T0 + 5500, { id: 'a1', outcome: 'allowed-once' }),
    ].join('\n');
    const trace = parseEvents(jsonl, { sessionId: 'abc', cwd: '/home/test', sourcePath: '/tmp/x' });
    assert.equal(trace.events.length, 1);
    assert.equal(trace.events[0].kind, 'approval');
    assert.equal(trace.events[0].name, 'bash');
    assert.equal(trace.events[0].text, 'escalate to danger-full-access');
    assert.equal(trace.events[0].ok, true);
  });

  it('approval/decided denied sets ok=false', () => {
    const jsonl = [
      ev('approval/asked', T0 + 5000, { id: 'a2', toolName: 'bash', reason: 'risky' }),
      ev('approval/decided', T0 + 5500, { id: 'a2', outcome: 'rejected' }),
    ].join('\n');
    const trace = parseEvents(jsonl, { sessionId: 'abc', cwd: '/home/test', sourcePath: '/tmp/x' });
    assert.equal(trace.events[0].ok, false);
  });

  it('model/selection sets model and produces no event', () => {
    const jsonl = [ev('model/selection', T0 + 10, { provider: 'ollama', model: 'Qwen3.8-abliterated:27b' })].join('\n');
    const trace = parseEvents(jsonl, { sessionId: 'abc', cwd: '/home/test', sourcePath: '/tmp/x' });
    assert.equal(trace.model, 'Qwen3.8-abliterated:27b');
    assert.equal(trace.events.length, 0);
  });

  it('session event supplies real cwd and startedAt (createdAt epoch ms -> ISO)', () => {
    const jsonl = [J({ type: 'session', version: 3, id: 'session-455', createdAt: T0, cwd: '/home/raja' })].join('\n');
    const trace = parseEvents(jsonl, { sessionId: 'ignored', cwd: '/wrong/slug', sourcePath: '/tmp/x' });
    assert.equal(trace.cwd, '/home/raja'); // event overrides the (approximate) slug
    assert.equal(trace.startedAt, new Date(T0).toISOString());
    assert.equal(trace.harness, 'dsh');
    assert.equal(trace.events.length, 0);
  });

  it('skips malformed / blank lines without throwing', () => {
    const jsonl = [
      'not json at all',
      ev('user/message', T0 + 1000, { role: 'user', content: contentArr([{ type: 'text', text: 'valid' }]) }),
      '{broken',
      '',
      ev('assistant/message', T0 + 2000, { message: { content: contentArr([{ type: 'text', text: 'also valid' }]) } }),
    ].join('\n');
    const trace = parseEvents(jsonl, { sessionId: 'abc', cwd: '/home/test', sourcePath: '/tmp/x' });
    assert.equal(trace.events.length, 2);
    assert.equal(trace.events[0].kind, 'prompt');
    assert.equal(trace.events[1].kind, 'response');
  });

  it('full realistic session maps end-to-end into a canonical Trace', () => {
    const jsonl = [
      J({ type: 'session', version: 3, id: 'session-full', createdAt: T0, cwd: '/home/raja/proj' }),
      ev('model/selection', T0 + 5, { provider: 'ollama', model: 'Qwen3.8' }),
      ev('user/message', T0 + 100, { role: 'user', content: contentArr([{ type: 'text', text: 'list files' }]) }),
      ev('tool/call', T0 + 200, { callId: 'c1', name: 'bash', arguments: '{"command":"ls"}' }),
      ev('tool/result', T0 + 300, { message: { source: { kind: 'tool', callId: 'c1' }, content: contentArr([{ type: 'tool-result', toolCallId: 'c1', content: 'a b', isError: false }]) } }),
      ev('assistant/message', T0 + 400, { message: { content: contentArr([{ type: 'text', text: 'Found 2 files' }]) } }),
      ev('command/run', T0 + 500, { commandId: 'k1', name: 'bash', args: 'cat a' }),
      ev('command/done', T0 + 501, { commandId: 'k1', kind: 'error', text: 'missing' }),
    ].join('\n');
    const trace = parseEvents(jsonl, { sessionId: 'full', cwd: '/proj', sourcePath: '/x' });
    assert.equal(trace.harness, 'dsh');
    assert.equal(trace.sessionId, 'full');
    assert.equal(trace.model, 'Qwen3.8');
    assert.equal(trace.cwd, '/home/raja/proj');
    assert.equal(trace.startedAt, new Date(T0).toISOString());
    const kinds = trace.events.map((e) => e.kind);
    assert.deepEqual(kinds, ['prompt', 'tool', 'response', 'command']);
    assert.equal(trace.events[1].ok, true);  // tool succeeded
    assert.equal(trace.events[3].ok, false); // command errored
  });

  describe('slugToCwd fallback (only used when the session event lacks cwd)', () => {
    it('replaces -- separators with /', () => {
      assert.equal(slugToCwd('--home--raja--proj'), '/home/raja/proj');
    });
    it('handles a plain slug', () => {
      assert.equal(slugToCwd('simple'), 'simple');
    });
  });
});
