#!/usr/bin/env node
'use strict';

/* ============================================================
   Double J's Arcade — Zero-Dependency Multi-Context CDP Browser Driver
   Does:    Launches local Chrome/Edge headless via Chrome DevTools Protocol
            (Node >=24 built-in WebSocket) and manages N isolated browser
            contexts (separate storage/cookies/sockets) with desktop/mobile
            viewport emulation, error/HTTP logging, layout checks, and PNG
            screenshots.
   Expects: Node.js >=24.0.0 and local Chrome or Edge binary (or CHROME_PATH).
   Writes:  Temporary browser profile under scratch/ (cleaned up on close)
            plus optional PNG screenshots to caller-supplied paths.
   ============================================================ */

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_BROWSER_CANDIDATES = [
  process.env.CHROME_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter(Boolean);

function findBrowserExecutable() {
  for (const candidate of DEFAULT_BROWSER_CANDIDATES) {
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error(`No Chrome/Edge executable found. Checked: ${DEFAULT_BROWSER_CANDIDATES.join(', ')}`);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class CdpPage {
  constructor(browser, { name, targetId, sessionId, browserContextId, width, height, mobile }) {
    this.browser = browser;
    this.name = name;
    this.targetId = targetId;
    this.sessionId = sessionId;
    this.browserContextId = browserContextId;
    this.width = width;
    this.height = height;
    this.mobile = Boolean(mobile);
    this.consoleErrors = [];
    this.pageErrors = [];
    this.httpErrors = [];
    this.url = 'about:blank';
  }

  send(method, params = {}) {
    return this.browser._send(method, params, this.sessionId);
  }

  async init() {
    await this.send('Page.enable');
    await this.send('Runtime.enable');
    await this.send('Network.enable');
    await this.send('Emulation.setDeviceMetricsOverride', {
      width: this.width,
      height: this.height,
      deviceScaleFactor: 1,
      mobile: this.mobile,
      screenWidth: this.width,
      screenHeight: this.height,
    });
    if (this.mobile) {
      await this.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    }
  }

  clearDiagnostics() {
    this.consoleErrors.length = 0;
    this.pageErrors.length = 0;
    this.httpErrors.length = 0;
  }

  async goto(url, settleMs = 450) {
    this.url = url;
    await this.send('Page.navigate', { url });
    await this.waitFor(() => document.readyState === 'complete', 10000).catch(() => {});
    if (settleMs > 0) await sleep(settleMs);
  }

  async reload(settleMs = 600) {
    await this.send('Page.reload', { ignoreCache: false });
    await this.waitFor(() => document.readyState === 'complete', 10000).catch(() => {});
    if (settleMs > 0) await sleep(settleMs);
  }

  async eval(fnOrExpr, ...args) {
    const expression = typeof fnOrExpr === 'function'
      ? `(${fnOrExpr.toString()})(${args.map((a) => JSON.stringify(a)).join(',')})`
      : String(fnOrExpr);
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res && res.exceptionDetails) {
      const desc = (res.exceptionDetails.exception && res.exceptionDetails.exception.description)
        || res.exceptionDetails.text
        || 'Runtime.evaluate exception';
      throw new Error(`[${this.name}] eval error: ${desc}`);
    }
    return res && res.result ? res.result.value : undefined;
  }

  async waitFor(predicate, timeoutMs = 8000, pollMs = 120, args = []) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        const val = typeof predicate === 'string'
          ? await this.eval((sel) => {
              const el = document.querySelector(sel);
              if (!el) return false;
              const style = window.getComputedStyle(el);
              if (style.display === 'none' || style.visibility === 'hidden' || el.classList.contains('hidden')) return false;
              const rect = el.getBoundingClientRect();
              return rect.width > 0 && rect.height > 0;
            }, predicate)
          : await this.eval(predicate, ...(Array.isArray(args) ? args : []));
        if (val) return val;
      } catch (_err) {
        // Page may be mid-navigation; retry until deadline
      }
      await sleep(pollMs);
    }
    throw new Error(`[${this.name}] waitFor timed out after ${timeoutMs}ms`);
  }

  async click(selector, timeoutMs = 5000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const clicked = await this.eval((sel) => {
        const el = document.querySelector(sel);
        if (!el) return { ok: false, reason: 'missing' };
        const style = window.getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden' || el.classList.contains('hidden')) {
          return { ok: false, reason: 'hidden' };
        }
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) return { ok: false, reason: 'zero_size' };
        if (el.disabled) return { ok: false, reason: 'disabled' };
        el.scrollIntoView({ block: 'center', inline: 'center' });
        el.click();
        return { ok: true };
      }, selector);
      if (clicked && clicked.ok) return true;
      await sleep(100);
    }
    throw new Error(`[${this.name}] click(${selector}) timed out after ${timeoutMs}ms`);
  }

  async fill(selector, value) {
    const ok = await this.eval((sel, val) => {
      const el = document.querySelector(sel);
      if (!el) return false;
      el.focus();
      el.value = String(val);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    }, selector, value);
    if (!ok) throw new Error(`[${this.name}] fill(${selector}): element not found`);
  }

  async select(selector, value) {
    const ok = await this.eval((sel, val) => {
      const el = document.querySelector(sel);
      if (!el) return false;
      el.value = String(val);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    }, selector, value);
    if (!ok) throw new Error(`[${this.name}] select(${selector}): element not found`);
  }

  async checkLayout(contextLabel = '') {
    return this.eval((label) => {
      const docEl = document.documentElement;
      const body = document.body;
      const innerW = window.innerWidth;
      const innerH = window.innerHeight;
      const scrollW = Math.max(docEl ? docEl.scrollWidth : 0, body ? body.scrollWidth : 0);
      const horizontalOverflowPx = Math.max(0, Math.round(scrollW - innerW));

      const clippedButtons = [];
      const buttons = document.querySelectorAll('button, a.btn, a.btn-primary, a.btn-secondary, input[type="text"], input[type="number"]');
      for (const el of buttons) {
        const style = window.getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) continue;
        if (el.closest('.hidden')) continue;
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        if (rect.right > innerW + 4 || rect.left < -4) {
          clippedButtons.push({
            id: el.id || '',
            cls: String(el.className || '').slice(0, 60),
            text: String(el.textContent || el.placeholder || '').trim().slice(0, 40),
            left: Math.round(rect.left),
            right: Math.round(rect.right),
            innerW,
          });
        }
      }

      const toasts = [];
      for (const id of ['toastBanner', 'hostToast', 'phoneToast', 'carToast', 'joinError']) {
        const el = document.getElementById(id);
        if (!el) continue;
        const style = window.getComputedStyle(el);
        if (style.display !== 'none' && !el.classList.contains('hidden') && el.textContent.trim()) {
          toasts.push({ id, text: el.textContent.trim().slice(0, 140) });
        }
      }

      return {
        label,
        innerW,
        innerH,
        horizontalOverflowPx,
        clippedButtons: clippedButtons.slice(0, 5),
        toasts,
      };
    }, contextLabel);
  }

  async screenshot(filePath) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const res = await this.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(filePath, Buffer.from(res.data, 'base64'));
    return filePath;
  }

  async close() {
    try {
      await this.browser._send('Target.closeTarget', { targetId: this.targetId });
    } catch (_err) {
      // Ignore close race
    }
    try {
      await this.browser._send('Target.disposeBrowserContext', { browserContextId: this.browserContextId });
    } catch (_err) {
      // Ignore dispose race
    }
    this.browser._pagesBySession.delete(this.sessionId);
  }
}

class CdpBrowser {
  constructor(proc, ws, userDataDir) {
    this.proc = proc;
    this.ws = ws;
    this.userDataDir = userDataDir;
    this._nextId = 1;
    this._pending = new Map();
    this._pagesBySession = new Map();
    this._closed = false;

    ws.onmessage = (event) => {
      let msg;
      try {
        msg = JSON.parse(typeof event.data === 'string' ? event.data : event.data.toString());
      } catch (_err) {
        return;
      }
      if (msg.id && this._pending.has(msg.id)) {
        const { resolve, reject } = this._pending.get(msg.id);
        this._pending.delete(msg.id);
        if (msg.error) {
          reject(new Error(`CDP ${msg.error.code}: ${msg.error.message}`));
        } else {
          resolve(msg.result);
        }
        return;
      }
      if (msg.sessionId && this._pagesBySession.has(msg.sessionId)) {
        const page = this._pagesBySession.get(msg.sessionId);
        this._handlePageEvent(page, msg.method, msg.params || {});
      }
    };
  }

  _handlePageEvent(page, method, params) {
    if (method === 'Runtime.exceptionThrown') {
      const details = params.exceptionDetails || {};
      const desc = (details.exception && details.exception.description) || details.text || 'Uncaught exception';
      page.pageErrors.push({ url: page.url, message: String(desc).slice(0, 300), at: Date.now() });
    } else if (method === 'Runtime.consoleAPICalled' && params.type === 'error') {
      const args = Array.isArray(params.args)
        ? params.args.map((a) => (a.value !== undefined ? String(a.value) : (a.description || a.type))).join(' ')
        : '';
      page.consoleErrors.push({ url: page.url, message: args.slice(0, 300), at: Date.now() });
    } else if (method === 'Network.responseReceived' && params.response && params.response.status >= 400) {
      page.httpErrors.push({
        url: params.response.url,
        status: params.response.status,
        pageUrl: page.url,
        at: Date.now(),
      });
    }
  }

  _send(method, params = {}, sessionId = undefined) {
    if (this._closed) return Promise.reject(new Error('CdpBrowser is closed'));
    const id = this._nextId++;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this._pending.has(id)) {
          this._pending.delete(id);
          reject(new Error(`CDP timeout waiting for ${method}`));
        }
      }, 15000);
      this._pending.set(id, {
        resolve: (val) => { clearTimeout(timer); resolve(val); },
        reject: (err) => { clearTimeout(timer); reject(err); },
      });
      this.ws.send(JSON.stringify(payload));
    });
  }

  async newPage({ name = 'page', width = 1440, height = 900, mobile = false } = {}) {
    const { browserContextId } = await this._send('Target.createBrowserContext');
    const { targetId } = await this._send('Target.createTarget', {
      url: 'about:blank',
      browserContextId,
    });
    const { sessionId } = await this._send('Target.attachToTarget', {
      targetId,
      flatten: true,
    });
    const page = new CdpPage(this, { name, targetId, sessionId, browserContextId, width, height, mobile });
    this._pagesBySession.set(sessionId, page);
    await page.init();
    return page;
  }

  async close() {
    if (this._closed) return;
    this._closed = true;
    try { this.ws.close(); } catch (_err) { /* ignore */ }
    const exitPromise = new Promise((resolve) => {
      if (this.proc.exitCode !== null) return resolve();
      this.proc.once('exit', resolve);
      setTimeout(resolve, 3000);
    });
    try { this.proc.kill(); } catch (_err) { /* ignore */ }
    await exitPromise;
    // Windows Chrome child processes occasionally hold profile locks for ~200ms after exit
    for (let i = 0; i < 6; i += 1) {
      try {
        fs.rmSync(this.userDataDir, { recursive: true, force: true });
        break;
      } catch (_err) {
        await sleep(150);
      }
    }
  }
}

async function launchBrowser({ profileBaseDir = path.join(process.cwd(), 'scratch') } = {}) {
  const executable = findBrowserExecutable();
  fs.mkdirSync(profileBaseDir, { recursive: true });
  const userDataDir = fs.mkdtempSync(path.join(profileBaseDir, 'cdp-profile-'));

  const proc = spawn(executable, [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows',
    '--autoplay-policy=no-user-gesture-required',
    '--mute-audio',
    '--remote-debugging-port=0',
    `--user-data-dir=${userDataDir}`,
    'about:blank',
  ], { stdio: ['ignore', 'pipe', 'pipe'] });

  const wsUrl = await new Promise((resolve, reject) => {
    let stderr = '';
    const timer = setTimeout(() => {
      try { proc.kill(); } catch (_e) { /* ignore */ }
      reject(new Error(`Timed out waiting for headless Chrome DevTools URL.\nSTDERR:\n${stderr}`));
    }, 15000);
    proc.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
      const match = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (match) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    });
    proc.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Chrome exited prematurely with code ${code}.\nSTDERR:\n${stderr}`));
    });
  });

  const ws = await new Promise((resolve, reject) => {
    const socket = new WebSocket(wsUrl);
    const timer = setTimeout(() => reject(new Error('Timed out connecting to CDP WebSocket')), 8000);
    socket.onopen = () => { clearTimeout(timer); resolve(socket); };
    socket.onerror = (err) => { clearTimeout(timer); reject(err); };
  });

  return new CdpBrowser(proc, ws, userDataDir);
}

module.exports = {
  launchBrowser,
  findBrowserExecutable,
  sleep,
};
