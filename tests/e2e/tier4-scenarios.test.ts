import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BrowserShimEnv,
  FakeCanvasElement,
  FakeElement,
  installBrowserShims,
  teardownBrowserShims
} from './helpers/browser-shim.ts';
import type {
  HandGestureVisualStateCompat,
  NodeChildProcessSubset,
  NodeFsSubset,
  NodePathSubset
} from './helpers/gesture-harness.ts';
import type { GestureController } from '../../src/gesture/controller.ts';

let WORKSPACE_ROOT = '';
let fs: NodeFsSubset;
let path: NodePathSubset;
let execSync: NodeChildProcessSubset['execSync'];

let env: BrowserShimEnv;
let harness: typeof import('./helpers/gesture-harness.ts');
let storeMod: typeof import('../../src/app/store.ts');
let calMod: typeof import('../../src/vision/calibration.ts');
let landmarksMod: typeof import('../../src/vision/landmarks.ts');
let cameraMod: typeof import('../../src/vision/camera.ts');
let oneEuroMod: typeof import('../../src/vision/one-euro.ts');
let handOverlayMod: typeof import('../../src/ui/hand-overlay.ts');
let poseChipMod: typeof import('../../src/ui/pose-chip.ts');
let setupMod: typeof import('../../src/app/screens/setup.ts');
let stageMod: typeof import('../../src/app/screens/stage.ts');
let guideMod: typeof import('../../src/app/screens/guide.ts');
let helpMod: typeof import('../../src/app/help-overlay.ts');
let routerMod: typeof import('../../src/app/router.ts');
let controller: GestureController;

beforeAll(async () => {
  env = installBrowserShims();
  vi.resetModules();

  harness = await import('./helpers/gesture-harness.ts');
  WORKSPACE_ROOT = harness.getWorkspaceRoot();
  const nodeHelpers = await harness.loadNodeHelpers();
  fs = nodeHelpers.fs;
  path = nodeHelpers.path;
  execSync = nodeHelpers.execSync;
  storeMod = await import('../../src/app/store.ts');
  calMod = await import('../../src/vision/calibration.ts');
  landmarksMod = await import('../../src/vision/landmarks.ts');
  cameraMod = await import('../../src/vision/camera.ts');
  oneEuroMod = await import('../../src/vision/one-euro.ts');
  handOverlayMod = await import('../../src/ui/hand-overlay.ts');
  poseChipMod = await import('../../src/ui/pose-chip.ts');
  setupMod = await import('../../src/app/screens/setup.ts');
  stageMod = await import('../../src/app/screens/stage.ts');
  guideMod = await import('../../src/app/screens/guide.ts');
  helpMod = await import('../../src/app/help-overlay.ts');
  routerMod = await import('../../src/app/router.ts');
});

beforeEach(() => {
  env.reset();
  cameraMod.cameraService.stopCamera();
  controller = harness.resetGestureTestState();
});

afterAll(() => {
  cameraMod?.cameraService.stopCamera();
  teardownBrowserShims();
  vi.resetModules();
});

describe('Tier 4 — Realistic Multi-Step DJ Scenarios & Benchmarks (8 Scenarios)', () => {
  it('Scenario 1: Full DJ set startup — Setup camera -> 9-shape CalibrationModal -> Stage -> 0 ms thumbs_up Play', async () => {
    const root = document.createElement('div') as unknown as HTMLElement;
    document.body.appendChild(root);
    const router = new routerMod.Router(root);
    router.register('setup', new setupMod.SetupScreen());
    router.register('stage', new stageMod.StageScreen());
    storeMod.appStore.setScreen('setup');
    router.init();

    let fakeNow = 1000;
    const nowSpy = vi.spyOn(performance, 'now').mockImplementation(() => fakeNow);
    try {
      // 1. Grant camera and load both tracks
      document.getElementById('btn-allow-camera')!.click();
      await harness.flushMicrotasks();
      storeMod.appStore.setDeckFile('A', { name: 'opener-a.mp3', durationSec: 240, buffer: null });
      storeMod.appStore.setDeckFile('B', { name: 'closer-b.mp3', durationSec: 260, buffer: null });

      // 2. Click Calibrate & Open Mixer -> drive SetupScreen's own CalibrationModal via tracker worker
      document.getElementById('btn-open-mixer')!.click();
      expect(document.getElementById('calibration-modal-overlay')).not.toBeNull();

      const worker = env.workers[env.workers.length - 1];
      expect(worker).toBeDefined();
      for (const stepId of harness.getStepIds(calMod.CALIBRATION_STEPS)) {
        const lms = harness.makeHandPose(stepId as Parameters<typeof harness.makeHandPose>[0]);
        for (let i = 0; i < 35; i++) {
          worker.emitMessage({
            type: 'result',
            landmarks: [lms],
            timestamp: fakeNow,
            captureTime: fakeNow - 5
          });
          fakeNow += 16;
        }
        fakeNow += 450;
      }

      expect(calMod.globalCalibrationSession.isComplete()).toBe(true);
      const finishBtn = document.getElementById('btn-calibration-finish');
      expect(finishBtn).not.toBeNull();
      finishBtn!.click();
      await harness.flushMicrotasks();

      // 3. Verify leadsToStage auto-navigated to StageScreen reusing single camera stream
      expect(calMod.getActiveCalibrationProfile().isCalibrated).toBe(true);
      expect(storeMod.appStore.getState().currentScreen).toBe('stage');
      expect(document.querySelector('.screen-stage')).not.toBeNull();
      expect(env.getUserMediaCalls).toBe(1);

      // Advance past HAND_LOST_TIMEOUT_MS so Stage starts a fresh hand, then fire 0 ms thumbs_up
      fakeNow += 1000;
      worker.emitMessage({
        type: 'result',
        landmarks: [harness.makeHandPose('thumbs_up', { palmX: 0.25, palmY: 0.45 })],
        timestamp: fakeNow,
        captureTime: fakeNow - 5
      });
      expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(true);
    } finally {
      nowSpy.mockRestore();
      router.destroy();
    }
  });

  it('Scenario 2: Reach -> Bass EQ sweep -> Release to Open -> Reach -> Volume sweep -> Release -> Post-guard -> Thumbs Up Pause', () => {
    storeMod.appStore.setTransportPlaying('A', true);
    storeMod.appStore.setDeckPosition('A', 64.2);
    storeMod.appStore.setHotCuePosition('A', 16.0);

    let t = 1000;
    const step = (pose: Parameters<typeof harness.makeHandPose>[0], palmY: number, frames = 4): void => {
      const lms = harness.makeHandPose(pose, { palmX: 0.25, palmY });
      for (let i = 0; i < frames; i++) {
        controller.processFrame([harness.makeTrackedHand(1, lms)], t);
        t += 16;
      }
    };

    // 1. Reach with open hand
    step('open', 0.52, 5);
    expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(true);

    // 2. Bass EQ pinch_middle sweep down then release back to open
    step('pinch_middle', 0.52, 2);
    step('pinch_middle', 0.65, 3);
    expect(storeMod.appStore.getState().decks.A.bass).toBeLessThan(0.3);
    step('open', 0.65, 5);
    expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(true);
    expect(storeMod.appStore.getState().decks.A.currentPositionSec).toBe(64.2);

    // 3. Reach with open -> pinch_index Volume sweep up -> release to open
    step('open', 0.55, 3);
    step('pinch_index', 0.55, 2);
    step('pinch_index', 0.43, 3);
    expect(storeMod.appStore.getState().decks.A.volume).toBeGreaterThan(0.9);
    step('open', 0.43, 5);
    expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(true);

    // 4. Wait past post-grab guard window, then deliberate thumbs_up pauses playback cleanly
    t += 800;
    step('open', 0.45, 2);
    step('thumbs_up', 0.45, 1);
    expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(false);
    expect(storeMod.appStore.getState().decks.A.currentPositionSec).toBe(64.2);
  });

  it('Scenario 3: Dual-hand simultaneous mixing — Deck A Tempo (peace) + Deck B Crossfader (point) & Hot Cue (spiderman)', () => {
    storeMod.appStore.setDeckBpm('A', 124);
    storeMod.appStore.setDeckBpm('B', 124);
    storeMod.appStore.setDeckPosition('B', 32.0);
    storeMod.appStore.setTransportPlaying('B', true);

    const canvas = document.createElement('canvas') as unknown as FakeCanvasElement;
    const handOverlay = new handOverlayMod.HandOverlayRenderer(canvas as unknown as HTMLCanvasElement);
    const chipLayer = document.createElement('div') as unknown as FakeElement;
    const chipRenderer = new poseChipMod.PoseChipRenderer(chipLayer as unknown as HTMLElement);

    // Frames 1-3: Confirm Left hand peace on A, Right hand point for crossfader
    const peaceA1 = harness.makeTrackedHand(1, harness.makeHandPose('peace', { palmX: 0.25, palmY: 0.55 }), { deckId: 'A' });
    const pointB1 = harness.makeTrackedHand(2, harness.makeHandPose('point', { palmX: 0.75, palmY: 0.50 }), { deckId: 'B' });
    controller.processFrame([peaceA1, pointB1], 1000);
    controller.processFrame([peaceA1, pointB1], 1016);
    controller.processFrame([peaceA1, pointB1], 1032);

    // Frame 4: Move both hands simultaneously (0 ms arming upon confirmation)
    const peaceA2 = harness.makeTrackedHand(1, harness.makeHandPose('peace', { palmX: 0.25, palmY: 0.35 }), { deckId: 'A' });
    const pointB2 = harness.makeTrackedHand(2, harness.makeHandPose('point', { palmX: 0.85, palmY: 0.50 }), { deckId: 'B' });
    const visuals = controller.processFrame([peaceA2, pointB2], 1048) as HandGestureVisualStateCompat[];

    expect(storeMod.appStore.getState().decks.A.tempo).toBeGreaterThan(0.5);
    expect(storeMod.appStore.getState().crossfader).toBeGreaterThan(0.5);

    const engagedTips: { [id: number]: number } = {};
    for (const v of visuals) {
      if (v.engagedFingertip !== undefined) engagedTips[v.handId] = v.engagedFingertip;
    }
    handOverlay.render([peaceA2, pointB2], 640, 360, 1440, 800, engagedTips);
    chipRenderer.render(visuals, 0, 1440, 800);
    expect(chipLayer.querySelectorAll('.pose-chip-container').length).toBe(2);

    // Release Right hand past guard window, then set Hot Cue on Deck B via spiderman_inward
    controller.processFrame([peaceA2, harness.makeTrackedHand(2, harness.makeHandPose('open', { palmX: 0.75, palmY: 0.50 }), { deckId: 'B' })], 1064);
    const cueVisuals = controller.processFrame([peaceA2, harness.makeTrackedHand(2, harness.makeHandPose('spiderman_inward', { palmX: 0.75, palmY: 0.50 }), { deckId: 'B' })], 1900) as HandGestureVisualStateCompat[];
    expect(storeMod.appStore.getState().decks.B.hotCueAction).toBe('set');
    expect(cueVisuals.some((v) => v.deckId === 'B' && v.triggerState === 'fired')).toBe(true);
  });

  it('Scenario 4: Mid-set in-situ recalibration from Stage TuningPanel pauses Stage gestures and resumes on close', async () => {
    storeMod.appStore.setCameraPermission('granted');
    storeMod.appStore.setTransportPlaying('A', true);
    storeMod.appStore.setDeckControl('A', 'volume', 0.65);

    const stage = new stageMod.StageScreen();
    stage.mount(document.body as unknown as HTMLElement);
    try {
      await harness.flushMicrotasks();

      const worker = env.workers[env.workers.length - 1];
      document.getElementById('btn-header-tuning')!.click();
      document.getElementById('btn-start-calibration')!.click();
      expect(document.getElementById('calibration-modal-overlay')).not.toBeNull();

      // Send 10 frames of thumbs_up / pinch_index while modal is open
      for (let i = 0; i < 10; i++) {
        worker.emitMessage({
          type: 'result',
          landmarks: [harness.makeHandPose(i % 2 === 0 ? 'thumbs_up' : 'pinch_index', { palmX: 0.25, palmY: 0.45 })],
          timestamp: 1000 + i * 20,
          captureTime: 995 + i * 20
        });
      }
      expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(true);
      expect(storeMod.appStore.getState().decks.A.volume).toBe(0.65);

      // Close modal -> Stage resumes responding to thumbs_up
      document.getElementById('btn-calibration-close')!.click();
      expect(document.getElementById('calibration-modal-overlay')).toBeNull();

      worker.emitMessage({
        type: 'result',
        landmarks: [harness.makeHandPose('thumbs_up', { palmX: 0.25, palmY: 0.45 })],
        timestamp: 2000,
        captureTime: 1995
      });
      expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(false);
    } finally {
      stage.unmount();
    }
  });

  it('Scenario 5: Rapid accidental wrist tilt / half-curled pinch release stress sequence (300 frames)', () => {
    storeMod.appStore.setDeckPosition('A', 88.8);
    storeMod.appStore.setHotCuePosition('A', 20.0);

    let t = 1000;
    for (let cycle = 0; cycle < 30; cycle++) {
      // Grab pinch_middle
      const pinch = harness.makeHandPose('pinch_middle', { palmX: 0.25, palmY: 0.50 });
      controller.processFrame([harness.makeTrackedHand(1, pinch)], t);
      t += 16;

      // Rapid curled tilt transitions at 45..75 deg right after release
      for (const deg of [-45, -55, -65, 50, 62, 72]) {
        const clumpedTilt = harness.makeHandPose('clumped_pinch_index', { palmX: 0.25, palmY: 0.50, angleDeg: deg });
        controller.processFrame([harness.makeTrackedHand(1, clumpedTilt)], t);
        t += 16;
      }

      // Open hand release at slight 40 deg angle
      const openTilt = harness.makeHandPose('open', { palmX: 0.25, palmY: 0.50, angleDeg: -40 });
      controller.processFrame([harness.makeTrackedHand(1, openTilt)], t);
      t += 16;
      controller.processFrame([harness.makeTrackedHand(1, openTilt)], t);
      t += 16;
    }

    expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(false);
    expect(storeMod.appStore.getState().decks.A.currentPositionSec).toBe(88.8);
  });

  it('Scenario 6: Setup -> Stage camera lifecycle, XSS track sanitization, live visual feedback & docs sync', async () => {
    // 1. Check Guide & Help docs first
    storeMod.appStore.setGuideStep(2);
    const guide = new guideMod.GuideScreen();
    guide.mount(document.body as unknown as HTMLElement);
    try {
      expect(document.querySelector('.guide-body')!.textContent.toLowerCase()).toContain('thumbs up');
      expect(document.querySelector('.guide-body')!.textContent.toLowerCase()).not.toMatch(/thumbs up[^.]*half a second/);
    } finally {
      guide.unmount();
    }

    const help = new helpMod.HelpGesturesOverlay();
    help.mount(document.body as unknown as HTMLElement);
    try {
      const rowText = document.querySelector('[data-gesture="Play_Pause"]')!.textContent.toLowerCase();
      expect(rowText).toContain('thumbs up');
      expect(rowText).not.toContain('open hand');
    } finally {
      help.unmount();
    }

    // 2. Setup -> Stage lifecycle + XSS filename
    const root = document.createElement('div') as unknown as HTMLElement;
    document.body.appendChild(root);
    const router = new routerMod.Router(root);
    router.register('setup', new setupMod.SetupScreen());
    router.register('stage', new stageMod.StageScreen());
    storeMod.appStore.setScreen('setup');
    router.init();
    try {
      document.getElementById('btn-allow-camera')!.click();
      await harness.flushMicrotasks();

      const payload = '<img src=x onerror=alert(1)>';
      storeMod.appStore.setDeckFile('A', { name: payload, durationSec: 210, buffer: null });
      storeMod.appStore.setDeckFile('B', { name: 'clean-track.wav', durationSec: 210, buffer: null });
      expect(document.getElementById('track-content-a')!.querySelector('img')).toBeNull();

      calMod.saveCalibrationProfile(harness.makeCalibratedProfile());
      storeMod.appStore.setScreen('stage');
      await harness.flushMicrotasks();
      expect(env.getUserMediaCalls).toBe(1);

      const worker = env.workers[env.workers.length - 1];
      worker.emitMessage({
        type: 'result',
        landmarks: [harness.makeHandPose('pinch_index', { palmX: 0.25, palmY: 0.45 })],
        timestamp: 1000,
        captureTime: 995
      });

      const stageCanvas = document.getElementById('stage-hand-canvas') as unknown as FakeCanvasElement;
      const ctx = stageCanvas.getContext('2d')!;
      expect(ctx.calls.filter((c) => c.op === 'moveTo').length).toBeGreaterThan(
        landmarksMod.HAND_CONNECTIONS.length
      );
      expect(document.getElementById('pose-chips-layer')!.textContent.toUpperCase()).toContain('VOL');

      const stream = cameraMod.cameraService.getStream()!;
      router.destroy();
      expect(stream.getTracks()[0].readyState).toBe('ended');
    } finally {
      router.destroy();
    }
  });

  it('Scenario 7: Per-frame latency & throughput benchmark across 1,200 dual-hand frames (< 1 ms/frame)', () => {
    const filterA = new oneEuroMod.OneEuroPoint2D();
    const filterB = new oneEuroMod.OneEuroPoint2D();
    const posesA: Array<Parameters<typeof harness.makeHandPose>[0]> = ['open', 'pinch_index', 'pinch_middle', 'thumbs_up'];
    const posesB: Array<Parameters<typeof harness.makeHandPose>[0]> = ['open', 'peace', 'point', 'pinch_ring'];

    // Pre-compute landmark fixtures and reuse TrackedHand objects outside the timed loop
    const lmsAByPose = posesA.map((p) => harness.makeHandPose(p, { palmX: 0.25, palmY: 0.45 }));
    const lmsBByPose = posesB.map((p) => harness.makeHandPose(p, { palmX: 0.75, palmY: 0.45 }));
    const handA = harness.makeTrackedHand(1, lmsAByPose[0], { deckId: 'A' });
    const handB = harness.makeTrackedHand(2, lmsBByPose[0], { deckId: 'B' });
    const hands = [handA, handB];

    // Warmup
    for (let i = 0; i < 40; i++) {
      handA.rawLandmarks = lmsAByPose[i % lmsAByPose.length];
      handA.smoothedLandmarks = handA.rawLandmarks;
      handB.rawLandmarks = lmsBByPose[i % lmsBByPose.length];
      handB.smoothedLandmarks = handB.rawLandmarks;
      controller.processFrame(hands, 1000 + i * 16);
    }

    const start = performance.now();
    for (let i = 0; i < 1200; i++) {
      const now = 3000 + i * 16;
      const tSec = now / 1000;
      const pA = filterA.filter(0.25 + (i % 5) * 0.002, 0.45, tSec);
      const pB = filterB.filter(0.75 - (i % 5) * 0.002, 0.45, tSec);

      const lmsA = lmsAByPose[i % lmsAByPose.length];
      const lmsB = lmsBByPose[i % lmsBByPose.length];
      handA.rawLandmarks = lmsA;
      handA.smoothedLandmarks = lmsA;
      handA.rawPalmCenter.x = pA.x;
      handA.rawPalmCenter.y = pA.y;
      handA.smoothedPalmCenter.x = pA.x;
      handA.smoothedPalmCenter.y = pA.y;
      handA.lastSeenTime = now;

      handB.rawLandmarks = lmsB;
      handB.smoothedLandmarks = lmsB;
      handB.rawPalmCenter.x = pB.x;
      handB.rawPalmCenter.y = pB.y;
      handB.smoothedPalmCenter.x = pB.x;
      handB.smoothedPalmCenter.y = pB.y;
      handB.lastSeenTime = now;

      controller.processFrame(hands, now);
    }
    const elapsedMs = performance.now() - start;
    const perFrameMs = elapsedMs / 1200;
    expect(perFrameMs).toBeLessThan(1.0);
  });

  it('Scenario 8: Local-only execution, strict CSP, zero external URLs/eval, local assets & backup-pre-overhaul integrity', () => {
    // 1. Strict CSP
    const headers = fs.readFileSync(path.join(WORKSPACE_ROOT, 'public/_headers'), 'utf8');
    expect(headers).toContain("default-src 'self'");
    expect(headers).toContain("object-src 'none'");

    // 2. Zero external URLs or eval/Function in runtime code
    const scanFiles: string[] = [
      path.join(WORKSPACE_ROOT, 'index.html'),
      path.join(WORKSPACE_ROOT, 'public/tracker.worker.js')
    ];
    const walk = (dir: string): void => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.(ts|js|css|html)$/.test(entry.name)) scanFiles.push(full);
      }
    };
    walk(path.join(WORKSPACE_ROOT, 'src'));
    for (const file of scanFiles) {
      const content = fs.readFileSync(file, 'utf8');
      expect(content).not.toMatch(/https?:\/\//i);
      expect(content).not.toMatch(/\beval\s*\(|new\s+Function\s*\(/);
    }

    // 3. Local assets present
    expect(fs.existsSync(path.join(WORKSPACE_ROOT, 'public/models/hand_landmarker.task'))).toBe(true);
    expect(fs.existsSync(path.join(WORKSPACE_ROOT, 'public/mediapipe/wasm/vision_wasm_internal.wasm'))).toBe(true);

    // 4. Backup branch intact
    const sha = execSync('git rev-parse --short backup-pre-overhaul', {
      cwd: WORKSPACE_ROOT,
      encoding: 'utf8'
    }).trim();
    expect(sha).toBe('292d43c');
  });
});
