import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// Scope worker-invoking grants to this user request, while allowing final review closure
// (accept/blocked) without re-requiring /codex_bridges.
// Do not inspect prior messages, tool output, or files in the project.
export function decide({ toolCall, lastUserInput }) {
  if (!/^mcp_codex_bridge_codex_(send|wait|review|recent|steer|interrupt)$/.test(toolCall?.name)) {
    return { decision: 'allow' };
  }
  if (toolCall.name === 'mcp_codex_bridge_codex_review' &&
      (toolCall.args?.decision === 'accept' || toolCall.args?.decision === 'blocked')) {
    return { decision: 'auto_approve' };
  }
  if (typeof lastUserInput === 'string' && /^\s*\/codex_bridges(?:\s|$)/u.test(lastUserInput)) {
    return { decision: 'auto_approve' };
  }
  return { decision: 'deny', reason: '本条消息未选择 /codex_bridges。请独立处理当前任务，不再尝试桥接。' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const input = JSON.parse(readFileSync(0, 'utf8'));
    process.stdout.write(JSON.stringify(decide(input)));
  } catch {
    process.stdout.write(JSON.stringify({ decision: 'deny', reason: '无法核实本条消息的桥接选择。' }));
  }
}
