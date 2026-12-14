#!/usr/bin/env node
// Free local headless Chrome CDP verification harness for Digimixer Tutorial Mode.
// Uses local `vite preview` + local Google Chrome `--headless=new` with built-in fake camera stream,
// synthetic WAV track upload, and `Page.addScriptToEvaluateOnNewDocument` Worker landmark injection.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WORKSPACE_ROOT = path.resolve(__dirname, '../..');
const DIST_INDEX = path.join(WORKSPACE_ROOT, 'dist', 'index.html');
const VITE_BIN = path.join(WORKSPACE_ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
const CHROME_PATH =
  process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function assertDistExists() {
  if (!fs.existsSync(DIST_INDEX)) {
    throw new Error(
      `Built bundle missing at ${DIST_INDEX}. Run "npm run build" before running cdp-tutorial-check.mjs.`
    );
  }
  if (!fs.existsSync(VITE_BIN)) {
    throw new Error(`Vite binary not found at ${VITE_BIN}. Run "npm install" first.`);
  }
  if (!fs.existsSync(CHROME_PATH)) {
    throw new Error(`Google Chrome binary not found at ${CHROME_PATH}`);
  }
}

async function killProcessGroup(proc, name) {
  if (!proc || proc.exitCode !== null || proc.signalCode !== null) return;
  const pid = proc.pid;
  if (!pid) return;

  try {
    process.kill(-pid, 'SIGTERM');
  } catch {
    try {
      proc.kill('SIGTERM');
    } catch {
      return;
    }
  }

  const deadline = Date.now() + 3000;
  while (Date.now() < deadline) {
    if (proc.exitCode !== null || proc.signalCode !== null) return;
    await wait(50);
  }

  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    try {
      proc.kill('SIGKILL');
    } catch {
      // already exited
    }
  }
  if (name && proc.exitCode === null && proc.signalCode === null) {
    await wait(100);
  }
}

async function startVitePreview() {
  const proc = spawn(
    process.execPath,
    [VITE_BIN, 'preview', '--host', '127.0.0.1', '--port', '0', '--strictPort'],
    {
      cwd: WORKSPACE_ROOT,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe']
    }
  );

  const url = await new Promise((resolve, reject) => {
    let output = '';
    const timer = setTimeout(
      () => reject(new Error(`Timed out waiting for vite preview:\n${output}`)),
      15000
    );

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
      '--window-size=1440,900',
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-gpu',
      `--user-data-dir=${userDataDir}`,
      'about:blank'
    ],
    {
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe']
    }
  );

  const wsUrl = await new Promise((resolve, reject) => {
    let stderr = '';
    const timer = setTimeout(
      () => reject(new Error(`Timed out waiting for Chrome CDP:\n${stderr}`)),
      15000
    );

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

  async waitFor(fnExpr, timeoutMs = 10000, pollMs = 50, label = 'condition') {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const val = await this.evalJs(fnExpr);
      if (val) return val;
      await wait(pollMs);
    }
    throw new Error(`Timed out after ${timeoutMs}ms waiting for: ${label}`);
  }

  close() {
    this.ws.close();
  }
}

const PAGE_BOOTSTRAP_SCRIPT = `(() => {
  if (window.__deckhandCdpTest) return;

  const RealWorker = window.Worker;
  const wrappedWorkers = [];
  let suppressRealFrames = false;

  class WrappedWorker {
    constructor(scriptURL, options) {
      this._real = new RealWorker(scriptURL, options);
      this._onmessage = null;
      this._onerror = null;

      this._real.addEventListener('message', (ev) => {
        const data = ev.data;
        if (suppressRealFrames && data && data.type === 'result') {
          return;
        }
        if (typeof this._onmessage === 'function') {
          this._onmessage({ data });
        }
      });

      this._real.addEventListener('error', (err) => {
        if (typeof this._onerror === 'function') {
          this._onerror(err);
        }
      });

      wrappedWorkers.push(this);
    }

    get onmessage() {
      return this._onmessage;
    }

    set onmessage(fn) {
      this._onmessage = fn;
    }

    get onerror() {
      return this._onerror;
    }

    set onerror(fn) {
      this._onerror = fn;
    }

    postMessage(message, transfer) {
      if (suppressRealFrames) {
        if (message && message.bitmap && typeof message.bitmap.close === 'function') {
          try { message.bitmap.close(); } catch {}
        }
        return;
      }
      return this._real.postMessage(message, transfer);
    }

    terminate() {
      return this._real.terminate();
    }

    addEventListener(type, listener, opts) {
      return this._real.addEventListener(type, listener, opts);
    }

    removeEventListener(type, listener, opts) {
      return this._real.removeEventListener(type, listener, opts);
    }
  }

  window.Worker = WrappedWorker;

  function buildFingerChain(base, tip, isCurled) {
    if (isCurled) {
      return [
        base,
        { x: base.x * 1.15, y: base.y * 1.15 },
        { x: base.x * 1.0, y: base.y * 1.0 },
        tip
      ];
    }
    return [
      base,
      { x: base.x + (tip.x - base.x) * 0.36, y: base.y + (tip.y - base.y) * 0.36 },
      { x: base.x + (tip.x - base.x) * 0.70, y: base.y + (tip.y - base.y) * 0.70 },
      tip
    ];
  }

  function rotatePoint(p, angleDeg) {
    if (!angleDeg) return { x: p.x, y: p.y };
    const rad = (angleDeg * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    return { x: p.x * cos - p.y * sin, y: p.x * sin + p.y * cos };
  }

  function makeHandPose(pose, opts = {}) {
    const activeVideo = document.querySelector('#stage-video') || document.querySelector('#camera-video');
    const videoWidth = opts.videoWidth ?? (activeVideo && activeVideo.videoWidth ? activeVideo.videoWidth : 640);
    const videoHeight = opts.videoHeight ?? (activeVideo && activeVideo.videoHeight ? activeVideo.videoHeight : 360);
    const palmX = opts.palmX ?? 0.25;
    const palmY = opts.palmY ?? 0.45;
    const s = opts.scalePx ?? 108;
    const handedness = opts.handedness ?? 'right';
    const pinchDist = opts.pinchDist ?? 0.04;

    const wrist = { x: 0, y: 0 };
    const base5 = { x: 0.30 * s, y: -0.94 * s };
    const base9 = { x: 0, y: -1.00 * s };
    const base13 = { x: -0.28 * s, y: -0.94 * s };
    const base17 = { x: -0.55 * s, y: -0.84 * s };

    const extR = opts.fingerRatio ?? 2.05;
    const curlR = 0.88;
    let indexR = extR;
    let middleR = extR;
    let ringR = extR;
    let pinkyR = extR;

    let indexTipOverride = null;
    let middleTipOverride = null;
    let ringTipOverride = null;
    let pinkyTipOverride = null;

    let thumb1 = { x: 0.35 * s, y: -0.25 * s };
    let thumb2 = { x: 0.58 * s, y: -0.55 * s };
    let thumb3 = { x: 0.85 * s, y: -0.85 * s };
    let thumb4 = { x: 1.12 * s, y: -1.15 * s };

    switch (pose) {
      case 'open':
      case 'rotate_left':
      case 'rotate_right':
        break;
      case 'fist':
        indexR = curlR;
        middleR = curlR;
        ringR = curlR;
        pinkyR = curlR;
        thumb1 = { x: 0.32 * s, y: -0.25 * s };
        thumb2 = { x: 0.50 * s, y: -0.55 * s };
        thumb3 = { x: 0.32 * s, y: -0.58 * s };
        thumb4 = { x: 0.15 * s, y: -0.60 * s };
        break;
      case 'thumbs_up': {
        indexR = curlR;
        middleR = curlR;
        ringR = curlR;
        pinkyR = curlR;
        const elev = opts.thumbElevFactor ?? 1.0;
        thumb1 = { x: 0.35 * s, y: -0.35 * s };
        thumb2 = { x: 0.35 * s, y: -0.75 * s };
        thumb3 = { x: 0.35 * s, y: (-0.75 - 0.5 * elev) * s };
        thumb4 = { x: 0.35 * s, y: (-0.75 - 1.0 * elev) * s };
        break;
      }
      case 'spiderman_inward':
        indexR = extR;
        middleR = 0.90;
        ringR = 0.90;
        pinkyR = extR;
        thumb1 = { x: 0.30 * s, y: -0.30 * s };
        thumb2 = { x: 0.28 * s, y: -0.60 * s };
        thumb3 = { x: 0.12 * s, y: -0.82 * s };
        thumb4 = { x: (-0.05 + (opts.thumbLateralOffset ?? 0)) * s, y: -0.95 * s };
        break;
      case 'spiderman_outward':
        indexR = extR;
        middleR = 0.90;
        ringR = 0.90;
        pinkyR = extR;
        thumb1 = { x: 0.42 * s, y: -0.35 * s };
        thumb2 = { x: 0.68 * s, y: -0.62 * s };
        thumb3 = { x: 0.95 * s, y: -0.86 * s };
        thumb4 = { x: (1.20 + (opts.thumbLateralOffset ?? 0)) * s, y: -1.05 * s };
        break;
      case 'pinch_index':
        indexR = 1.75;
        indexTipOverride = { x: base5.x * 1.75, y: base5.y * 1.75 };
        thumb1 = { x: 0.38 * s, y: -0.45 * s };
        thumb2 = { x: 0.45 * s, y: -0.85 * s };
        thumb3 = { x: indexTipOverride.x, y: indexTipOverride.y + (pinchDist + 0.25) * s };
        thumb4 = { x: indexTipOverride.x, y: indexTipOverride.y + pinchDist * s };
        break;
      case 'pinch_middle':
        middleR = 1.75;
        middleTipOverride = { x: base9.x * 1.75, y: base9.y * 1.75 };
        thumb1 = { x: 0.25 * s, y: -0.45 * s };
        thumb2 = { x: 0.15 * s, y: -0.90 * s };
        thumb3 = { x: middleTipOverride.x, y: middleTipOverride.y + (pinchDist + 0.25) * s };
        thumb4 = { x: middleTipOverride.x, y: middleTipOverride.y + pinchDist * s };
        break;
      case 'pinch_ring':
        ringR = 1.75;
        ringTipOverride = { x: base13.x * 1.75, y: base13.y * 1.75 };
        thumb1 = { x: 0.10 * s, y: -0.45 * s };
        thumb2 = { x: -0.15 * s, y: -0.85 * s };
        thumb3 = { x: ringTipOverride.x, y: ringTipOverride.y + (pinchDist + 0.25) * s };
        thumb4 = { x: ringTipOverride.x, y: ringTipOverride.y + pinchDist * s };
        break;
      case 'pinch_pinky':
        pinkyR = 1.75;
        pinkyTipOverride = { x: base17.x * 1.75, y: base17.y * 1.75 };
        thumb1 = { x: 0.05 * s, y: -0.45 * s };
        thumb2 = { x: -0.35 * s, y: -0.80 * s };
        thumb3 = { x: pinkyTipOverride.x, y: pinkyTipOverride.y + (pinchDist + 0.25) * s };
        thumb4 = { x: pinkyTipOverride.x, y: pinkyTipOverride.y + pinchDist * s };
        break;
      case 'shaka':
        indexR = curlR;
        middleR = curlR;
        ringR = curlR;
        pinkyR = extR;
        thumb1 = { x: 0.32 * s, y: -0.25 * s };
        thumb2 = { x: 0.56 * s, y: -0.50 * s };
        thumb3 = { x: 0.78 * s, y: -0.72 * s };
        thumb4 = { x: 0.96 * s, y: -0.88 * s };
        break;
      case 'point':
        indexR = extR;
        middleR = curlR;
        ringR = curlR;
        pinkyR = curlR;
        thumb1 = { x: 0.25 * s, y: -0.25 * s };
        thumb2 = { x: 0.20 * s, y: -0.50 * s };
        thumb3 = { x: 0.05 * s, y: -0.60 * s };
        thumb4 = { x: -0.08 * s, y: -0.68 * s };
        break;
      case 'peace':
        indexR = extR;
        middleR = extR;
        ringR = curlR;
        pinkyR = curlR;
        thumb1 = { x: 0.25 * s, y: -0.25 * s };
        thumb2 = { x: 0.20 * s, y: -0.50 * s };
        thumb3 = { x: -0.05 * s, y: -0.65 * s };
        thumb4 = { x: -0.20 * s, y: -0.72 * s };
        break;
      case 'relaxed': {
        const rel = opts.fingerRatio ?? 1.45;
        indexR = rel;
        middleR = rel;
        ringR = rel;
        pinkyR = rel;
        thumb1 = { x: 0.30 * s, y: -0.25 * s };
        thumb2 = { x: 0.45 * s, y: -0.50 * s };
        thumb3 = { x: 0.55 * s, y: -0.72 * s };
        thumb4 = { x: 0.65 * s, y: -0.90 * s };
        break;
      }
      default:
        throw new Error('Unsupported synthetic pose: ' + pose);
    }

    const indexTip = indexTipOverride ?? { x: base5.x * indexR, y: base5.y * indexR };
    const middleTip = middleTipOverride ?? { x: base9.x * middleR, y: base9.y * middleR };
    const ringTip = ringTipOverride ?? { x: base13.x * ringR, y: base13.y * ringR };
    const pinkyTip = pinkyTipOverride ?? { x: base17.x * pinkyR, y: base17.y * pinkyR };

    let localPts = [
      wrist,
      thumb1,
      thumb2,
      thumb3,
      thumb4,
      ...buildFingerChain(base5, indexTip, indexR < 1.3),
      ...buildFingerChain(base9, middleTip, middleR < 1.3),
      ...buildFingerChain(base13, ringTip, ringR < 1.3),
      ...buildFingerChain(base17, pinkyTip, pinkyR < 1.3)
    ];

    if (handedness === 'left') {
      localPts = localPts.map((p) => ({ x: -p.x, y: p.y }));
    }

    const angleDeg = opts.angleDeg ?? (pose === 'rotate_left' ? -70 : pose === 'rotate_right' ? 70 : 0);
    if (angleDeg !== 0) {
      localPts = localPts.map((p) => rotatePoint(p, angleDeg));
    }

    const palmIndices = [0, 5, 9, 13, 17];
    let sumX = 0;
    let sumY = 0;
    for (const idx of palmIndices) {
      sumX += localPts[idx].x;
      sumY += localPts[idx].y;
    }
    const cxLocal = sumX / palmIndices.length;
    const cyLocal = sumY / palmIndices.length;
    const dx = palmX * videoWidth - cxLocal;
    const dy = palmY * videoHeight - cyLocal;

    return localPts.map((p) => ({
      x: 1 - (p.x + dx) / videoWidth,
      y: (p.y + dy) / videoHeight,
      z: 0
    }));
  }

  function synthesizeWavFile(filename, durationSec = 2, freqHz = 220) {
    const sampleRate = 44100;
    const numSamples = Math.floor(sampleRate * durationSec);
    const dataSize = numSamples * 2;
    const buffer = new ArrayBuffer(44 + dataSize);
    const view = new DataView(buffer);

    const writeStr = (offset, str) => {
      for (let i = 0; i < str.length; i++) {
        view.setUint8(offset + i, str.charCodeAt(i));
      }
    };

    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + dataSize, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, dataSize, true);

    for (let i = 0; i < numSamples; i++) {
      const t = i / sampleRate;
      const beatEnv = ((t * 2) % 1) < 0.25 ? 0.6 : 0.15;
      const sample = Math.sin(2 * Math.PI * freqHz * t) * beatEnv;
      view.setInt16(44 + i * 2, Math.max(-32767, Math.min(32767, Math.round(sample * 32767))), true);
    }

    return new File([buffer], filename, { type: 'audio/wav' });
  }

  function uploadTrack(inputSelector, filename, freqHz = 220) {
    const input = document.querySelector(inputSelector);
    if (!input) throw new Error('Missing file input: ' + inputSelector);
    const file = synthesizeWavFile(filename, 2, freqHz);
    const dt = new DataTransfer();
    dt.items.add(file);
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return file.name;
  }

  function injectLandmarks(landmarks) {
    suppressRealFrames = true;
    const normalized = !landmarks || landmarks.length === 0
      ? []
      : Array.isArray(landmarks[0])
      ? landmarks
      : [landmarks];
    const now = performance.now();
    for (const w of wrappedWorkers) {
      if (typeof w._onmessage === 'function') {
        w._onmessage({
          data: {
            type: 'result',
            landmarks: normalized,
            timestamp: now,
            captureTime: now - 5
          }
        });
      }
    }
  }

  function setSuppressRealFrames(enabled) {
    suppressRealFrames = !!enabled;
  }

  window.__deckhandCdpTest = {
    makeHandPose,
    injectLandmarks,
    setSuppressRealFrames,
    synthesizeWavFile,
    uploadTrack
  };
})();`;

const CALIBRATION_POSES = [
  'open',
  'fist',
  'thumbs_up',
  'spiderman_inward',
  'spiderman_outward',
  'pinch_index',
  'pinch_middle',
  'pinch_ring',
  'pinch_pinky',
  'shaka'
];

async function runSetupAndNineStepCalibration(cdp, previewUrl, wavA, wavB) {
  await cdp.send('Page.navigate', { url: previewUrl });
  await cdp.waitFor(
    `(() => !!document.querySelector('#btn-landing-start, #btn-guide-skip, .screen-setup'))()`,
    10000,
    50,
    'initial screen'
  );

  // Navigate Landing -> Guide -> Setup
  await cdp.evalJs(`(() => {
    const startBtn = document.querySelector('#btn-landing-start');
    if (startBtn) startBtn.click();
    const skipBtn = document.querySelector('#btn-guide-skip');
    if (skipBtn) skipBtn.click();
  })()`);

  await cdp.waitFor(`(() => !!document.querySelector('.screen-setup'))()`, 10000, 50, 'SetupScreen');

  // Allow fake camera
  await cdp.evalJs(`(() => {
    const btn = document.querySelector('#btn-allow-camera');
    if (btn) btn.click();
  })()`);

  await cdp.waitFor(
    `(() => {
      const v = document.querySelector('#camera-video');
      return !!(v && v.srcObject);
    })()`,
    10000,
    50,
    'Setup camera stream'
  );

  // Upload two synthesized PCM WAV files via DataTransfer
  await cdp.evalJs(`(() => {
    window.__deckhandCdpTest.uploadTrack('#file-input-a', ${JSON.stringify(wavA)}, 220);
    window.__deckhandCdpTest.uploadTrack('#file-input-b', ${JSON.stringify(wavB)}, 261.63);
  })()`);

  await cdp.waitFor(
    `(() => {
      const btn = document.querySelector('#btn-open-mixer');
      const aLoaded = document.querySelector('#track-content-a')?.textContent?.includes(${JSON.stringify(wavA)});
      const bLoaded = document.querySelector('#track-content-b')?.textContent?.includes(${JSON.stringify(wavB)});
      return !!(btn && !btn.disabled && aLoaded && bLoaded);
    })()`,
    10000,
    50,
    'Both WAV tracks loaded and #btn-open-mixer enabled'
  );

  // Open CalibrationModal from #btn-open-mixer (leadsToStage = true)
  await cdp.evalJs(`document.querySelector('#btn-open-mixer').click()`);
  await cdp.waitFor(
    `(() => !!document.querySelector('#calibration-modal-overlay'))()`,
    10000,
    50,
    '#calibration-modal-overlay'
  );

  // Drive all 9 calibration poses via Worker landmark injection
  await cdp.evalJs(`window.__deckhandCdpTest.setSuppressRealFrames(true)`);
  for (let idx = 0; idx < CALIBRATION_POSES.length; idx++) {
    const pose = CALIBRATION_POSES[idx];
    const expectedNextLabel =
      idx === CALIBRATION_POSES.length - 1 ? 'Complete' : `Step ${idx + 2} of ${CALIBRATION_POSES.length}`;

    let advanced = false;
    for (let frame = 0; frame < 60; frame++) {
      const status = await cdp.evalJs(`(() => {
        const lms = window.__deckhandCdpTest.makeHandPose(${JSON.stringify(pose)}, { palmX: 0.35, palmY: 0.45 });
        window.__deckhandCdpTest.injectLandmarks([lms]);
        const counter = document.querySelector('#calibration-step-counter')?.textContent || '';
        const doneView = document.querySelector('#calibration-done-view');
        const doneVisible = !!(doneView && getComputedStyle(doneView).display !== 'none');
        return { counter, doneVisible };
      })()`);

      if (status.doneVisible || status.counter === expectedNextLabel) {
        advanced = true;
        break;
      }
      await wait(25);
    }

    assert(advanced, `Calibration failed to advance on pose "${pose}" (step ${idx + 1})`);
    // Clear the 400 ms stepCooldownUntil between calibration shapes
    await wait(440);
  }

  await cdp.waitFor(
    `(() => {
      const done = document.querySelector('#calibration-done-view');
      return !!(done && getComputedStyle(done).display !== 'none');
    })()`,
    5000,
    50,
    'Calibration done view'
  );

  // Assert BOTH #btn-calibration-start-tutorial and #btn-calibration-finish exist & pass AGENTS.md style checks
  const doneAudit = await cdp.evalJs(`(() => {
    const startTut = document.querySelector('#btn-calibration-start-tutorial');
    const skipMix = document.querySelector('#btn-calibration-finish');
    if (!startTut || !skipMix) {
      return { ok: false, reason: 'Missing Done action buttons', hasStartTut: !!startTut, hasSkipMix: !!skipMix };
    }
    const cs = getComputedStyle(startTut);
    const r1 = startTut.getBoundingClientRect();
    const r2 = skipMix.getBoundingClientRect();
    return {
      ok: r1.width > 0 && r1.height > 0 && r2.width > 0 && r2.height > 0,
      hasInlineStyleOnStartTut: startTut.hasAttribute('style'),
      backgroundImage: cs.backgroundImage,
      boxShadow: cs.boxShadow,
      backdropFilter: cs.backdropFilter
    };
  })()`);

  assert(doneAudit.ok, `Calibration Done buttons invalid: ${JSON.stringify(doneAudit)}`);
  assert(
    !doneAudit.hasInlineStyleOnStartTut,
    `#btn-calibration-start-tutorial must not have inline style attribute`
  );
  assert(
    doneAudit.backgroundImage === 'none' &&
      doneAudit.boxShadow === 'none' &&
      (!doneAudit.backdropFilter || doneAudit.backdropFilter === 'none' || doneAudit.backdropFilter === 'blur(0px)'),
    `#btn-calibration-start-tutorial violates AGENTS.md style rules: ${JSON.stringify(doneAudit)}`
  );
}

async function run() {
  assertDistExists();

  const scratchBase =
    process.env.DECKHAND_CDP_TMPDIR ||
    path.join(os.homedir(), '.gemini', 'antigravity', 'scratch', 'teamwork_tmp');
  fs.mkdirSync(scratchBase, { recursive: true });
  const userDataDir = fs.mkdtempSync(path.join(scratchBase, 'deckhand-tutorial-cdp-'));

  let previewProc = null;
  let chromeProc = null;
  let cdp = null;
  let cleanedUp = false;

  const cleanup = async () => {
    if (cleanedUp) return;
    cleanedUp = true;
    try {
      cdp?.close();
    } catch {
      // ignore
    }
    await killProcessGroup(chromeProc, 'chrome');
    await killProcessGroup(previewProc, 'vite-preview');
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  };

  const onSignal = (sig) => {
    cleanup().finally(() => process.exit(sig === 'SIGINT' ? 130 : 143));
  };
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);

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
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: PAGE_BOOTSTRAP_SCRIPT
    });

    // =========================================================================
    // Flow 1: Skip to Mixer
    // =========================================================================
    const wavA = 'user-deck-a.wav';
    const wavB = 'user-deck-b.wav';
    await runSetupAndNineStepCalibration(cdp, preview.url, wavA, wavB);

    await cdp.evalJs(`document.querySelector('#btn-calibration-finish').click()`);
    await cdp.waitFor(`(() => !!document.querySelector('.screen-stage'))()`, 10000, 50, 'StageScreen after Skip to Mixer');

    const flow1State = await cdp.evalJs(`(() => {
      const card = document.querySelector('#tutorial-coach-card');
      const fnA = document.querySelector('#filename-a')?.textContent?.trim();
      const fnB = document.querySelector('#filename-b')?.textContent?.trim();
      return {
        fnA,
        fnB,
        hasCard: !!card,
        cardHidden: card ? card.hidden : null,
        cardHasHiddenAttr: card ? card.hasAttribute('hidden') : null,
        cardDisplay: card ? getComputedStyle(card).display : null
      };
    })()`);

    assert(flow1State.fnA === wavA && flow1State.fnB === wavB, `Flow 1 tracks mismatch: ${JSON.stringify(flow1State)}`);
    assert(
      flow1State.hasCard &&
        flow1State.cardHidden === true &&
        flow1State.cardHasHiddenAttr === true &&
        flow1State.cardDisplay === 'none',
      `Flow 1 #tutorial-coach-card must be hidden: ${JSON.stringify(flow1State)}`
    );

    // =========================================================================
    // Flow 2: Help -> Try Tutorial + Layout & AGENTS.md Style Audit
    // =========================================================================
    await cdp.evalJs(`document.querySelector('#btn-header-help').click()`);
    await cdp.waitFor(
      `(() => !!document.querySelector('.gestures-overlay-panel #btn-overlay-tutorial'))()`,
      5000,
      50,
      'Help overlay #btn-overlay-tutorial'
    );

    const helpHeaderAudit = await cdp.evalJs(`(() => {
      const btn = document.querySelector('.overlay-header #btn-overlay-tutorial');
      if (!btn) return { ok: false };
      const cs = getComputedStyle(btn);
      return {
        ok: true,
        hasInlineStyle: btn.hasAttribute('style'),
        backgroundImage: cs.backgroundImage,
        boxShadow: cs.boxShadow,
        backdropFilter: cs.backdropFilter
      };
    })()`);

    assert(helpHeaderAudit.ok, '#btn-overlay-tutorial must live inside .overlay-header');
    assert(!helpHeaderAudit.hasInlineStyle, '#btn-overlay-tutorial must not have inline style attribute');
    assert(
      helpHeaderAudit.backgroundImage === 'none' &&
        helpHeaderAudit.boxShadow === 'none' &&
        (!helpHeaderAudit.backdropFilter || helpHeaderAudit.backdropFilter === 'none' || helpHeaderAudit.backdropFilter === 'blur(0px)'),
      `#btn-overlay-tutorial violates AGENTS.md styles: ${JSON.stringify(helpHeaderAudit)}`
    );

    await cdp.evalJs(`document.querySelector('#btn-overlay-tutorial').click()`);
    await cdp.waitFor(
      `(() => {
        const overlay = document.querySelector('.gestures-overlay-panel');
        const card = document.querySelector('#tutorial-coach-card');
        return !overlay && !!card && !card.hidden && getComputedStyle(card).display !== 'none';
      })()`,
      10000,
      50,
      'Tutorial Mode activated from Help'
    );

    const flow2Audit = await cdp.evalJs(`(() => {
      const card = document.querySelector('#tutorial-coach-card');
      const skipBtn = document.querySelector('#btn-tutorial-skip');
      const exitBtn = document.querySelector('#btn-tutorial-exit');
      const counter = document.querySelector('#tutorial-step-counter')?.textContent?.trim();
      const bpmA = document.querySelector('#bpm-val-a')?.textContent?.trim();
      const bpmB = document.querySelector('#bpm-val-b')?.textContent?.trim();

      const cardRect = card.getBoundingClientRect();
      const checkIds = [
        '#deck-panel-a',
        '#deck-panel-b',
        '#control-readout-a',
        '#control-readout-b',
        '.stage-center-dock',
        '.stage-header'
      ];
      const overlaps = [];
      for (const sel of checkIds) {
        const el = document.querySelector(sel);
        if (!el) {
          overlaps.push({ sel, missing: true });
          continue;
        }
        const r = el.getBoundingClientRect();
        const intersects =
          cardRect.left < r.right &&
          cardRect.right > r.left &&
          cardRect.top < r.bottom &&
          cardRect.bottom > r.top;
        if (intersects) {
          overlaps.push({ sel, cardRect: cardRect.toJSON(), elRect: r.toJSON() });
        }
      }

      const styleTargets = [card, skipBtn, exitBtn].filter(Boolean);
      const styleFailures = [];
      for (const el of styleTargets) {
        const cs = getComputedStyle(el);
        if (
          cs.backgroundImage !== 'none' ||
          cs.boxShadow !== 'none' ||
          (cs.backdropFilter && cs.backdropFilter !== 'none' && cs.backdropFilter !== 'blur(0px)')
        ) {
          styleFailures.push({
            id: el.id,
            backgroundImage: cs.backgroundImage,
            boxShadow: cs.boxShadow,
            backdropFilter: cs.backdropFilter
          });
        }
      }

      const inlineStyleNodes = [card, ...Array.from(card.querySelectorAll('*'))]
        .filter((el) => el.hasAttribute('style'))
        .map((el) => el.id || el.className || el.tagName);

      return {
        counter,
        bpmA,
        bpmB,
        cardDisplay: getComputedStyle(card).display,
        cardHidden: card.hidden,
        rect: {
          left: cardRect.left,
          top: cardRect.top,
          right: cardRect.right,
          bottom: cardRect.bottom,
          width: cardRect.width,
          height: cardRect.height
        },
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        overlaps,
        styleFailures,
        inlineStyleNodes
      };
    })()`);

    assert(flow2Audit.counter === '01 / 17', `Expected step counter 01 / 17, got ${flow2Audit.counter}`);
    assert(
      Math.abs(parseFloat(flow2Audit.bpmA) - 124) <= 0.1 &&
        Math.abs(parseFloat(flow2Audit.bpmB) - 120) <= 0.1,
      `Expected tutorial BPMs 124 and 120, got A=${flow2Audit.bpmA}, B=${flow2Audit.bpmB}`
    );
    assert(
      flow2Audit.rect.width > 0 &&
        flow2Audit.rect.height > 0 &&
        flow2Audit.rect.left >= 0 &&
        flow2Audit.rect.top >= 0 &&
        flow2Audit.rect.right <= 1440 &&
        flow2Audit.rect.bottom <= 900,
      `#tutorial-coach-card out of 1440x900 viewport: ${JSON.stringify(flow2Audit.rect)}`
    );
    assert(
      flow2Audit.overlaps.length === 0,
      `#tutorial-coach-card overlapped stage UI: ${JSON.stringify(flow2Audit.overlaps)}`
    );
    assert(
      flow2Audit.styleFailures.length === 0,
      `Tutorial UI violated AGENTS.md computed styles: ${JSON.stringify(flow2Audit.styleFailures)}`
    );
    assert(
      flow2Audit.inlineStyleNodes.length === 0,
      `Tutorial DOM nodes contain inline style attributes: ${JSON.stringify(flow2Audit.inlineStyleNodes)}`
    );

    // =========================================================================
    // Flow 3: Interactive Gesture Steps (01 -> 02 -> 03) + Skip (04) + Exit
    // =========================================================================
    // Clear any lingering calibration hand state past HAND_LOST_TIMEOUT_MS (250 ms)
    await cdp.evalJs(`window.__deckhandCdpTest.injectLandmarks([])`);
    await wait(350);

    // Step 1 (Match Tempo): peace on Deck B (palmX: 0.75) moving upward until #match-readout shows Matched -> 02 / 14
    let sawMatched = false;
    let step2Reached = false;
    // Confirm peace grab at initial palmY = 0.60
    for (let i = 0; i < 4; i++) {
      await cdp.evalJs(`(() => {
        const lms = window.__deckhandCdpTest.makeHandPose('peace', { palmX: 0.75, palmY: 0.60 });
        window.__deckhandCdpTest.injectLandmarks([lms]);
      })()`);
      await wait(35);
    }

    for (let step = 0; step < 50; step++) {
      const palmY = 0.60 - step * 0.0055;
      const poll = await cdp.evalJs(`(() => {
        const lms = window.__deckhandCdpTest.makeHandPose('peace', { palmX: 0.75, palmY: ${palmY} });
        window.__deckhandCdpTest.injectLandmarks([lms]);
        const matchText = document.querySelector('#match-readout')?.textContent || '';
        const counter = document.querySelector('#tutorial-step-counter')?.textContent?.trim() || '';
        const bpmB = document.querySelector('#bpm-val-b')?.textContent?.trim() || '';
        return { matchText, counter, bpmB };
      })()`);

      if (poll.matchText.includes('Matched')) {
        sawMatched = true;
      }
      if (poll.counter === '02 / 17') {
        step2Reached = true;
        if (!sawMatched) {
          // Allow 15 Hz MatchReadoutUI interval (66.6ms) to tick once
          await wait(90);
          const matchText = await cdp.evalJs(
            `document.querySelector('#match-readout')?.textContent || ''`
          );
          if (matchText.includes('Matched')) sawMatched = true;
        }
        break;
      }
      await wait(45);
    }

    assert(sawMatched, 'Step 1: #match-readout did not show "Matched" after matching Deck B tempo');
    assert(step2Reached, 'Step 1: #tutorial-step-counter did not advance to 02 / 17');

    // Release peace grab and wait past POST_GRAB_GUARD_MS (700 ms) + HAND_LOST_TIMEOUT_MS (250 ms)
    await cdp.evalJs(`window.__deckhandCdpTest.injectLandmarks([])`);
    await wait(950);

    // Step 2 (Play): 0 ms thumbs_up -> 03 / 14
    await cdp.evalJs(`(() => {
      const lms = window.__deckhandCdpTest.makeHandPose('thumbs_up', { palmX: 0.25, palmY: 0.45 });
      window.__deckhandCdpTest.injectLandmarks([lms]);
    })()`);

    await cdp.waitFor(
      `(() => document.querySelector('#tutorial-step-counter')?.textContent?.trim() === '03 / 17')()`,
      5000,
      40,
      'Step 2 thumbs_up -> 03 / 17'
    );

    // Skip Step: 03 / 17 -> 04 / 17
    await cdp.evalJs(`document.querySelector('#btn-tutorial-skip').click()`);
    await cdp.waitFor(
      `(() => document.querySelector('#tutorial-step-counter')?.textContent?.trim() === '04 / 17')()`,
      5000,
      40,
      'Skip Step -> 04 / 17'
    );

    // Exit Tutorial -> card hidden & user WAV filenames restored
    await cdp.evalJs(`document.querySelector('#btn-tutorial-exit').click()`);
    await cdp.waitFor(
      `(() => {
        const card = document.querySelector('#tutorial-coach-card');
        const fnA = document.querySelector('#filename-a')?.textContent?.trim();
        const fnB = document.querySelector('#filename-b')?.textContent?.trim();
        return !!(
          card &&
          card.hidden === true &&
          getComputedStyle(card).display === 'none' &&
          fnA === ${JSON.stringify(wavA)} &&
          fnB === ${JSON.stringify(wavB)}
        );
      })()`,
      5000,
      50,
      'Exit Tutorial restores user tracks and hides coach card'
    );

    // =========================================================================
    // Flow 4: Start Tutorial directly from Calibration Done view
    // =========================================================================
    await cdp.evalJs(`localStorage.clear()`);
    await runSetupAndNineStepCalibration(cdp, preview.url, 'fresh-a.wav', 'fresh-b.wav');

    await cdp.evalJs(`document.querySelector('#btn-calibration-start-tutorial').click()`);
    await cdp.waitFor(
      `(() => {
        const stage = document.querySelector('.screen-stage');
        const card = document.querySelector('#tutorial-coach-card');
        const counter = document.querySelector('#tutorial-step-counter')?.textContent?.trim();
        const bpmA = document.querySelector('#bpm-val-a')?.textContent?.trim();
        const bpmB = document.querySelector('#bpm-val-b')?.textContent?.trim();
        return !!(
          stage &&
          card &&
          card.hidden === false &&
          getComputedStyle(card).display !== 'none' &&
          counter === '01 / 17' &&
          bpmA &&
          bpmB
        );
      })()`,
      10000,
      50,
      'Start Tutorial from Calibration Done -> Stage Tutorial 01 / 17'
    );

    // =========================================================================
    // Zero-Error & Offline Network Gate
    // =========================================================================
    const exceptions = cdp.events.filter((e) => e.method === 'Runtime.exceptionThrown');
    const consoleErrors = cdp.events.filter(
      (e) => e.method === 'Runtime.consoleAPICalled' && e.params?.type === 'error'
    );
    const loadingFailures = cdp.events.filter((e) => e.method === 'Network.loadingFailed');
    const httpErrors = cdp.events.filter(
      (e) => e.method === 'Network.responseReceived' && (e.params?.response?.status ?? 0) >= 400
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

    assert(exceptions.length === 0, `Runtime exceptions detected: ${JSON.stringify(exceptions)}`);
    assert(consoleErrors.length === 0, `Console errors detected: ${JSON.stringify(consoleErrors)}`);
    assert(loadingFailures.length === 0, `Network loading failures detected: ${JSON.stringify(loadingFailures)}`);
    assert(httpErrors.length === 0, `HTTP >= 400 responses detected: ${JSON.stringify(httpErrors)}`);
    assert(externalRequests.length === 0, `External network requests detected: ${JSON.stringify(externalRequests)}`);

    console.log(
      'CDP_TUTORIAL_CHECK_OK',
      JSON.stringify({
        flow1: 'skip-to-mixer-ok',
        flow2: 'help-try-tutorial-layout-and-style-ok',
        flow3: 'gestures-skip-exit-restore-ok',
        flow4: 'calibration-start-tutorial-ok'
      })
    );
  } finally {
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
    await cleanup();
  }
}

run().catch((err) => {
  console.error('CDP_TUTORIAL_CHECK_FAILED', err);
  process.exit(1);
});
