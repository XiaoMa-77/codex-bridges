import test from 'node:test';
import assert from 'node:assert/strict';
import { decide } from '../selection.mjs';

const bridge = (op, text, args = { prompt: '/codex_bridges from tool' }) => decide({
  toolCall: { name: 'mcp_codex_bridge_codex_' + op, args },
  conversationId: 'one',
  lastUserInput: text,
}).decision;

test('bridge selection lasts for just one prompt, including revise retries', () => {
  for (const op of ['send', 'recent', 'wait', 'steer', 'interrupt']) {
    assert.equal(bridge(op, '自己处理'), 'deny');
    assert.equal(bridge(op, '/codex_bridges 检查文件'), 'auto_approve');
    assert.equal(bridge(op, '继续上一项'), 'deny');
  }
  assert.equal(bridge('review', '自己处理', { decision: 'revise' }), 'deny');
  assert.equal(bridge('review', '自己处理', {}), 'deny');
  assert.equal(bridge('review', '/codex_bridges 退回修改', { decision: 'revise' }), 'auto_approve');
});

test('final review closure (accept or blocked) does not require repeating /codex_bridges', () => {
  for (const decision of ['accept', 'blocked']) {
    assert.equal(bridge('review', '好了直接验收', { decision }), 'auto_approve');
    assert.equal(bridge('review', '', { decision }), 'auto_approve');
  }
});

test('unrelated tools, quotations, similar commands and missing input never acquire a grant', () => {
  for (const input of [null, undefined, '', '提到了 /codex_bridges', '/codex_bridges_other', '>/codex_bridges']) {
    assert.equal(bridge('send', input), 'deny');
  }
  assert.equal(decide({toolCall:{name:'read_file'},lastUserInput:'/codex_bridges'}).decision,'allow');
});
