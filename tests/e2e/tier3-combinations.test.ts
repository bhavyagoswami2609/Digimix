import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BrowserShimEnv,
  FakeCanvasElement,
  FakeElement,
  installBrowserShims,
  teardownBrowserShims
} from './helpers/browser-shim.ts';
import type {
  CalibrationModalCompat,
  CalibrationProfileCompat,
  HandGestureVisualStateCompat
} from './helpers/gesture-harness.ts';
import type { GestureController } from '../../src/gesture/controller.ts';

let env: BrowserShimEnv;
let harness: typeof import('./helpers/gesture-harness.ts');
let storeMod: typeof import('../../src/app/store.ts');
let poseMod: typeof import('../../src/vision/pose.ts');
let calMod: typeof import('../../src/vision/calibration.ts');
let landmarksMod: typeof import('../../src/vision/landmarks.ts');
let cameraMod: typeof import('../../src/vision/camera.ts');
let calModalMod: typeof import('../../src/ui/calibration-modal.ts');
let handOverlayMod: typeof import('../../src/ui/hand-overlay.ts');
let poseChipMod: typeof import('../../src/ui/pose-chip.ts');
let setupMod: typeof import('../../src/app/screens/setup.ts');
let stageMod: typeof import('../../src/app/screens/stage.ts');
let tuningMod: typeof import('../../src/app/tuning-panel.ts');
let routerMod: typeof import('../../src/app/router.ts');
let controller: GestureController;

beforeAll(async () => {
  env = installBrowserShims();
  vi.resetModules();

  harness = await import('./helpers/gesture-harness.ts');
  storeMod = await import('../../src/app/store.ts');
  poseMod = await import('../../src/vision/pose.ts');
  calMod = await import('../../src/vision/calibration.ts');
  landmarksMod = await import('../../src/vision/landmarks.ts');
  cameraMod = await import('../../src/vision/camera.ts');
  calModalMod = await import('../../src/ui/calibration-modal.ts');
  handOverlayMod = await import('../../src/ui/hand-overlay.ts');
  poseChipMod = await import('../../src/ui/pose-chip.ts');
  setupMod = await import('../../src/app/screens/setup.ts');
  stageMod = await import('../../src/app/screens/stage.ts');
  tuningMod = await import('../../src/app/tuning-panel.ts');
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

describe('Tier 3 — Pairwise Combinatorial Feature Interactions (20 tests)', () => {
  it('T3.01 [F1+F2] open reach -> thumbs_up starts play -> open release keeps deck playing', () => {
    const open = harness.makeHandPose('open', { palmX: 0.25, palmY: 0.45 });
    const thumbs = harness.makeHandPose('thumbs_up', { palmX: 0.25, palmY: 0.45 });

    controller.processFrame([harness.makeTrackedHand(1, open)], 1000);
    expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(false);

    controller.processFrame([harness.makeTrackedHand(1, thumbs)], 1016);
    expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(true);

    for (let t = 1032; t <= 1600; t += 16) {
      controller.processFrame([harness.makeTrackedHand(1, open)], t);
    }
    expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(true);
  });

  it('T3.02 [F1+F4] pinch grab release blocks immediate thumbs_up then allows thumbs_up after guard expires', () => {
    const pinch = harness.makeHandPose('pinch_index', { palmX: 0.25, palmY: 0.50 });
    const open = harness.makeHandPose('open', { palmX: 0.25, palmY: 0.50 });
    const thumbs = harness.makeHandPose('thumbs_up', { palmX: 0.25, palmY: 0.50 });

    controller.processFrame([harness.makeTrackedHand(1, pinch)], 1000);
    controller.processFrame([harness.makeTrackedHand(1, open)], 1032);
    controller.processFrame([harness.makeTrackedHand(1, thumbs)], 1064);
    expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(false);

    controller.processFrame([harness.makeTrackedHand(1, open)], 1850);
    controller.processFrame([harness.makeTrackedHand(1, thumbs)], 1900);
    expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(true);
  });

  it('T3.03 [F1+F6] calibrated thumbsUpElevationRatio unlocks personalized thumbs_up Play/Pause', () => {
    const customThumbs = harness.makeHandPose('thumbs_up', { palmX: 0.25, palmY: 0.45, thumbElevFactor: 0.54 });
    // Before calibration: does not classify as thumbs_up
    expect(poseMod.classifyInstantPose(customThumbs)).toBe('fist');

    calMod.saveCalibrationProfile(
      harness.makeCalibratedProfile({
        thumbsUpElevationRatio: 0.40,
        thumbsUpExtensionRatio: 0.45
      })
    );

    controller.processFrame([harness.makeTrackedHand(1, customThumbs)], 1000);
    expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(true);
  });

  it('T3.04 [F2+F3] open -> pinch_middle (Bass EQ) -> open sweep adjusts EQ without toggling playback', () => {
    storeMod.appStore.setTransportPlaying('A', true);
    const open = harness.makeHandPose('open', { palmX: 0.25, palmY: 0.50 });
    const pinch1 = harness.makeHandPose('pinch_middle', { palmX: 0.25, palmY: 0.50 });
    const pinch2 = harness.makeHandPose('pinch_middle', { palmX: 0.25, palmY: 0.35 });

    controller.processFrame([harness.makeTrackedHand(1, open)], 1000);
    controller.processFrame([harness.makeTrackedHand(1, pinch1)], 1016);
    controller.processFrame([harness.makeTrackedHand(1, pinch2)], 1032);
    controller.processFrame([harness.makeTrackedHand(1, open)], 1048);
    controller.processFrame([harness.makeTrackedHand(1, open)], 1064);

    expect(storeMod.appStore.getState().decks.A.bass).toBeGreaterThan(0.8);
    expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(true);
  });

  it('T3.05 [F3+F4] rapid grab-release-regrab continuous control engages at 0 ms even during active transport guard', () => {
    const pIdx1 = harness.makeHandPose('pinch_index', { palmX: 0.25, palmY: 0.55 });
    const open = harness.makeHandPose('open', { palmX: 0.25, palmY: 0.55 });
    const pRing1 = harness.makeHandPose('pinch_ring', { palmX: 0.25, palmY: 0.55 });
    const pRing2 = harness.makeHandPose('pinch_ring', { palmX: 0.25, palmY: 0.42 });

    controller.processFrame([harness.makeTrackedHand(1, pIdx1)], 1000);
    controller.processFrame([harness.makeTrackedHand(1, open)], 1016);
    controller.processFrame([harness.makeTrackedHand(1, pRing1)], 1048);
    controller.processFrame([harness.makeTrackedHand(1, pRing2)], 1064);

    expect(storeMod.appStore.getState().decks.A.activeControl).toBe('mid');
    expect(storeMod.appStore.getState().decks.A.mid).toBeGreaterThan(0.7);
  });

  it('T3.06 [F3+F5] stepping sequentially through all 4 pinches mutates only the targeted control each time', () => {
    const seq: Array<{ pose: 'pinch_index' | 'pinch_middle' | 'pinch_ring' | 'pinch_pinky'; ctrl: 'volume' | 'bass' | 'mid' | 'treble' }> = [
      { pose: 'pinch_index', ctrl: 'volume' },
      { pose: 'pinch_middle', ctrl: 'bass' },
      { pose: 'pinch_ring', ctrl: 'mid' },
      { pose: 'pinch_pinky', ctrl: 'treble' }
    ];

    let now = 1000;
    const open = harness.makeHandPose('open', { palmX: 0.25, palmY: 0.50 });
    for (const item of seq) {
      const startLms = harness.makeHandPose(item.pose, { palmX: 0.25, palmY: 0.55 });
      const moveLms = harness.makeHandPose(item.pose, { palmX: 0.25, palmY: 0.45 });
      controller.processFrame([harness.makeTrackedHand(1, startLms)], now);
      controller.processFrame([harness.makeTrackedHand(1, moveLms)], now + 16);
      expect(storeMod.appStore.getState().decks.A.activeControl).toBe(item.ctrl);
      controller.processFrame([harness.makeTrackedHand(1, open)], now + 32);
      controller.processFrame([harness.makeTrackedHand(1, open)], now + 48);
      now += 200;
    }

    const deck = storeMod.appStore.getState().decks.A;
    expect(deck.volume).toBeGreaterThan(0.75);
    expect(deck.bass).toBeGreaterThan(0.5);
    expect(deck.mid).toBeGreaterThan(0.5);
    expect(deck.treble).toBeGreaterThan(0.5);
  });

  it('T3.07 [F3+F10] active pinch_middle grab drives HandOverlayRenderer pinch line and PoseChipRenderer label', () => {
    const p1 = harness.makeHandPose('pinch_middle', { palmX: 0.25, palmY: 0.55 });
    const p2 = harness.makeHandPose('pinch_middle', { palmX: 0.25, palmY: 0.45 });
    const h1 = harness.makeTrackedHand(1, p1);
    const h2 = harness.makeTrackedHand(1, p2);

    controller.processFrame([h1], 1000);
    const visuals = controller.processFrame([h2], 1016) as HandGestureVisualStateCompat[];
    expect(visuals.length).toBe(1);
    expect(visuals[0].engagedFingertip).toBe(12);
    expect(visuals[0].isGrabActive).toBe(true);
    expect(visuals[0].activeParameterLabel).toBeDefined();
    expect(visuals[0].activeParameterLabel!.toUpperCase()).toContain('BASS');

    const canvas = document.createElement('canvas') as unknown as FakeCanvasElement;
    const overlay = new handOverlayMod.HandOverlayRenderer(canvas as unknown as HTMLCanvasElement);
    overlay.render([h2], 640, 360, 1440, 800, { 1: visuals[0].engagedFingertip! });
    const ctx = canvas.getContext('2d')!;
    expect(ctx.calls.filter((c) => c.op === 'moveTo').length).toBeGreaterThan(
      landmarksMod.HAND_CONNECTIONS.length
    );

    const chipLayer = document.createElement('div') as unknown as FakeElement;
    const chips = new poseChipMod.PoseChipRenderer(chipLayer as unknown as HTMLElement);
    chips.render(visuals, 0, 1440, 800);
    expect(chipLayer.textContent.toUpperCase()).toContain('BASS');
  });

  it('T3.08 [F4+F5] curled/tilted grab release (58 deg) is blocked by geometry and post-grab guard from restarting', () => {
    storeMod.appStore.setDeckPosition('A', 60);
    const pinch = harness.makeHandPose('pinch_middle', { palmX: 0.25, palmY: 0.50 });
    const curledTilt = harness.makeHandPose('clumped_pinch_index', { palmX: 0.25, palmY: 0.50, angleDeg: -58 });
    const rotLeft = harness.makeHandPose('rotate_left', { palmX: 0.25, palmY: 0.50 });

    controller.processFrame([harness.makeTrackedHand(1, pinch)], 1000);
    controller.processFrame([harness.makeTrackedHand(1, curledTilt)], 1016);
    controller.processFrame([harness.makeTrackedHand(1, rotLeft)], 1048);

    expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(false);
    expect(storeMod.appStore.getState().decks.A.currentPositionSec).toBe(60);
  });

  it('T3.09 [F4+F10] post-grab guard emits guarded triggerState for PoseChipRenderer while blocking transport', () => {
    const pinch = harness.makeHandPose('pinch_index', { palmX: 0.25, palmY: 0.50 });
    const thumbs = harness.makeHandPose('thumbs_up', { palmX: 0.25, palmY: 0.50 });

    controller.processFrame([harness.makeTrackedHand(1, pinch)], 1000);
    const visuals = controller.processFrame([harness.makeTrackedHand(1, thumbs)], 1032) as HandGestureVisualStateCompat[];

    expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(false);
    expect(visuals.length).toBe(1);
    expect(visuals[0].triggerState).toBe('guarded');

    const chipLayer = document.createElement('div') as unknown as FakeElement;
    const chips = new poseChipMod.PoseChipRenderer(chipLayer as unknown as HTMLElement);
    chips.render(visuals, 0, 1440, 800);
    expect(chipLayer.innerHTML.toLowerCase()).toContain('guard');
  });

  it('T3.10 [F5+F6] calibrated spiderman thresholds reshape inward/outward pose deadbands cleanly', () => {
    const borderlineInward = harness.makeHandPose('spiderman_inward', { thumbLateralOffset: 0.43 });
    // Before calibration (default spidermanInwardLat = 0.06): thumbLateral ≈ 0.081 falls in deadband
    expect(poseMod.classifyInstantPose(borderlineInward)).toBe('none');

    // With calibrated inward lateral threshold (0.10 > 0.081): shifts cleanly to spiderman_inward
    calMod.saveCalibrationProfile(
      harness.makeCalibratedProfile({
        spidermanInwardDist: 0.65,
        spidermanOutwardDist: 0.80,
        spidermanInwardLat: 0.10,
        spidermanOutwardLat: 0.22
      })
    );
    expect(poseMod.classifyInstantPose(borderlineInward)).toBe('spiderman_inward');
  });

  it('T3.11 [F5+F7] ambiguous poses return none/fist in pose classifier AND generate actionable coaching in CalibrationSession', () => {
    const ambigSpider = harness.makeHandPose('ambiguous_spiderman');
    expect(poseMod.classifyInstantPose(ambigSpider)).toBe('none');

    const session = new calMod.CalibrationSession();
    let now = 1000;
    while (session.getCurrentStep()?.id !== 'spiderman_inward' && !session.isComplete()) {
      const stepId = session.getCurrentStep()!.id as Parameters<typeof harness.makeHandPose>[0];
      const lms = harness.makeHandPose(stepId);
      for (let i = 0; i < 30; i++) {
        harness.processCalibrationFrame(session, lms, now);
        now += 16;
      }
      now += 450;
    }

    const res = harness.processCalibrationFrame(session, ambigSpider, now);
    expect(res.progress).toBe(0);
    expect(res.feedback.length).toBeGreaterThan(5);
  });

  it('T3.12 [F6+F7] full 9-step calibration sweep produces valid finite telemetry across all steps and locks profile', () => {
    const session = new calMod.CalibrationSession();
    let now = 1000;
    const seenSteps: string[] = [];

    for (const stepId of harness.getStepIds(calMod.CALIBRATION_STEPS)) {
      const lms = harness.makeHandPose(stepId as Parameters<typeof harness.makeHandPose>[0]);
      const first = harness.processCalibrationFrame(session, lms, now);
      expect(first.stepId).toBe(stepId);
      seenSteps.push(first.stepId!);
      expect(first.telemetry).not.toBeNull();
      expect(Number.isFinite(first.telemetry!.scale)).toBe(true);

      for (let i = 1; i < 30; i++) {
        harness.processCalibrationFrame(session, lms, now + i * 16);
      }
      now += 30 * 16 + 450;
    }

    expect(seenSteps.length).toBeGreaterThanOrEqual(9);
    expect(session.isComplete()).toBe(true);
    expect(calMod.getActiveCalibrationProfile().isCalibrated).toBe(true);
  });

  it('T3.13 [F6+F8] completing CalibrationModal inside TuningPanel updates TuningPanel badge to Calibrated', () => {
    const panel = new tuningMod.TuningPanel();
    panel.mount(document.body as unknown as HTMLElement);
    let now = 1000;
    const nowSpy = vi.spyOn(performance, 'now').mockImplementation(() => now);
    try {
      expect(document.body.textContent).toContain('Default ratios');
      document.getElementById('btn-start-calibration')!.click();

      for (const stepId of harness.getStepIds(calMod.CALIBRATION_STEPS)) {
        const lms = harness.makeHandPose(stepId as Parameters<typeof harness.makeHandPose>[0]);
        for (let i = 0; i < 30; i++) {
          panel.updateFingerDebug([harness.makeTrackedHand(1, lms)], 640, 360);
          now += 16;
        }
        now += 450;
      }

      const finishBtn = document.getElementById('btn-calibration-finish');
      expect(finishBtn).not.toBeNull();
      finishBtn!.click();

      expect(document.getElementById('calibration-modal-overlay')).toBeNull();
      expect(document.body.textContent).toContain('Calibrated');
      expect(calMod.getActiveCalibrationProfile().isCalibrated).toBe(true);
    } finally {
      nowSpy.mockRestore();
      panel.unmount();
    }
  });

  it('T3.14 [F7+F8] CalibrationModal DOM reflects live telemetry and coaching changes from empty -> small -> valid hand', () => {
    const modal = new calModalMod.CalibrationModal();
    modal.show();
    try {
      modal.processFrame([], 1000, 640, 360);
      const emptyText = document.getElementById('calibration-modal-overlay')!.textContent;
      expect(emptyText.toLowerCase()).toContain('show hand');

      modal.processFrame(harness.makeHandPose('open', { scalePx: 8 }), 1020, 640, 360);
      const smallText = document.getElementById('calibration-modal-overlay')!.textContent;
      expect(smallText.toLowerCase()).toContain('closer');

      modal.processFrame(harness.makeHandPose('open', { scalePx: 108 }), 1040, 640, 360);
      const activeText = document.getElementById('calibration-modal-overlay')!.textContent;
      expect(activeText).toMatch(/(?:^|\D)108(?:\D|$)|2\.0[45]/);

      modal.processFrame(harness.makeHandPose('relaxed', { scalePx: 142, fingerRatio: 1.45 }), 1060, 640, 360);
      const updatedText = document.getElementById('calibration-modal-overlay')!.textContent;
      expect(updatedText).toMatch(/(?:^|\D)142(?:\D|$)|1\.4[45]/);
      expect(updatedText).not.toBe(activeText);
    } finally {
      modal.hide();
    }
  });

  it('T3.15 [F8+F9] SetupScreen stream attaches to CalibrationModal preview and carries over cleanly to StageScreen', async () => {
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

      document.getElementById('btn-setup-calibrate')!.click();
      const modalOverlay = document.getElementById('calibration-modal-overlay')!;
      const modalVideo = modalOverlay.querySelector('video') as unknown as { srcObject: unknown } | null;
      expect(modalVideo).not.toBeNull();
      expect(modalVideo!.srcObject).toBe(cameraMod.cameraService.getStream() as unknown);

      document.getElementById('btn-calibration-close')!.click();
      calMod.saveCalibrationProfile(harness.makeCalibratedProfile());
      storeMod.appStore.setDeckFile('A', { name: 'a.mp3', durationSec: 60, buffer: null });
      storeMod.appStore.setDeckFile('B', { name: 'b.mp3', durationSec: 60, buffer: null });
      storeMod.appStore.setScreen('stage');
      await harness.flushMicrotasks();

      expect(env.getUserMediaCalls).toBe(1);
    } finally {
      router.destroy();
    }
  });

  it('T3.16 [F8+F12] StageScreen gates live Worker hand gestures while CalibrationModal is open and resumes after close', async () => {
    storeMod.appStore.setCameraPermission('granted');
    const stage = new stageMod.StageScreen();
    stage.mount(document.body as unknown as HTMLElement);
    try {
      await harness.flushMicrotasks();

      const worker = env.workers[env.workers.length - 1];
      document.getElementById('btn-header-tuning')!.click();
      document.getElementById('btn-start-calibration')!.click();
      expect(document.getElementById('calibration-modal-overlay')).not.toBeNull();

      worker.emitMessage({
        type: 'result',
        landmarks: [harness.makeHandPose('thumbs_up', { palmX: 0.25, palmY: 0.45 })],
        timestamp: 1000,
        captureTime: 995
      });
      expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(false);

      document.getElementById('btn-calibration-close')!.click();
      worker.emitMessage({
        type: 'result',
        landmarks: [harness.makeHandPose('thumbs_up', { palmX: 0.25, palmY: 0.45 })],
        timestamp: 2000,
        captureTime: 1995
      });
      expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(true);
    } finally {
      stage.unmount();
    }
  });

  it('T3.17 [F9+F10] SetupScreen XSS filename + StageScreen live pinch overlay & PoseChip rendering work cleanly together', async () => {
    const setup = new setupMod.SetupScreen();
    setup.mount(document.body as unknown as HTMLElement);
    const evil = '<img src=x onerror=alert(1)>';
    try {
      storeMod.appStore.setDeckFile('A', { name: evil, durationSec: 100, buffer: null });
      expect(document.getElementById('track-content-a')!.querySelector('img')).toBeNull();
    } finally {
      setup.unmount();
    }

    storeMod.appStore.setCameraPermission('granted');
    const stage = new stageMod.StageScreen();
    stage.mount(document.body as unknown as HTMLElement);
    try {
      await harness.flushMicrotasks();

      expect(document.getElementById('filename-a')!.textContent).toBe(evil);
      expect(document.getElementById('deck-panel-a')!.querySelector('img')).toBeNull();

      const worker = env.workers[env.workers.length - 1];
      worker.emitMessage({
        type: 'result',
        landmarks: [harness.makeHandPose('pinch_index', { palmX: 0.25, palmY: 0.45 })],
        timestamp: 1000,
        captureTime: 995
      });
      expect(storeMod.appStore.getState().decks.A.activeControl).toBe('volume');
    } finally {
      stage.unmount();
    }
  });

  it('T3.18 [F9+F11] leaving StageScreen stops camera tracks, clears intervals, and removes window listeners', async () => {
    storeMod.appStore.setCameraPermission('granted');
    const stage = new stageMod.StageScreen();
    stage.mount(document.body as unknown as HTMLElement);
    let stream: MediaStream;
    try {
      await harness.flushMicrotasks();
      stream = cameraMod.cameraService.getStream()!;
    } finally {
      stage.unmount();
    }

    expect(stream!.getTracks()[0].readyState).toBe('ended');
    expect(env.activeIntervals.size).toBe(0);
    const listenerCount = Array.from(env.windowListeners.values()).reduce((acc, s) => acc + s.size, 0);
    expect(listenerCount).toBe(0);
  });

  it('T3.19 [F10+F11] 120 consecutive PoseChipRenderer + HandOverlayRenderer frames reuse DOM nodes with < 0.5 ms/frame', () => {
    const canvas = document.createElement('canvas') as unknown as FakeCanvasElement;
    const handOverlay = new handOverlayMod.HandOverlayRenderer(canvas as unknown as HTMLCanvasElement);
    const chipLayer = document.createElement('div') as unknown as FakeElement;
    const chipRenderer = new poseChipMod.PoseChipRenderer(chipLayer as unknown as HTMLElement);

    const lms = harness.makeHandPose('pinch_ring', { palmX: 0.25, palmY: 0.45 });
    const hand = harness.makeTrackedHand(1, lms);
    const visual: HandGestureVisualStateCompat = {
      handId: 1,
      deckId: 'A',
      wristScreenX: 300,
      wristScreenY: 400,
      poseName: 'Mid',
      valueChipText: 'Mid +1.0 dB',
      triggerProgress: 0,
      engagedFingertip: 16,
      activeParameterLabel: 'MID',
      isGrabActive: true
    };

    chipRenderer.render([visual], 0, 1440, 800);
    const initialNode = chipLayer.querySelector('.pose-chip-container');

    const t0 = performance.now();
    for (let i = 0; i < 120; i++) {
      handOverlay.render([hand], 640, 360, 1440, 800, { 1: 16 });
      chipRenderer.render([{ ...visual, wristScreenX: 300 + (i % 20) }], 0, 1440, 800);
    }
    const avgMs = (performance.now() - t0) / 120;

    expect(avgMs).toBeLessThan(0.5);
    expect(chipLayer.querySelector('.pose-chip-container')).toBe(initialNode);
  });

  it('T3.20 [F1+F3] dual-hand simultaneous Deck A thumbs_up Play + Deck B pinch_index Volume sweep', () => {
    const thumbsA = harness.makeHandPose('thumbs_up', { palmX: 0.25, palmY: 0.45 });
    const pinchB1 = harness.makeHandPose('pinch_index', { palmX: 0.75, palmY: 0.55 });
    const pinchB2 = harness.makeHandPose('pinch_index', { palmX: 0.75, palmY: 0.40 });

    controller.processFrame(
      [
        harness.makeTrackedHand(1, thumbsA, { deckId: 'A' }),
        harness.makeTrackedHand(2, pinchB1, { deckId: 'B' })
      ],
      1000
    );
    controller.processFrame(
      [
        harness.makeTrackedHand(1, thumbsA, { deckId: 'A' }),
        harness.makeTrackedHand(2, pinchB2, { deckId: 'B' })
      ],
      1016
    );

    expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(true);
    expect(storeMod.appStore.getState().decks.B.isPlaying).toBe(false);
    expect(storeMod.appStore.getState().decks.B.volume).toBeGreaterThan(0.9);
  });
});

export type _EnsureCalibrationModalCompatUsed = CalibrationModalCompat;
export type _EnsureCalibrationProfileCompatUsed = CalibrationProfileCompat;
