import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { createInterface } from 'node:readline';

export class AppServer extends EventEmitter {
  #sequence = 0;
  #pending = new Map();
  #stderr = '';
  #closed = false;

  constructor(executable, cwd) {
    super();
    const env = Object.fromEntries(Object.entries(process.env).filter(
      ([key]) => !/^CODEX_/i.test(key) || key.toUpperCase() === 'CODEX_HOME',
    ));
    // Codex merges configured MCP tables. An empty table alone leaves the reverse bridge enabled.
    const args = ['app-server', '--listen', 'stdio://', '-c', 'mcp_servers={}',
      '-c', 'mcp_servers.codex_bridges={enabled=false,command="node"}', '-c', 'features.hooks=false'];
    this.child = spawn(executable, args, { cwd, env, windowsHide: true });
    this.child.stderr.setEncoding('utf8');
    this.child.stderr.on('data', chunk => { this.#stderr = (this.#stderr + chunk).slice(-2000); });
    this.child.stdin.on('error', error => this.#close(error));
    this.child.on('error', error => this.#close(error));
    this.child.on('exit', (code, signal) => this.#close(new Error(
      `Codex App Server exited (${code ?? signal}). ${this.#stderr.trim()}`,
    )));
    const lines = createInterface({ input: this.child.stdout, crlfDelay: Infinity });
    lines.on('line', line => this.#receive(line));
  }

  async initialize() {
    await this.request('initialize', { clientInfo: { name: 'antigravity_codex', version: '2.0.0' } });
    this.#write({ method: 'initialized' });
    // Use the user's configured provider. model/list only describes the built-in catalog.
    const { config } = await this.request('config/read', { includeLayers: false });
    this.mcpNames = Object.keys(config.mcp_servers??{});
    this.provider = config.model_provider ?? 'openai';
    this.model = config.model;
    this.effort = config.model_reasoning_effort;
    if (!this.model) {
      const { data } = await this.request('model/list', { limit: 50 });
      this.model = (data.find(model => model.isDefault) ?? data[0])?.model;
    }
    if (!this.model) throw new Error('Codex returned no available models. Check codex login status.');
  }

  request(method, params) {
    if (this.#closed) return Promise.reject(new Error('Codex App Server is disconnected.'));
    return new Promise((resolve, reject) => {
      const id = ++this.#sequence;
      const timer = setTimeout(() => {
        this.#close(new Error(`Codex App Server did not respond to ${method} within 30 seconds.`));
      }, 30000);
      this.#pending.set(id, { resolve, reject, timer });
      this.#write({ id, method, params });
    });
  }

  stop() {
    this.#close(new Error('Codex App Server stopped.'));
  }

  #write(message) {
    this.child.stdin.write(`${JSON.stringify(message)}\n`);
  }

  #receive(line) {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    if (message.method && message.id !== undefined) {
      // This headless client has no interactive approvals or elicitation UI.
      this.#write({ id: message.id, error: { code: -32000, message: 'Interactive requests are disabled.' } });
      return;
    }
    if (message.method) {
      this.emit('notification', message.method, message.params ?? {});
      return;
    }
    const request = this.#pending.get(message.id);
    if (!request) return;
    clearTimeout(request.timer);
    this.#pending.delete(message.id);
    if (message.error) request.reject(new Error(message.error.message));
    else request.resolve(message.result);
  }

  #close(error) {
    if (this.#closed) return;
    this.#closed = true;
    for (const { reject, timer } of this.#pending.values()) {
      clearTimeout(timer);
      reject(error);
    }
    this.#pending.clear();
    this.child.kill();
    this.emit('disconnect', error);
  }
}
