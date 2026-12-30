import test from 'node:test';
import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {readFileSync, existsSync, readdirSync} from 'node:fs';
import {join} from 'node:path';

const root = join(import.meta.dirname, '..');
const read = name => readFileSync(join(root, name), 'utf8');

test('Windows installer copies every browser asset referenced by the monitor', () => {
  const html = read('src/monitor/index.html');
  const installer = read('install.ps1');
  const copyList = installer.match(/foreach \(\$asset in ([^\r\n]+)\) \{/u)?.[1];
  assert.ok(copyList, 'installer asset manifest missing');
  const copied = new Set([...copyList.matchAll(/'([^']+)'/gu)].map(m=>m[1]));
  for (const [,name] of html.matchAll(/(?:src|href)="\/([^"#?]+)"/gu)) {
    assert.ok(existsSync(join(root,'src','monitor',name)), 'source missing: '+name);
    assert.ok(copied.has(name), 'installer omits: '+name);
  }
  assert.ok(copied.has('LICENSE-lobe-icons.txt'));
  assert.ok(copied.has('codex.svg'));
  assert.ok(copied.has('antigravity.svg'));
});

test('installer ships every runtime module from src without copying test fixtures', () => {
  const installer=read('install.ps1');
  const declared=installer.match(/\$modules = @\(([^\r\n]+)\)/u)?.[1];
  assert.ok(declared, 'runtime module manifest missing');
  const copied=new Set([...declared.matchAll(/'([^']+)'/gu)].map(m=>m[1]).filter(n=>!n.includes('/')));
  const source=new Set(readdirSync(join(root,'src')).filter(n=>n.endsWith('.mjs')));
  assert.deepEqual(copied,source);
  assert.ok(existsSync(join(root,'src','extract.py')));
  assert.match(installer,/Join-Path \$sourceRoot 'extract\.py'/u);
  assert.match(installer,/\$sourceRoot = Join-Path \$PSScriptRoot 'src'/u);
  assert.deepEqual(readdirSync(root).filter(n=>n.endsWith('.mjs')),[]);
});

test('new desktop shortcut is branded while native executable and MCP commands stay compatible', () => {
  const installer = read('desktop-host/install-desktop.ps1');
  assert.match(installer, /'Agent One\.lnk'/u);
  assert.match(installer, /'CodexBridges\.exe'/u);
  assert.match(read('README.md'), /\$codex-bridges/u);
  assert.match(read('README.zh-CN.md'), /\/codex_bridges/u);
});

test('Windows rejects a system-drive installation before writing files', {skip:process.platform!=='win32'}, () => {
  const result=spawnSync('pwsh.exe',['-NoProfile','-File',join(root,'Get-BridgeRoot.ps1'),
    '-InstallRoot',join(process.env.SystemRoot,'AgentOne')],{encoding:'utf8'});
  assert.ifError(result.error);
  assert.notEqual(result.status,0);
  assert.match(result.stderr,/非系统盘/);
});
