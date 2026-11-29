// Runs the Order Flow Board (a separate Node server) as a child of the hub, so one app starts both.
//   - a board already answering on its port (the standalone board app, or one started by hand) is used as it is;
//   - otherwise the bundled board server is started, restarted if it crashes (with a growing pause, and it gives up after
//     a few crashes in a short time instead of looping), and stopped when the hub stops.
// The hub is the long-lived process, so this child lives exactly as long as the hub does (see make-mac-app.mjs for why).
import { spawn as nodeSpawn } from 'node:child_process';
import { existsSync, mkdirSync, openSync } from 'node:fs';
import { dirname } from 'node:path';

/** The port of a local board address (http://localhost:5199), or null when the address is not this computer. */
export function localPort(url) {
  const m = /^http:\/\/(?:localhost|127\.0\.0\.1):(\d{2,5})\/?$/.exec(String(url).trim());
  return m ? Number(m[1]) : null;
}

export const MAX_CRASHES = 5; // within CRASH_WINDOW_MS, then it stays down and says so
export const CRASH_WINDOW_MS = 10 * 60_000;
export const backoffMs = crashes => Math.min(30_000, 1000 * 2 ** Math.max(0, crashes - 1));

export class BoardHost {
  /** state: off | absent | external | managed | failed | stopped */
  constructor({
    serverFile, url, cacheDir, logFile, nodePath = process.execPath, enabled = true,
    spawn = nodeSpawn, fetchFn = fetch, exists = existsSync, openLog = f => openSync(f, 'a'), mkdir = d => mkdirSync(d, { recursive: true }),
    setTimer = setTimeout, clearTimer = clearTimeout, now = Date.now, killGraceMs = 3000,
  }) {
    Object.assign(this, { serverFile, url, cacheDir, logFile, nodePath, enabled, spawn, fetchFn, exists, openLog, mkdir, setTimer, clearTimer, now, killGraceMs });
    this.state = 'off';
    this.child = null;
    this.crashes = [];
    this.restarts = 0;
    this.stopping = false;
    this.timer = null;
  }

  status() {
    return { mode: this.state, url: this.url, restarts: this.restarts };
  }

  /** true when something answers like the board on its port (its health page names the markets). */
  async alive() {
    try {
      const r = await this.fetchFn(`${this.url.replace(/\/$/, '')}/api/health`, { signal: AbortSignal.timeout(2000) });
      return r.ok && (await r.text()).includes('"markets"');
    } catch {
      return false;
    }
  }

  async start() {
    if (!this.enabled || localPort(this.url) == null) {
      this.state = 'off';
      return this.status();
    }
    if (await this.alive()) {
      this.state = 'external';
      return this.status();
    }
    if (!this.exists(this.serverFile)) {
      this.state = 'absent';
      return this.status();
    }
    this.launch();
    return this.status();
  }

  /** Called now and then: a board that was external and has gone away is taken over; nothing else changes. */
  async check() {
    if (this.stopping || this.state !== 'external') return;
    if (!(await this.alive()) && this.exists(this.serverFile)) this.launch();
  }

  launch() {
    const port = localPort(this.url);
    this.mkdir(this.cacheDir);
    this.mkdir(dirname(this.logFile));
    const fd = this.openLog(this.logFile);
    const child = this.spawn(this.nodePath, [this.serverFile], {
      env: { ...process.env, PORT: String(port), FLOW_CACHE_DIR: this.cacheDir },
      stdio: ['ignore', fd, fd],
    });
    this.child = child;
    this.state = 'managed';
    child.on('error', () => this.onExit(child));
    child.on('exit', () => this.onExit(child));
  }

  onExit(child) {
    if (child !== this.child) return; // an old child's late event
    this.child = null;
    if (this.stopping) {
      this.state = 'stopped';
      return;
    }
    const t = this.now();
    this.crashes = this.crashes.filter(x => t - x < CRASH_WINDOW_MS);
    this.crashes.push(t);
    if (this.crashes.length >= MAX_CRASHES) {
      this.state = 'failed';
      return;
    }
    this.restarts++;
    this.timer = this.setTimer(() => {
      this.timer = null;
      if (!this.stopping) this.launch();
    }, backoffMs(this.crashes.length));
    if (this.timer?.unref) this.timer.unref();
  }

  /** Stops the child it started (never an external board). Resolves when it is gone. */
  stop() {
    this.stopping = true;
    if (this.timer) {
      this.clearTimer(this.timer);
      this.timer = null;
    }
    const child = this.child;
    if (!child) return Promise.resolve();
    return new Promise(done => {
      let finished = false;
      const end = () => {
        if (finished) return;
        finished = true;
        this.clearTimer(kill);
        done();
      };
      const kill = this.setTimer(() => {
        try { child.kill('SIGKILL'); } catch { /* already gone */ }
        end();
      }, this.killGraceMs);
      child.on('exit', end);
      try {
        child.kill('SIGTERM');
      } catch {
        end();
      }
    });
  }
}
