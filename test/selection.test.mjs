import test from 'node:test';
import assert from 'node:assert/strict';
import { decide } from '../selection.mjs';

const bridge = (op, text) => decide({
  toolCall: { name: 'mcp_codex_bridge_codex_' + op, args: {prompt: '/codex_bridges from tool'} },
  conversationId: 'one',
  lastUserInput: text,
}).decision;

test('bridge selection lasts for just one prompt, including review and retries', () => {
  for (const op of ['send', 'recent', 'wait', 'review', 'steer', 'interrupt']) {
    assert.equal(bridge(op, '自己处理'), 'deny');
    assert.equal(bridge(op, '/codex_bridges 检查文件'), 'auto_approve');
    assert.equal(bridge(op, '继续上一项'), 'deny');
  }
});

test('unrelated tools, quotations, similar commands and missing input never acquire a grant', () => {
  for (const input of [null, undefined, '', '提到了 /codex_bridges', '/codex_bridges_other', '>/codex_bridges']) {
    assert.equal(bridge('send', input), 'deny');
  }
  assert.equal(decide({toolCall:{name:'read_file'},lastUserInput:'/codex_bridges'}).decision,'allow');
});
