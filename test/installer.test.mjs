import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, existsSync} from 'node:fs';
import {join} from 'node:path';

const root = join(import.meta.dirname, '..');
const read = name => readFileSync(join(root, name), 'utf8');

test('Windows installer copies every browser asset referenced by the monitor', () => {
  const html = read('monitor/index.html');
  const installer = read('install.ps1');
  const copyList = installer.match(/foreach \(\$asset in ([^\r\n]+)\) \{/u)?.[1];
  assert.ok(copyList, 'installer asset manifest missing');
  const copied = new Set([...copyList.matchAll(/'([^']+)'/gu)].map(m=>m[1]));
  for (const [,name] of html.matchAll(/(?:src|href)="\/([^"#?]+)"/gu)) {
    assert.ok(existsSync(join(root,'monitor',name)), 'source missing: '+name);
    assert.ok(copied.has(name), 'installer omits: '+name);
  }
  assert.ok(copied.has('LICENSE-lobe-icons.txt'));
  assert.ok(copied.has('codex.svg'));
  assert.ok(copied.has('antigravity.svg'));
});

test('new desktop shortcut is branded while native executable and MCP commands stay compatible', () => {
  const installer = read('desktop-host/install-desktop.ps1');
  assert.match(installer, /'AgentBridge One\.lnk'/u);
  assert.match(installer, /'CodexBridges\.exe'/u);
  assert.match(read('README.md'), /\$codex-bridges/u);
  assert.match(read('README.zh-CN.md'), /\/codex_bridges/u);
});
