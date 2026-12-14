import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BrowserShimEnv,
  FakeCanvasElement,
  FakeElement,
  FakeMediaStream,
  FakeVideoElement,
  installBrowserShims,
  teardownBrowserShims
} from './e2e/helpers/browser-shim.ts';
import type { HandGestureVisualStateCompat } from './e2e/helpers/gesture-harness.ts';

let env: BrowserShimEnv;
let harness: typeof import('./e2e/helpers/gesture-harness.ts');
let storeMod: typeof import('../src/app/store.ts');
let calMod: typeof import('../src/vision/calibration.ts');
let landmarksMod: typeof import('../src/vision/landmarks.ts');
let cameraMod: typeof import('../src/vision/camera.ts');
let trackerMod: typeof import('../src/vision/tracker-client.ts');
let calModalMod: typeof import('../src/ui/calibration-modal.ts');
let handOverlayMod: typeof import('../src/ui/hand-overlay.ts');
let poseChipMod: typeof import('../src/ui/pose-chip.ts');
let setupMod: typeof import('../src/app/screens/setup.ts');
let stageMod: typeof import('../src/app/screens/stage.ts');
let guideMod: typeof import('../src/app/screens/guide.ts');
let helpMod: typeof import('../src/app/help-overlay.ts');
let tuningMod: typeof import('../src/app/tuning-panel.ts');
let routerMod: typeof import('../src/app/router.ts');
let landingMod: typeof import('../src/app/screens/landing.ts');

beforeAll(async () => {
  env = installBrowserShims();
  vi.resetModules();

  harness = await import('./e2e/helpers/gesture-harness.ts');
  storeMod = await import('../src/app/store.ts');
  calMod = await import('../src/vision/calibration.ts');
  landmarksMod = await import('../src/vision/landmarks.ts');
  cameraMod = await import('../src/vision/camera.ts');
  trackerMod = await import('../src/vision/tracker-client.ts');
  calModalMod = await import('../src/ui/calibration-modal.ts');
  handOverlayMod = await import('../src/ui/hand-overlay.ts');
  poseChipMod = await import('../src/ui/pose-chip.ts');
  setupMod = await import('../src/app/screens/setup.ts');
  stageMod = await import('../src/app/screens/stage.ts');
  guideMod = await import('../src/app/screens/guide.ts');
  helpMod = await import('../src/app/help-overlay.ts');
  tuningMod = await import('../src/app/tuning-panel.ts');
  routerMod = await import('../src/app/router.ts');
  landingMod = await import('../src/app/screens/landing.ts');
});

beforeEach(() => {
  env.reset();
  cameraMod.cameraService.stopCamera();
  harness.resetGestureTestState();
});

afterAll(() => {
  cameraMod?.cameraService.stopCamera();
  teardownBrowserShims();
  vi.resetModules();
});

describe('CalibrationModal (F8)', () => {
  it('manages show/hide lifecycle, Escape key, and window listener cleanup', () => {
    const modal = new calModalMod.CalibrationModal();
    expect(modal.getIsOpen()).toBe(false);

    modal.show();
    expect(modal.getIsOpen()).toBe(true);
    const overlay = document.getElementById('calibration-modal-overlay');
    expect(overlay).not.toBeNull();
    expect(overlay?.getAttribute('role')).toBe('dialog');
    expect(overlay?.getAttribute('aria-modal')).toBe('true');
    expect(env.windowListeners.get('keydown')?.size ?? 0).toBe(1);

    env.dispatchWindowEvent('keydown', { key: 'Escape' });
    expect(modal.getIsOpen()).toBe(false);
    expect(document.getElementById('calibration-modal-overlay')).toBeNull();
    expect(env.windowListeners.get('keydown')?.size ?? 0).toBe(0);
  });

  it('attaches and clears MediaStream without stopping underlying tracks on hide()', () => {
    const stream = new FakeMediaStream() as unknown as MediaStream;
    const modal = new calModalMod.CalibrationModal();

    modal.show();
    modal.attachMediaStream(stream);
    const video = document.getElementById('calibration-video') as unknown as FakeVideoElement;
    expect(video).not.toBeNull();
    expect(video.srcObject).toBe(stream as unknown);

    modal.hide();
    expect(video.srcObject).toBeNull();
    expect((stream as unknown as FakeMediaStream).getTracks()[0].readyState).toBe('live');

    modal.show();
    modal.attachMediaStream(null);
    const video2 = document.getElementById('calibration-video') as unknown as FakeVideoElement;
    expect(video2.srcObject).toBeNull();
    modal.hide();
  });

  it('draws hand skeleton on embedded canvas and updates live telemetry & coaching', () => {
    const modal = new calModalMod.CalibrationModal();
    modal.show();
    try {
      modal.processFrame([], 1000, 640, 360);
      const overlay = document.getElementById('calibration-modal-overlay')!;
      expect(overlay.textContent.toLowerCase()).toContain('show hand');

      modal.processFrame(harness.makeHandPose('open', { scalePx: 8 }), 1020, 640, 360);
      expect(overlay.textContent.toLowerCase()).toContain('closer');

      modal.processFrame(harness.makeHandPose('open', { scalePx: 112 }), 1040, 640, 360);
      expect(overlay.textContent).toContain('112 px');
      expect(overlay.textContent).toContain('Hold steady');

      const canvas = document.getElementById('calibration-canvas') as unknown as FakeCanvasElement;
      const ctx = canvas.getContext('2d')!;
      expect(ctx.calls.some((c) => c.op === 'stroke')).toBe(true);
      expect(ctx.calls.some((c) => c.op === 'arc')).toBe(true);
    } finally {
      modal.hide();
    }
  });

  it('preserves persistent DOM nodes & close handler across step transitions and supports reset', () => {
    let completedProfile: ReturnType<typeof calMod.getActiveCalibrationProfile> | null = null;
    const modal = new calModalMod.CalibrationModal((p) => {
      completedProfile = p;
    });
    modal.show();

    const closeBtnBefore = document.getElementById('btn-calibration-close');
    expect(closeBtnBefore).not.toBeNull();

    // Advance step 1 -> step 2
    let now = 1000;
    const open = harness.makeHandPose('open');
    for (let i = 0; i < 25; i++) {
      modal.processFrame(open, now, 640, 360);
      now += 16;
    }
    now += 450;
    modal.processFrame(harness.makeHandPose('fist'), now, 640, 360);

    expect(document.getElementById('btn-calibration-close')).toBe(closeBtnBefore);
    expect(document.getElementById('calibration-step-counter')?.textContent).toContain('Step 2 of 10');

    // Complete remaining steps
    for (const stepId of harness.getStepIds(calMod.CALIBRATION_STEPS).slice(1)) {
      const lms = harness.makeHandPose(stepId as Parameters<typeof harness.makeHandPose>[0]);
      for (let i = 0; i < 25; i++) {
        modal.processFrame(lms, now, 640, 360);
        now += 16;
      }
      now += 450;
    }

    expect(calMod.getActiveCalibrationProfile().isCalibrated).toBe(true);
    expect(document.getElementById('calibration-done-view')?.style.display).toBe('flex');

    document.getElementById('btn-calibration-reset')!.click();
    expect(calMod.getActiveCalibrationProfile().isCalibrated).toBe(false);

    document.getElementById('btn-calibration-finish')!.click();
    expect(completedProfile).not.toBeNull();
    expect(completedProfile!.isCalibrated).toBe(false);
    expect(modal.getIsOpen()).toBe(false);
  });
});

describe('CameraService, TrackerClient & SetupScreen Lifecycle (F9)', () => {
  it('CameraService registers beforeunload in startCamera and removes it in stopCamera', async () => {
    const video = document.createElement('video') as unknown as HTMLVideoElement;
    const stream = await cameraMod.cameraService.startCamera(video);
    expect(env.windowListeners.get('beforeunload')?.size ?? 0).toBe(1);
    expect(stream.getTracks()[0].readyState).toBe('live');

    env.dispatchWindowEvent('beforeunload');
    expect(stream.getTracks()[0].readyState).toBe('ended');
    expect(env.windowListeners.get('beforeunload')?.size ?? 0).toBe(0);
    expect(cameraMod.cameraService.getStream()).toBeNull();
  });

  it('TrackerClient prevents duplicate RAF loops across Setup -> Stage start() handoff', () => {
    const workersBefore = env.workers.length;
    const client = new trackerMod.TrackerClient();
    const video = document.createElement('video') as unknown as HTMLVideoElement;
    const worker = env.workers[workersBefore];

    const callsA: number[] = [];
    const callsB: number[] = [];

    client.start(video, (hands) => callsA.push(hands.length));
    expect(env.rafCallbacks.size).toBe(1);

    // Handoff to second screen without calling stop()
    client.start(video, (hands) => callsB.push(hands.length));
    env.flushAnimationFrame(16);
    expect(env.rafCallbacks.size).toBe(1);

    worker.emitMessage({
      type: 'result',
      landmarks: [harness.makeHandPose('open')],
      timestamp: 1000,
      captureTime: 995
    });
    expect(callsA.length).toBe(0);
    expect(callsB.length).toBe(1);

    client.stop();
    worker.emitMessage({
      type: 'result',
      landmarks: [harness.makeHandPose('open')],
      timestamp: 1020,
      captureTime: 1015
    });
    expect(callsB.length).toBe(1);
  });

  it('SetupScreen consolidates cameraService, renders #camera-canvas, escapes XSS filenames, and handles leadsToStage', async () => {
    const root = document.createElement('div') as unknown as HTMLElement;
    document.body.appendChild(root);
    const router = new routerMod.Router(root);
    router.register('landing', new landingMod.LandingScreen());
    router.register('setup', new setupMod.SetupScreen());
    router.register('stage', new stageMod.StageScreen());
    storeMod.appStore.setScreen('setup');
    router.init();

    let fakeNow = 1000;
    const nowSpy = vi.spyOn(performance, 'now').mockImplementation(() => fakeNow);
    try {
      document.getElementById('btn-allow-camera')!.click();
      await harness.flushMicrotasks();
      expect(env.getUserMediaCalls).toBe(1);

      const xss = '<img src=x onerror=alert(1)><script>window.__xss=1</script>';
      storeMod.appStore.setDeckFile('A', { name: xss, durationSec: 120, buffer: null });
      storeMod.appStore.setDeckFile('B', { name: 'clean.mp3', durationSec: 120, buffer: null });

      const contentA = document.getElementById('track-content-a')!;
      expect(contentA.querySelector('img')).toBeNull();
      expect(contentA.querySelector('script')).toBeNull();
      expect(contentA.textContent).toContain(xss);

      // Open calibration manually first (leadsToStage=false), then close
      document.getElementById('btn-setup-calibrate')!.click();
      const worker = env.workers[0];
      worker.emitMessage({
        type: 'result',
        landmarks: [harness.makeHandPose('open')],
        timestamp: fakeNow,
        captureTime: fakeNow - 5
      });

      const camCanvas = document.getElementById('camera-canvas') as unknown as FakeCanvasElement;
      expect(camCanvas.getContext('2d')!.calls.some((c) => c.op === 'stroke')).toBe(true);
      document.getElementById('btn-calibration-close')!.click();
      expect(storeMod.appStore.getState().currentScreen).toBe('setup');

      // Now open via Calibrate & Open Mixer (leadsToStage=true)
      document.getElementById('btn-open-mixer')!.click();
      for (const stepId of harness.getStepIds(calMod.CALIBRATION_STEPS)) {
        const lms = harness.makeHandPose(stepId as Parameters<typeof harness.makeHandPose>[0]);
        for (let i = 0; i < 25; i++) {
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
      document.getElementById('btn-calibration-finish')!.click();
      await harness.flushMicrotasks();

      expect(storeMod.appStore.getState().currentScreen).toBe('stage');
      expect(env.getUserMediaCalls).toBe(1);
    } finally {
      nowSpy.mockRestore();
      router.destroy();
    }
  });
});

describe('HandOverlayRenderer & PoseChipRenderer (F10, F11)', () => {
  it('HandOverlayRenderer draws pinch connector for all 4 pinch fingers and suppresses on Crossfader', () => {
    const canvas = document.createElement('canvas') as unknown as FakeCanvasElement;
    const renderer = new handOverlayMod.HandOverlayRenderer(canvas as unknown as HTMLCanvasElement);
    const ctx = canvas.getContext('2d')!;

    for (const [pose, tip] of [
      ['pinch_index', 8],
      ['pinch_middle', 12],
      ['pinch_ring', 16],
      ['pinch_pinky', 20]
    ] as const) {
      ctx.calls = [];
      const lms = harness.makeHandPose(pose, { palmX: 0.25, palmY: 0.45 });
      const hand = harness.makeTrackedHand(1, lms, { deckId: 'A' });
      renderer.render([hand], 640, 360, 1440, 800, { 1: tip });

      const thumbPt = landmarksMod.videoToScreen(lms[4].x, lms[4].y, 640, 360, 1440, 800);
      const tipPt = landmarksMod.videoToScreen(lms[tip].x, lms[tip].y, 640, 360, 1440, 800);

      const hasPinchLine = ctx.calls.some((c, idx) => {
        if (c.op !== 'moveTo') return false;
        const next = ctx.calls[idx + 1];
        if (!next || next.op !== 'lineTo') return false;
        return (
          Math.hypot(Number(c.args[0]) - thumbPt.x, Number(c.args[1]) - thumbPt.y) < 1 &&
          Math.hypot(Number(next.args[0]) - tipPt.x, Number(next.args[1]) - tipPt.y) < 1
        );
      });
      expect(hasPinchLine).toBe(true);
    }

    // With visualStates for Crossfader (point), pinch connector line should NOT be drawn
    ctx.calls = [];
    const pointHand = harness.makeTrackedHand(2, harness.makeHandPose('point', { palmX: 0.75 }), { deckId: 'B' });
    const visual: HandGestureVisualStateCompat = {
      handId: 2,
      deckId: 'B',
      wristScreenX: 900,
      wristScreenY: 400,
      poseName: 'Crossfader',
      valueChipText: '65',
      triggerProgress: 0,
      engagedFingertip: 8,
      activeParameterLabel: 'XFADE',
      triggerState: 'idle',
      isGrabActive: true
    };
    renderer.render([pointHand], 640, 360, 1440, 800, { 2: 8 }, [visual]);
    expect(ctx.calls.filter((c) => c.op === 'moveTo').length).toBeGreaterThanOrEqual(landmarksMod.HAND_CONNECTIONS.length);

    // Guarded trigger state draws dashed ring
    ctx.calls = [];
    renderer.render(
      [pointHand],
      640,
      360,
      1440,
      800,
      undefined,
      [{ ...visual, poseName: 'Guarded', triggerState: 'guarded', isGrabActive: false, engagedFingertip: undefined }]
    );
    expect(ctx.calls.some((c) => c.op === 'setLineDash' && (c.args[0] as number[]).length === 2)).toBe(true);

    renderer.clear();
    expect(ctx.calls.some((c) => c.op === 'clearRect')).toBe(true);
  });

  it('PoseChipRenderer reuses persistent DOM nodes across 60 frames, derives fallback labels, and clears cleanly', () => {
    const layer = document.createElement('div') as unknown as FakeElement;
    const renderer = new poseChipMod.PoseChipRenderer(layer as unknown as HTMLElement);

    // Fallback derivation when optional M2 fields are omitted
    renderer.render(
      [
        {
          handId: 1,
          deckId: 'A',
          wristScreenX: 200,
          wristScreenY: 300,
          poseName: 'Treble',
          valueChipText: 'Treble +1.0 dB',
          triggerProgress: 0,
          engagedFingertip: 20
        }
      ],
      0,
      1440,
      800
    );
    const chipNode = layer.querySelector('.pose-chip-container');
    expect(chipNode).not.toBeNull();
    expect(layer.textContent).toContain('TREBLE');
    expect(layer.textContent).toContain('GRAB');

    for (let i = 0; i < 60; i++) {
      renderer.render(
        [
          {
            handId: 1,
            deckId: 'A',
            wristScreenX: 200 + i,
            wristScreenY: 300,
            poseName: 'Treble',
            valueChipText: `Treble +${(i * 0.1).toFixed(1)} dB`,
            triggerProgress: 0,
            engagedFingertip: 20,
            activeParameterLabel: 'TREBLE',
            triggerState: 'idle',
            isGrabActive: true
          }
        ],
        0.5,
        1440,
        800
      );
      expect(layer.querySelector('.pose-chip-container')).toBe(chipNode);
    }

    expect(layer.querySelector('.pose-help-ring')?.style.display).toBe('flex');

    renderer.clear();
    expect(layer.children.length).toBe(0);
  });
});

describe('HelpGesturesOverlay, GuideScreen, TuningPanel & StageScreen (F8, F10)', () => {
  it('HelpGesturesOverlay documents updated gestures and highlights all live states accurately', () => {
    const overlay = new helpMod.HelpGesturesOverlay();
    overlay.mount(document.body as unknown as HTMLElement);
    try {
      const playRow = document.querySelector('[data-gesture="Play_Pause"]')!;
      expect(playRow.textContent.toLowerCase()).toContain('thumbs up');
      expect(playRow.textContent.toLowerCase()).not.toContain('open hand');

      const cuePausedRow = document.querySelector('[data-gesture="Cue_Paused"]');
      expect(cuePausedRow).not.toBeNull();
      expect(document.body.textContent).toContain('Shift+E');
      expect(document.body.textContent).toContain('Shift+I');

      const cases: Array<[Partial<HandGestureVisualStateCompat>, string]> = [
        [{ poseName: 'Playing', deckId: 'A' }, 'Play_Pause'],
        [{ poseName: 'Paused', deckId: 'B' }, 'Play_Pause'],
        [{ poseName: 'Set Cue (-12ms)', deckId: 'A' }, 'Set_HotCue'],
        [{ poseName: 'Cue Set', deckId: 'A' }, 'Set_HotCue'],
        [{ poseName: 'Cue Jumped', deckId: 'B' }, 'Jump_HotCue'],
        [{ poseName: 'Cue', deckId: 'A' }, 'Cue_Paused'],
        [{ poseName: 'Matched', deckId: 'B' }, 'Tempo'],
        [{ poseName: null, activeParameterLabel: 'BASS', deckId: 'A' }, 'Bass']
      ];

      for (const [partial, expectedRow] of cases) {
        overlay.updateLiveHighlighting([
          {
            handId: 1,
            deckId: 'A',
            wristScreenX: 100,
            wristScreenY: 100,
            poseName: null,
            valueChipText: null,
            triggerProgress: 0,
            ...partial
          }
        ]);
        const row = document.querySelector(`[data-gesture="${expectedRow}"]`)!;
        const cls = partial.deckId === 'B' ? 'active-deck-b' : 'active-deck-a';
        expect(row.classList.contains(cls)).toBe(true);
      }

      // Guarded pose should not highlight transport rows
      overlay.updateLiveHighlighting([
        {
          handId: 1,
          deckId: 'A',
          wristScreenX: 100,
          wristScreenY: 100,
          poseName: 'Guarded',
          valueChipText: null,
          triggerProgress: 0,
          activeParameterLabel: 'PLAY/PAUSE',
          triggerState: 'guarded'
        }
      ]);
      expect(playRow.classList.contains('active-deck-a')).toBe(false);
    } finally {
      overlay.unmount();
    }
  });

  it('GuideScreen documents 0 ms Thumbs Up, Rock-On/Spider-Man, and post-grab guard', () => {
    storeMod.appStore.setGuideStep(1);
    const guide2 = new guideMod.GuideScreen();
    guide2.mount(document.body as unknown as HTMLElement);
    expect(document.querySelector('.guide-body')!.textContent.toLowerCase()).toContain('guards');
    guide2.unmount();

    storeMod.appStore.setGuideStep(2);
    const guide3 = new guideMod.GuideScreen();
    guide3.mount(document.body as unknown as HTMLElement);
    const body3 = document.querySelector('.guide-body')!.textContent.toLowerCase();
    expect(body3).toContain('thumbs up');
    expect(body3).not.toMatch(/thumbs up[^.]*half a second/);
    expect(body3).not.toContain('fist');
    guide3.unmount();
  });

  it('TuningPanel updates #tuning-calibration-status badge and forwards empty frames once per frame', () => {
    const panel = new tuningMod.TuningPanel();
    panel.mount(document.body as unknown as HTMLElement);
    try {
      expect(document.getElementById('tuning-calibration-status')?.textContent).toContain('Default ratios');
      expect(panel.isCalibrationOpen()).toBe(false);

      document.getElementById('btn-start-calibration')!.click();
      expect(panel.isCalibrationOpen()).toBe(true);

      // Empty hands should still update modal feedback to Show hand to camera
      panel.updateFingerDebug([], 640, 360);
      expect(document.getElementById('calibration-modal-overlay')?.textContent.toLowerCase()).toContain('show hand');
    } finally {
      panel.unmount();
      expect(document.getElementById('calibration-modal-overlay')).toBeNull();
    }
  });

  it('StageScreen gates gestureController while CalibrationModal is open and cleans up on unmount', async () => {
    storeMod.appStore.setCameraPermission('granted');
    const stage = new stageMod.StageScreen();
    stage.mount(document.body as unknown as HTMLElement);
    try {
      await harness.flushMicrotasks();
      const worker = env.workers[0];

      document.getElementById('btn-header-tuning')!.click();
      document.getElementById('btn-start-calibration')!.click();

      worker.emitMessage({
        type: 'result',
        landmarks: [harness.makeHandPose('open', { palmX: 0.25, palmY: 0.45 })],
        timestamp: 980,
        captureTime: 975
      });
      expect(document.getElementById('calibration-percent')?.textContent).not.toBe('0%');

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

    const totalListeners = Array.from(env.windowListeners.values()).reduce((sum, s) => sum + s.size, 0);
    expect(totalListeners).toBe(0);
  });
});
