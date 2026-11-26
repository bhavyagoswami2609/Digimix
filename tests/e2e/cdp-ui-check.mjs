#!/usr/bin/env node
// Free local headless Chrome CDP UI verification helper for Deckhand (M4).
// Uses local `vite preview` + local Google Chrome `--headless=new` with built-in fake camera stream.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WORKSPACE_ROOT = path.resolve(__dirname, '../..');
const CHROME_PATH =
  process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function startVitePreview() {
  const proc = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', '0', '--strictPort'], {
    cwd: WORKSPACE_ROOT,
    stdio: ['ignore', 'pipe', 'pipe']
  });

  const url = await new Promise((resolve, reject) => {
    let output = '';
    const timer = setTimeout(() => reject(new Error(`Timed out waiting for vite preview:\n${output}`)), 15000);

    const onData = (chunk) => {
      output += chunk.toString();
      const match = output.match(/http:\/\/127\.0\.0\.1:\d+/);
      if (match) {
        clearTimeout(timer);
        resolve(match[0]);
      }
    };

    proc.stdout.on('data', onData);
    proc.stderr.on('data', onData);
    proc.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`vite preview exited early (${code}):\n${output}`));
    });
  });

  return { proc, url };
}

async function startHeadlessChrome(userDataDir) {
  const proc = spawn(
    CHROME_PATH,
    [
      '--headless=new',
      '--remote-debugging-port=0',
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-gpu',
      `--user-data-dir=${userDataDir}`,
      'about:blank'
    ],
    {
      stdio: ['ignore', 'pipe', 'pipe']
    }
  );

  const wsUrl = await new Promise((resolve, reject) => {
    let stderr = '';
    const timer = setTimeout(() => reject(new Error(`Timed out waiting for Chrome CDP:\n${stderr}`)), 15000);

    proc.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
      const match = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (match) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    });

    proc.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Chrome exited early (${code}):\n${stderr}`));
    });
  });

  // Fetch page target WebSocket URL from /json/list
  const parsed = new URL(wsUrl);
  const targetsRes = await fetch(`http://127.0.0.1:${parsed.port}/json/list`);
  const targets = await targetsRes.json();
  const pageTarget = targets.find((t) => t.type === 'page') ?? targets[0];
  if (!pageTarget?.webSocketDebuggerUrl) {
    throw new Error('No CDP page target found');
  }

  return { proc, pageWsUrl: pageTarget.webSocketDebuggerUrl };
}

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.events = [];
  }

  async connect() {
    await new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
    });

    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id !== undefined) {
        const entry = this.pending.get(msg.id);
        if (entry) {
          this.pending.delete(msg.id);
          if (msg.error) entry.reject(new Error(msg.error.message));
          else entry.resolve(msg.result);
        }
      } else if (msg.method) {
        this.events.push(msg);
      }
    });
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async evalJs(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true
    });
    if (res.exceptionDetails) {
      throw new Error(`Page eval exception: ${JSON.stringify(res.exceptionDetails)}`);
    }
    return res.result?.value;
  }

  close() {
    this.ws.close();
  }
}

async function run() {
  if (!fs.existsSync(CHROME_PATH)) {
    throw new Error(`Google Chrome binary not found at ${CHROME_PATH}`);
  }

  const scratchBase =
    process.env.DECKHAND_CDP_TMPDIR ||
    path.join(os.homedir(), '.gemini', 'antigravity', 'scratch', 'teamwork_tmp');
  fs.mkdirSync(scratchBase, { recursive: true });
  const userDataDir = fs.mkdtempSync(path.join(scratchBase, 'deckhand-cdp-'));

  let previewProc = null;
  let chromeProc = null;
  let cdp = null;

  try {
    const preview = await startVitePreview();
    previewProc = preview.proc;
    const chrome = await startHeadlessChrome(userDataDir);
    chromeProc = chrome.proc;

    cdp = new CdpClient(chrome.pageWsUrl);
    await cdp.connect();

    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Network.enable');

    await cdp.send('Page.navigate', { url: preview.url });
    await wait(1200);

    // 1. Landing -> Setup flow
    const title = await cdp.evalJs('document.title');
    if (!title) throw new Error('Empty document.title');

    // Click Start / Skip guide if present to reach Setup
    await cdp.evalJs(`(() => {
      const startBtn = document.querySelector('#btn-start, .screen-landing button.primary, button');
      if (startBtn) startBtn.click();
      const skipBtn = document.querySelector('#btn-guide-skip');
      if (skipBtn) skipBtn.click();
    })()`);
    await wait(500);

    // Trigger fake camera permission and open CalibrationModal if Setup is active
    const setupCheck = await cdp.evalJs(`(async () => {
      const allowBtn = document.querySelector('#btn-allow-camera');
      if (allowBtn) allowBtn.click();
      await new Promise(r => setTimeout(r, 600));
      const calBtn = document.querySelector('#btn-setup-calibrate');
      if (calBtn) calBtn.click();
      await new Promise(r => setTimeout(r, 300));
      const modal = document.querySelector('#calibration-modal-overlay');
      const modalVideo = modal?.querySelector('video');
      return {
        hasSetup: !!document.querySelector('.screen-setup'),
        hasVideo: !!document.querySelector('#camera-video'),
        hasModal: !!modal,
        hasModalVideo: !!modalVideo,
        hasModalVideoStream: !!modalVideo?.srcObject,
        hasModalCanvas: !!modal?.querySelector('canvas')
      };
    })()`);

    // Verify zero runtime exceptions, console errors, or external network requests
    const exceptions = cdp.events.filter((e) => e.method === 'Runtime.exceptionThrown');
    const consoleErrors = cdp.events.filter(
      (e) => e.method === 'Runtime.consoleAPICalled' && e.params?.type === 'error'
    );
    const externalRequests = cdp.events.filter((e) => {
      if (e.method !== 'Network.requestWillBeSent') return false;
      const reqUrl = e.params?.request?.url || '';
      try {
        const u = new URL(reqUrl);
        if (u.protocol === 'http:' || u.protocol === 'https:') {
          return u.hostname !== '127.0.0.1' && u.hostname !== 'localhost';
        }
      } catch {
        return false;
      }
      return false;
    });

    if (exceptions.length > 0) {
      throw new Error(`Runtime exceptions detected: ${JSON.stringify(exceptions)}`);
    }
    if (consoleErrors.length > 0) {
      throw new Error(`Console errors detected: ${JSON.stringify(consoleErrors)}`);
    }
    if (externalRequests.length > 0) {
      throw new Error(`External network requests detected: ${JSON.stringify(externalRequests)}`);
    }
    if (!setupCheck.hasSetup || !setupCheck.hasVideo) {
      throw new Error(`Setup screen camera elements missing: ${JSON.stringify(setupCheck)}`);
    }
    if (!setupCheck.hasModal || !setupCheck.hasModalVideo || !setupCheck.hasModalVideoStream || !setupCheck.hasModalCanvas) {
      throw new Error(`CalibrationModal split video/canvas studio missing: ${JSON.stringify(setupCheck)}`);
    }

    console.log('CDP_UI_CHECK_OK', JSON.stringify({ title, setupCheck }));
  } finally {
    cdp?.close();
    chromeProc?.kill('SIGTERM');
    previewProc?.kill('SIGTERM');
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error('CDP_UI_CHECK_FAILED', err);
  process.exit(1);
});
