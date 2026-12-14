import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BrowserShimEnv,
  FakeCanvasElement,
  FakeElement,
  FakeVideoElement,
  installBrowserShims,
  teardownBrowserShims
} from './helpers/browser-shim.ts';
import type {
  CalibrationFrameResultCompat,
  CalibrationModalCompat,
  CalibrationProfileCompat,
  HandGestureVisualStateCompat,
  NodeChildProcessSubset,
  NodeFsSubset,
  NodePathSubset
} from './helpers/gesture-harness.ts';
import type { GestureController } from '../../src/gesture/controller.ts';
import type { NormalizedLandmark } from '../../src/vision/landmarks.ts';

let WORKSPACE_ROOT = '';
let fs: NodeFsSubset;
let path: NodePathSubset;
let execSync: NodeChildProcessSubset['execSync'];

let env: BrowserShimEnv;
let harness: typeof import('./helpers/gesture-harness.ts');
let storeMod: typeof import('../../src/app/store.ts');
let poseMod: typeof import('../../src/vision/pose.ts');
let calMod: typeof import('../../src/vision/calibration.ts');
let grabMod: typeof import('../../src/gesture/grab.ts');
let cameraMod: typeof import('../../src/vision/camera.ts');
let landmarksMod: typeof import('../../src/vision/landmarks.ts');
let calModalMod: typeof import('../../src/ui/calibration-modal.ts');
let handOverlayMod: typeof import('../../src/ui/hand-overlay.ts');
let poseChipMod: typeof import('../../src/ui/pose-chip.ts');
let setupMod: typeof import('../../src/app/screens/setup.ts');
let stageMod: typeof import('../../src/app/screens/stage.ts');
let guideMod: typeof import('../../src/app/screens/guide.ts');
let landingMod: typeof import('../../src/app/screens/landing.ts');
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
  poseMod = await import('../../src/vision/pose.ts');
  calMod = await import('../../src/vision/calibration.ts');
  grabMod = await import('../../src/gesture/grab.ts');
  cameraMod = await import('../../src/vision/camera.ts');
  landmarksMod = await import('../../src/vision/landmarks.ts');
  calModalMod = await import('../../src/ui/calibration-modal.ts');
  handOverlayMod = await import('../../src/ui/hand-overlay.ts');
  poseChipMod = await import('../../src/ui/pose-chip.ts');
  setupMod = await import('../../src/app/screens/setup.ts');
  stageMod = await import('../../src/app/screens/stage.ts');
  guideMod = await import('../../src/app/screens/guide.ts');
  landingMod = await import('../../src/app/screens/landing.ts');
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

function feedNeutralRest(ctrl: GestureController, startMs: number, count = 4, palmX = 0.25): void {
  const neutral = harness.makeHandPose('relaxed', { palmX, palmY: 0.5 });
  for (let i = 0; i < count; i++) {
    ctrl.processFrame([harness.makeTrackedHand(1, neutral, { palmX, palmY: 0.5 })], startMs + i * 150);
  }
}

function completeCalibrationStep(
  session: InstanceType<typeof calMod.CalibrationSession>,
  pose: Parameters<typeof harness.makeHandPose>[0],
  startNow: number
): { nextNow: number; lastResult: CalibrationFrameResultCompat } {
  const lms = harness.makeHandPose(pose, { palmX: 0.25, palmY: 0.45 });
  let now = startNow;
  let lastResult = harness.processCalibrationFrame(session, lms, now);
  for (let i = 0; i < 40 && !lastResult.isStepComplete; i++) {
    now += 16;
    lastResult = harness.processCalibrationFrame(session, lms, now);
  }
  return { nextNow: now + 450, lastResult };
}

describe('Tier 1 — Happy Path Feature Suite (F1–F12)', () => {
  // =========================================================================
  // F1: Zero-latency thumbs_up Play/Pause (5 tests)
  // =========================================================================
  describe('F1: Zero-latency thumbs_up Play/Pause', () => {
    it('F1.1 starts paused deck on frame 1 of thumbs_up with 0 ms hold delay', () => {
      const thumbs = harness.makeHandPose('thumbs_up', { palmX: 0.25, palmY: 0.45 });
      controller.processFrame([harness.makeTrackedHand(1, thumbs)], 1000);
      expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(true);
    });

    it('F1.2 pauses a playing deck immediately on first thumbs_up frame after unlatch', () => {
      const thumbs = harness.makeHandPose('thumbs_up', { palmX: 0.25, palmY: 0.45 });
      controller.processFrame([harness.makeTrackedHand(1, thumbs)], 1000);
      expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(true);

      feedNeutralRest(controller, 1100, 4, 0.25);
      controller.processFrame([harness.makeTrackedHand(1, thumbs)], 2000);
      expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(false);
    });

    it('F1.3 preserves playback position across thumbs_up pause and resume', () => {
      storeMod.appStore.setDeckPosition('A', 42.5);
      const thumbs = harness.makeHandPose('thumbs_up', { palmX: 0.25, palmY: 0.45 });
      controller.processFrame([harness.makeTrackedHand(1, thumbs)], 1000);
      expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(true);
      expect(storeMod.appStore.getState().decks.A.currentPositionSec).toBe(42.5);

      feedNeutralRest(controller, 1100, 4, 0.25);
      controller.processFrame([harness.makeTrackedHand(1, thumbs)], 2000);
      expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(false);
      expect(storeMod.appStore.getState().decks.A.currentPositionSec).toBe(42.5);
    });

    it('F1.4 controls Deck A and Deck B playback independently via thumbs_up', () => {
      const thumbsB = harness.makeHandPose('thumbs_up', { palmX: 0.75, palmY: 0.45 });
      controller.processFrame([harness.makeTrackedHand(2, thumbsB, { deckId: 'B' })], 1000);
      expect(storeMod.appStore.getState().decks.B.isPlaying).toBe(true);
      expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(false);
    });

    it('F1.5 ignores non-zero holdTimeMs tuning for Play/Pause and stays 0 ms instant', () => {
      storeMod.appStore.updateTuning({ holdTimeMs: 800 });
      const thumbs = harness.makeHandPose('thumbs_up', { palmX: 0.25, palmY: 0.45 });
      controller.processFrame([harness.makeTrackedHand(1, thumbs)], 1000);
      expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(true);
    });
  });

  // =========================================================================
  // F2: Remove open Play/Pause trigger (5 tests)
  // =========================================================================
  describe('F2: Remove open Play/Pause trigger', () => {
    it('F2.1 open hand on Deck A while paused never starts playback', () => {
      const open = harness.makeHandPose('open', { palmX: 0.25, palmY: 0.45 });
      controller.processFrame([harness.makeTrackedHand(1, open)], 1000);
      expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(false);
    });

    it('F2.2 open hand on Deck A while playing never pauses playback', () => {
      storeMod.appStore.setTransportPlaying('A', true);
      const open = harness.makeHandPose('open', { palmX: 0.25, palmY: 0.45 });
      controller.processFrame([harness.makeTrackedHand(1, open)], 1000);
      expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(true);
    });

    it('F2.3 sustained open hand for 2000 ms (120 frames) never triggers play_pause', () => {
      const open = harness.makeHandPose('open', { palmX: 0.25, palmY: 0.45 });
      for (let i = 0; i < 120; i++) {
        controller.processFrame([harness.makeTrackedHand(1, open)], 1000 + i * 16);
      }
      expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(false);

      storeMod.appStore.setTransportPlaying('A', true);
      for (let i = 0; i < 120; i++) {
        controller.processFrame([harness.makeTrackedHand(1, open)], 4000 + i * 16);
      }
      expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(true);
    });

    it('F2.4 open hand on Deck B while playing never pauses Deck B', () => {
      storeMod.appStore.setTransportPlaying('B', true);
      const openB = harness.makeHandPose('open', { palmX: 0.75, palmY: 0.45 });
      for (let i = 0; i < 10; i++) {
        controller.processFrame([harness.makeTrackedHand(2, openB, { deckId: 'B' })], 1000 + i * 20);
      }
      expect(storeMod.appStore.getState().decks.B.isPlaying).toBe(true);
    });

    it('F2.5 reaching open -> pinch_index -> releasing to open leaves playback uninterrupted', () => {
      storeMod.appStore.setTransportPlaying('A', true);
      const open = harness.makeHandPose('open', { palmX: 0.25, palmY: 0.50 });
      const pinch = harness.makeHandPose('pinch_index', { palmX: 0.25, palmY: 0.40 });

      controller.processFrame([harness.makeTrackedHand(1, open)], 1000);
      controller.processFrame([harness.makeTrackedHand(1, pinch)], 1016);
      controller.processFrame([harness.makeTrackedHand(1, pinch)], 1032);
      controller.processFrame([harness.makeTrackedHand(1, open)], 1048);
      controller.processFrame([harness.makeTrackedHand(1, open)], 1064);

      expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(true);
    });
  });

  // =========================================================================
  // F3: Zero-latency continuous grabs (6 tests)
  // =========================================================================
  describe('F3: Zero-latency continuous grabs', () => {
    it('F3.1 GrabController engages at 0 ms and outputs new value at dt = 16 ms', () => {
      const grab = new grabMod.GrabController();
      grab.startGrab({ type: 'deck', deckId: 'A', control: 'volume' }, 0.75, 0.25, 0.50, 1000);
      const res = grab.updateGrab(0.25, 0.40, 1016, 1.0);
      expect(res).not.toBeNull();
      expect(res!.hasValueChange).toBe(true);
      expect(res!.newU).toBeGreaterThan(0.9);
    });

    it('F3.2 pinch_index engages immediately on frame 1 in GestureController and adjusts Volume', () => {
      const p1 = harness.makeHandPose('pinch_index', { palmX: 0.25, palmY: 0.55 });
      const p2 = harness.makeHandPose('pinch_index', { palmX: 0.25, palmY: 0.45 });

      controller.processFrame([harness.makeTrackedHand(1, p1)], 1000);
      expect(storeMod.appStore.getState().decks.A.activeControl).toBe('volume');

      controller.processFrame([harness.makeTrackedHand(1, p2)], 1016);
      expect(storeMod.appStore.getState().decks.A.volume).toBeGreaterThan(0.75);
    });

    it('F3.3 pinch_middle, pinch_ring, and pinch_pinky engage Bass, Mid, and Treble immediately', () => {
      const checks: Array<{ pose: 'pinch_middle' | 'pinch_ring' | 'pinch_pinky'; control: 'bass' | 'mid' | 'treble' }> = [
        { pose: 'pinch_middle', control: 'bass' },
        { pose: 'pinch_ring', control: 'mid' },
        { pose: 'pinch_pinky', control: 'treble' }
      ];

      checks.forEach((item, idx) => {
        const ctrl = harness.resetGestureTestState();
        const t0 = 1000 + idx * 1000;
        const h1 = harness.makeHandPose(item.pose, { palmX: 0.25, palmY: 0.55 });
        const h2 = harness.makeHandPose(item.pose, { palmX: 0.25, palmY: 0.45 });

        ctrl.processFrame([harness.makeTrackedHand(1, h1)], t0);
        expect(storeMod.appStore.getState().decks.A.activeControl).toBe(item.control);

        ctrl.processFrame([harness.makeTrackedHand(1, h2)], t0 + 16);
        expect(storeMod.appStore.getState().decks.A[item.control]).toBeGreaterThan(0.5);
      });
    });

    it('F3.4 peace sign engages Tempo immediately upon pose confirmation and shifts deck tempo', () => {
      const peace1 = harness.makeHandPose('peace', { palmX: 0.25, palmY: 0.55 });
      const peace2 = harness.makeHandPose('peace', { palmX: 0.25, palmY: 0.35 });

      controller.processFrame([harness.makeTrackedHand(1, peace1)], 1000);
      controller.processFrame([harness.makeTrackedHand(1, peace1)], 1016);
      controller.processFrame([harness.makeTrackedHand(1, peace1)], 1032);
      expect(storeMod.appStore.getState().decks.A.activeControl).toBe('tempo');

      controller.processFrame([harness.makeTrackedHand(1, peace2)], 1048);
      expect(storeMod.appStore.getState().decks.A.tempo).toBeGreaterThan(0.5);
    });

    it('F3.5 point sign engages Crossfader immediately upon pose confirmation and slides horizontally', () => {
      const point1 = harness.makeHandPose('point', { palmX: 0.40, palmY: 0.50 });
      const point2 = harness.makeHandPose('point', { palmX: 0.50, palmY: 0.50 });

      controller.processFrame([harness.makeTrackedHand(1, point1, { deckId: 'A' })], 1000);
      controller.processFrame([harness.makeTrackedHand(1, point1, { deckId: 'A' })], 1016);
      controller.processFrame([harness.makeTrackedHand(1, point1, { deckId: 'A' })], 1032);
      expect(storeMod.appStore.getState().activeCrossfader).toBe(true);

      controller.processFrame([harness.makeTrackedHand(1, point2, { deckId: 'A' })], 1048);
      expect(storeMod.appStore.getState().crossfader).toBeGreaterThan(0.5);
    });

    it('F3.6 quick double-tap on a continuous control triggers reset toward default', () => {
      const grab = new grabMod.GrabController();
      grab.startGrab({ type: 'deck', deckId: 'A', control: 'bass' }, 0.85, 0.25, 0.50, 1000);
      const firstEnd = grab.endGrab(1150);
      expect(firstEnd).not.toBeNull();
      expect(firstEnd!.isReset).toBe(false);

      grab.startGrab({ type: 'deck', deckId: 'A', control: 'bass' }, 0.85, 0.25, 0.50, 1300);
      const secondEnd = grab.endGrab(1420);
      expect(secondEnd).not.toBeNull();
      expect(secondEnd!.isReset).toBe(true);
    });
  });

  // =========================================================================
  // F4: Post-grab guard window (6 tests)
  // =========================================================================
  describe('F4: Post-grab guard window', () => {
    it('F4.1 blocks thumbs_up play_pause immediately after releasing pinch_index', () => {
      const pinch = harness.makeHandPose('pinch_index', { palmX: 0.25, palmY: 0.50 });
      const thumbs = harness.makeHandPose('thumbs_up', { palmX: 0.25, palmY: 0.50 });

      controller.processFrame([harness.makeTrackedHand(1, pinch)], 1000);
      controller.processFrame([harness.makeTrackedHand(1, pinch)], 1016);
      expect(storeMod.appStore.getState().decks.A.activeControl).toBe('volume');
      // Release into thumbs_up across frame end + immediate trigger attempt
      for (let t = 1032; t <= 1120; t += 16) {
        controller.processFrame([harness.makeTrackedHand(1, thumbs)], t);
      }

      expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(false);
    });

    it('F4.2 blocks rotate_left restart immediately after releasing pinch_middle while paused', () => {
      storeMod.appStore.setDeckPosition('A', 30);
      const pinch = harness.makeHandPose('pinch_middle', { palmX: 0.25, palmY: 0.50 });
      const rotLeft = harness.makeHandPose('rotate_left', { palmX: 0.25, palmY: 0.50 });

      controller.processFrame([harness.makeTrackedHand(1, pinch)], 1000);
      controller.processFrame([harness.makeTrackedHand(1, pinch)], 1016);
      expect(storeMod.appStore.getState().decks.A.activeControl).toBe('bass');
      for (let t = 1032; t <= 1120; t += 16) {
        controller.processFrame([harness.makeTrackedHand(1, rotLeft)], t);
      }

      expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(false);
      expect(storeMod.appStore.getState().decks.A.currentPositionSec).toBe(30);
    });

    it('F4.3 blocks rotate_right cue_paused immediately after releasing pinch_middle', () => {
      storeMod.appStore.setHotCuePosition('A', 12);
      storeMod.appStore.setDeckPosition('A', 45);
      const pinch = harness.makeHandPose('pinch_middle', { palmX: 0.25, palmY: 0.50 });
      const rotRight = harness.makeHandPose('rotate_right', { palmX: 0.25, palmY: 0.50 });

      controller.processFrame([harness.makeTrackedHand(1, pinch)], 1000);
      controller.processFrame([harness.makeTrackedHand(1, pinch)], 1016);
      expect(storeMod.appStore.getState().decks.A.activeControl).toBe('bass');
      for (let t = 1032; t <= 1120; t += 16) {
        controller.processFrame([harness.makeTrackedHand(1, rotRight)], t);
      }

      expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(false);
      expect(storeMod.appStore.getState().decks.A.currentPositionSec).toBe(45);
    });

    it('F4.4 blocks thumbs_up immediately after releasing point or peace grab', () => {
      const peace = harness.makeHandPose('peace', { palmX: 0.25, palmY: 0.50 });
      const thumbs = harness.makeHandPose('thumbs_up', { palmX: 0.25, palmY: 0.50 });

      controller.processFrame([harness.makeTrackedHand(1, peace)], 1000);
      controller.processFrame([harness.makeTrackedHand(1, peace)], 1016);
      controller.processFrame([harness.makeTrackedHand(1, peace)], 1032);
      expect(storeMod.appStore.getState().decks.A.activeControl).toBe('tempo');
      for (let t = 1048; t <= 1136; t += 16) {
        controller.processFrame([harness.makeTrackedHand(1, thumbs)], t);
      }

      expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(false);

      const ctrl2 = harness.resetGestureTestState();
      const point = harness.makeHandPose('point', { palmX: 0.40, palmY: 0.50 });
      ctrl2.processFrame([harness.makeTrackedHand(1, point, { deckId: 'A' })], 1000);
      ctrl2.processFrame([harness.makeTrackedHand(1, point, { deckId: 'A' })], 1016);
      ctrl2.processFrame([harness.makeTrackedHand(1, point, { deckId: 'A' })], 1032);
      expect(storeMod.appStore.getState().activeCrossfader).toBe(true);
      for (let t = 1048; t <= 1136; t += 16) {
        ctrl2.processFrame([harness.makeTrackedHand(1, thumbs)], t);
      }

      expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(false);
    });

    it('F4.5 allows thumbs_up play_pause cleanly once the post-grab guard window expires', () => {
      const pinch = harness.makeHandPose('pinch_index', { palmX: 0.25, palmY: 0.50 });
      const open = harness.makeHandPose('open', { palmX: 0.25, palmY: 0.50 });
      const thumbs = harness.makeHandPose('thumbs_up', { palmX: 0.25, palmY: 0.50 });

      controller.processFrame([harness.makeTrackedHand(1, pinch)], 1000);
      controller.processFrame([harness.makeTrackedHand(1, pinch)], 1016);
      expect(storeMod.appStore.getState().decks.A.activeControl).toBe('volume');
      for (let t = 1032; t <= 1120; t += 16) {
        controller.processFrame([harness.makeTrackedHand(1, open)], t);
      }
      expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(false);

      // Advance safely past guard window (>= 700 ms)
      controller.processFrame([harness.makeTrackedHand(1, open)], 1850);
      controller.processFrame([harness.makeTrackedHand(1, thumbs)], 1900);
      expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(true);
    });

    it('F4.6 blocks spiderman_inward/outward hotcue during post-grab guard and allows spiderman_outward jump_hotcue after guard expires', () => {
      const pinch = harness.makeHandPose('pinch_index', { palmX: 0.25, palmY: 0.50 });
      const inward = harness.makeHandPose('spiderman_inward', { palmX: 0.25, palmY: 0.50 });

      controller.processFrame([harness.makeTrackedHand(1, pinch)], 1000);
      controller.processFrame([harness.makeTrackedHand(1, pinch)], 1016);
      expect(storeMod.appStore.getState().decks.A.activeControl).toBe('volume');

      for (let t = 1032; t <= 1120; t += 16) {
        controller.processFrame([harness.makeTrackedHand(1, inward)], t);
      }
      expect(storeMod.appStore.getState().decks.A.hotCueSec).toBeNull();
      expect(storeMod.appStore.getState().decks.A.hotCueAction).toBeNull();

      const ctrl2 = harness.resetGestureTestState();
      storeMod.appStore.setHotCuePosition('A', 10);
      storeMod.appStore.setDeckPosition('A', 30);
      const outward = harness.makeHandPose('spiderman_outward', { palmX: 0.25, palmY: 0.50 });
      const open = harness.makeHandPose('open', { palmX: 0.25, palmY: 0.50 });

      ctrl2.processFrame([harness.makeTrackedHand(1, pinch)], 1000);
      ctrl2.processFrame([harness.makeTrackedHand(1, pinch)], 1016);
      expect(storeMod.appStore.getState().decks.A.activeControl).toBe('volume');

      for (let t = 1032; t <= 1120; t += 16) {
        ctrl2.processFrame([harness.makeTrackedHand(1, outward)], t);
      }
      expect(storeMod.appStore.getState().decks.A.currentPositionSec).toBe(30);
      expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(false);

      ctrl2.processFrame([harness.makeTrackedHand(1, open)], 1850);
      for (let t = 1900; t <= 2450; t += 16) {
        ctrl2.processFrame([harness.makeTrackedHand(1, outward)], t);
      }
      expect(storeMod.appStore.getState().decks.A.currentPositionSec).toBe(10);
      expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(true);
    });
  });

  // =========================================================================
  // F5: Exaggerated pose geometry & deadbands (6 tests)
  // =========================================================================
  describe('F5: Exaggerated pose geometry & deadbands', () => {
    it('F5.1 cleanly separates all 14 pose classes with zero cross-misclassification', () => {
      const expectedPairs: Array<[Parameters<typeof harness.makeHandPose>[0], string]> = [
        ['open', 'open'],
        ['fist', 'fist'],
        ['thumbs_up', 'thumbs_up'],
        ['spiderman_inward', 'spiderman_inward'],
        ['spiderman_outward', 'spiderman_outward'],
        ['pinch_index', 'pinch_index'],
        ['pinch_middle', 'pinch_middle'],
        ['pinch_ring', 'pinch_ring'],
        ['pinch_pinky', 'pinch_pinky'],
        ['point', 'point'],
        ['peace', 'peace'],
        ['rotate_left', 'rotate_left'],
        ['rotate_right', 'rotate_right'],
        ['relaxed', 'none']
      ];

      for (const [fixture, expected] of expectedPairs) {
        const lms = harness.makeHandPose(fixture);
        expect(poseMod.classifyInstantPose(lms, null, 640, 360)).toBe(expected);
      }
    });

    it('F5.2 separates spiderman_inward vs spiderman_outward on both right and left hands', () => {
      for (const handedness of ['right', 'left'] as const) {
        const inward = harness.makeHandPose('spiderman_inward', { handedness, palmX: 0.75 });
        const outward = harness.makeHandPose('spiderman_outward', { handedness, palmX: 0.75 });
        expect(poseMod.classifyInstantPose(inward, null, 640, 360)).toBe('spiderman_inward');
        expect(poseMod.classifyInstantPose(outward, null, 640, 360)).toBe('spiderman_outward');
      }
    });

    it('F5.3 classifies deliberate rotate_left (-70 deg) and rotate_right (+70 deg) accurately', () => {
      const left = harness.makeHandPose('rotate_left', { angleDeg: -70 });
      const right = harness.makeHandPose('rotate_right', { angleDeg: 70 });
      expect(poseMod.classifyInstantPose(left, null, 640, 360)).toBe('rotate_left');
      expect(poseMod.classifyInstantPose(right, null, 640, 360)).toBe('rotate_right');
    });

    it('F5.4 DebouncedPoseDetector confirms thumbs_up immediately on frame 1', () => {
      const detector = new poseMod.DebouncedPoseDetector();
      const thumbs = harness.makeHandPose('thumbs_up');
      expect(detector.update(thumbs, null, 640, 360)).toBe('thumbs_up');
    });

    it('F5.5 DebouncedPoseDetector confirms clear true pinches immediately on frame 1', () => {
      const pinches = ['pinch_index', 'pinch_middle', 'pinch_ring', 'pinch_pinky'] as const;
      for (const p of pinches) {
        const detector = new poseMod.DebouncedPoseDetector();
        const lms = harness.makeHandPose(p, { pinchDist: 0.04 });
        expect(detector.update(lms, null, 640, 360)).toBe(p);
      }
    });

    it('F5.6 classifies thumbs_up vs fist invariant to camera hand scale (70 px to 150 px)', () => {
      for (const scalePx of [70, 108, 150]) {
        const thumbs = harness.makeHandPose('thumbs_up', { scalePx });
        const fist = harness.makeHandPose('fist', { scalePx });
        expect(poseMod.classifyInstantPose(thumbs, null, 640, 360)).toBe('thumbs_up');
        expect(poseMod.classifyInstantPose(fist, null, 640, 360)).toBe('fist');
      }
    });
  });

  // =========================================================================
  // F6: Full active-shape calibration profile (6 tests)
  // =========================================================================
  describe('F6: Full active-shape calibration profile', () => {
    it('F6.1 CALIBRATION_STEPS covers all 9 active shapes', () => {
      const stepIds = harness.getStepIds(calMod.CALIBRATION_STEPS);
      const expected = [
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
      for (const id of expected) {
        expect(stepIds).toContain(id);
      }
    });

    it('F6.2 completing full calibration session locks isCalibrated=true and active shape ratios', () => {
      const session = new calMod.CalibrationSession();
      let now = 1000;
      const poses: Array<Parameters<typeof harness.makeHandPose>[0]> = [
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

      for (const pose of poses) {
        const step = session.getCurrentStep();
        if (!step) break;
        const res = completeCalibrationStep(session, pose, now);
        now = res.nextNow;
      }

      expect(session.isComplete()).toBe(true);
      const profile = calMod.getActiveCalibrationProfile() as CalibrationProfileCompat;
      expect(profile.isCalibrated).toBe(true);
      expect(profile.extendedRatio).toBeGreaterThan(profile.curledRatio);
      expect(profile.thumbsUpElevationRatio).toBeTypeOf('number');
      expect(profile.spidermanOutwardLat).toBeTypeOf('number');
    });

    it('F6.3 saveCalibrationProfile and loadCalibrationProfile round-trip via localStorage', () => {
      const custom = harness.makeCalibratedProfile({
        extendedRatio: 1.54,
        curledRatio: 1.24,
        thumbsUpElevationRatio: 0.42,
        thumbsUpExtensionRatio: 0.85,
        spidermanInwardDist: 0.55,
        spidermanOutwardDist: 0.72,
        spidermanInwardLat: 0.05,
        spidermanOutwardLat: 0.22,
        pinchEngageDist: 0.31,
        pinchReleaseDist: 0.48
      });
      calMod.saveCalibrationProfile(custom);
      const loaded = calMod.loadCalibrationProfile() as CalibrationProfileCompat;
      expect(loaded.isCalibrated).toBe(true);
      expect(loaded.extendedRatio).toBeCloseTo(1.54, 2);
      expect(loaded.thumbsUpElevationRatio).toBeCloseTo(0.42, 2);
      expect(loaded.pinchEngageDist).toBeCloseTo(0.31, 2);
    });

    it('F6.4 resetCalibrationProfile restores defaults and clears isCalibrated', () => {
      calMod.saveCalibrationProfile(harness.makeCalibratedProfile({ extendedRatio: 1.48 }));
      expect(calMod.getActiveCalibrationProfile().isCalibrated).toBe(true);

      calMod.resetCalibrationProfile();
      const active = calMod.getActiveCalibrationProfile();
      expect(active.isCalibrated).toBe(false);
      expect(active.extendedRatio).toBe(calMod.DEFAULT_CALIBRATION_PROFILE.extendedRatio);
    });

    it('F6.5 calibrated extendedRatio and curledRatio shift computeFingerMetrics decisions', () => {
      const lms = harness.makeHandPose('relaxed', { fingerRatio: 1.48 });
      // Default extendedRatio is 1.6 -> relaxed
      const m1 = poseMod.computeFingerMetrics(lms);
      expect(m1).not.toBeNull();
      expect(m1!.extended.index).toBe(false);

      calMod.saveCalibrationProfile(
        harness.makeCalibratedProfile({ extendedRatio: 1.44, curledRatio: 1.20 })
      );
      const m2 = poseMod.computeFingerMetrics(lms);
      expect(m2).not.toBeNull();
      expect(m2!.extended.index).toBe(true);
    });

    it('F6.6 calibrated pinchEngageDist adapts pinch classification threshold live', () => {
      const borderline = harness.makeHandPose('pinch_index', { pinchDist: 0.31 });
      // Default pinchEngageDist is 0.28 -> not engaged
      expect(poseMod.classifyInstantPose(borderline)).toBe('open');

      calMod.saveCalibrationProfile(
        harness.makeCalibratedProfile({
          pinchEngageDist: 0.34,
          pinchReleaseDist: 0.51,
          pinchEngageByFinger: { index: 0.34, middle: 0.34, ring: 0.34, pinky: 0.34 }
        })
      );
      expect(poseMod.classifyInstantPose(borderline)).toBe('pinch_index');
    });
  });

  // =========================================================================
  // F7: Calibration telemetry & coaching engine (5 tests)
  // =========================================================================
  describe('F7: Calibration telemetry & coaching engine', () => {
    it('F7.1 processFrame emits stepId and full CalibrationTelemetry fields', () => {
      const session = new calMod.CalibrationSession();
      const lms = harness.makeHandPose('open', { scalePx: 108 });
      const res = harness.processCalibrationFrame(session, lms, 1000);

      expect(res.stepId).toBe('open');
      expect(res.telemetry).toBeDefined();
      expect(res.telemetry).not.toBeNull();
      const t = res.telemetry!;
      expect(Number.isFinite(t.scale)).toBe(true);
      expect(Number.isFinite(t.fingerRatios.index)).toBe(true);
      expect(Number.isFinite(t.pinchDistances.index)).toBe(true);
      expect(Number.isFinite(t.thumbElevationRatio)).toBe(true);
      expect(Number.isFinite(t.thumbExtensionRatio)).toBe(true);
      expect(Number.isFinite(t.thumbLateral)).toBe(true);
      expect(Number.isFinite(t.thumbMidBaseDist)).toBe(true);
      expect(Number.isFinite(t.palmAngleDeg)).toBe(true);
    });

    it('F7.2 telemetry.scale accurately reflects hand pixel scale across sizes', () => {
      const session = new calMod.CalibrationSession();
      const small = harness.processCalibrationFrame(session, harness.makeHandPose('open', { scalePx: 60 }), 1000);
      const large = harness.processCalibrationFrame(session, harness.makeHandPose('open', { scalePx: 150 }), 1020);

      expect(small.telemetry!.scale).toBeCloseTo(60, 0);
      expect(large.telemetry!.scale).toBeCloseTo(150, 0);
    });

    it('F7.3 progress increases smoothly 0 -> 1 and enters inter-step cooldown', () => {
      const session = new calMod.CalibrationSession();
      const open = harness.makeHandPose('open');

      const r1 = harness.processCalibrationFrame(session, open, 1000);
      const r2 = harness.processCalibrationFrame(session, open, 1016);
      expect(r1.progress).toBeGreaterThan(0);
      expect(r2.progress).toBeGreaterThan(r1.progress);

      const { lastResult } = completeCalibrationStep(session, 'open', 1032);
      expect(lastResult.isStepComplete).toBe(true);
      expect(lastResult.progress).toBe(1);
    });

    it('F7.4 coaching feedback distinguishes mismatched pose from matching steady pose', () => {
      const session = new calMod.CalibrationSession();
      const fist = harness.makeHandPose('fist');
      const open = harness.makeHandPose('open');

      const mismatch = harness.processCalibrationFrame(session, fist, 1000);
      const matching = harness.processCalibrationFrame(session, open, 1016);

      expect(mismatch.feedback.length).toBeGreaterThan(0);
      expect(matching.feedback.length).toBeGreaterThan(0);
      expect(mismatch.feedback).not.toBe(matching.feedback);
    });

    it('F7.5 final step completion emits isAllDone=true and locked profile summary', () => {
      const session = new calMod.CalibrationSession();
      let now = 1000;
      const stepSequence = harness.getStepIds(calMod.CALIBRATION_STEPS);
      let finalRes: CalibrationFrameResultCompat | null = null;

      for (const stepId of stepSequence) {
        const pose = stepId as Parameters<typeof harness.makeHandPose>[0];
        const done = completeCalibrationStep(session, pose, now);
        now = done.nextNow;
        finalRes = done.lastResult;
      }

      expect(session.isComplete()).toBe(true);
      expect(finalRes).not.toBeNull();
      expect(finalRes!.isAllDone).toBe(true);
      expect(finalRes!.feedback.length).toBeGreaterThan(0);
    });
  });

  // =========================================================================
  // F8: Interactive in-situ Calibration Studio UI (6 tests)
  // =========================================================================
  describe('F8: Interactive in-situ Calibration Studio UI', () => {
    it('F8.1 CalibrationModal show/hide lifecycle toggles getIsOpen and DOM overlay', () => {
      const modal = new calModalMod.CalibrationModal();
      expect(modal.getIsOpen()).toBe(false);

      modal.show();
      expect(modal.getIsOpen()).toBe(true);
      expect(document.getElementById('calibration-modal-overlay')).not.toBeNull();

      modal.hide();
      expect(modal.getIsOpen()).toBe(false);
      expect(document.getElementById('calibration-modal-overlay')).toBeNull();
    });

    it('F8.2 CalibrationModal embeds live <video> and attaches active MediaStream', async () => {
      const dummyVideo = document.createElement('video') as unknown as HTMLVideoElement;
      const stream = await cameraMod.cameraService.startCamera(dummyVideo);

      const modal = new calModalMod.CalibrationModal() as CalibrationModalCompat;
      modal.show();
      try {
        expect(typeof modal.attachMediaStream).toBe('function');
        modal.attachMediaStream!(stream);

        const overlay = document.getElementById('calibration-modal-overlay')!;
        const video = overlay.querySelector('video') as unknown as FakeVideoElement | null;
        expect(video).not.toBeNull();
        expect(video!.srcObject).toBe(stream as unknown);
      } finally {
        modal.hide();
      }
    });

    it('F8.3 CalibrationModal embeds <canvas> and draws hand skeleton overlay on processFrame', () => {
      const modal = new calModalMod.CalibrationModal();
      modal.show();

      const overlay = document.getElementById('calibration-modal-overlay')!;
      const canvas = overlay.querySelector('canvas') as unknown as FakeCanvasElement | null;
      expect(canvas).not.toBeNull();

      const open = harness.makeHandPose('open');
      modal.processFrame(open, 1000, 640, 360);

      const ctx = canvas!.getContext('2d')!;
      const strokeOrArc = ctx.calls.filter((c) => c.op === 'stroke' || c.op === 'arc');
      expect(strokeOrArc.length).toBeGreaterThan(0);
      modal.hide();
    });

    it('F8.4 CalibrationModal updates numeric telemetry and coaching feedback text in DOM', () => {
      const modal = new calModalMod.CalibrationModal();
      modal.show();
      try {
        const open = harness.makeHandPose('open', { scalePx: 108 });
        modal.processFrame(open, 1000, 640, 360);

        const overlay = document.getElementById('calibration-modal-overlay')!;
        const text1 = overlay.textContent;
        // Should include real numeric telemetry (finger ratios/scale/thumb) and progress feedback
        expect(text1).toMatch(/(?:^|\D)108(?:\D|$)|2\.0[45]/);
        expect(text1).toMatch(/\d+\.\d+/);
        expect(text1).toMatch(/Hold steady|Open|%/i);

        const fist = harness.makeHandPose('fist', { scalePx: 140 });
        modal.processFrame(fist, 1016, 640, 360);
        const text2 = overlay.textContent;
        expect(text2).toMatch(/(?:^|\D)140(?:\D|$)|0\.8[789]/);
        expect(text2).not.toBe(text1);
      } finally {
        modal.hide();
      }
    });

    it('F8.5 close button remains functional after advancing from step 1 to step 2', () => {
      const modal = new calModalMod.CalibrationModal();
      modal.show();

      const open = harness.makeHandPose('open');
      let now = 1000;
      for (let i = 0; i < 30; i++) {
        modal.processFrame(open, now, 640, 360);
        now += 16;
      }
      // Advance past inter-step cooldown into step 2
      modal.processFrame(harness.makeHandPose('fist'), now + 450, 640, 360);

      const closeBtn = document.getElementById('btn-calibration-close');
      expect(closeBtn).not.toBeNull();
      closeBtn!.click();
      expect(modal.getIsOpen()).toBe(false);
    });

    it('F8.6 completing all steps in CalibrationModal fires onComplete callback with calibrated profile', () => {
      let received: CalibrationProfileCompat | null = null;
      const modal = new calModalMod.CalibrationModal((profile) => {
        received = profile;
      });
      modal.show();

      let now = 1000;
      for (const stepId of harness.getStepIds(calMod.CALIBRATION_STEPS)) {
        const pose = stepId as Parameters<typeof harness.makeHandPose>[0];
        const lms = harness.makeHandPose(pose);
        for (let i = 0; i < 30; i++) {
          modal.processFrame(lms, now, 640, 360);
          now += 16;
        }
        now += 450;
      }

      const finishBtn = document.getElementById('btn-calibration-finish');
      expect(finishBtn).not.toBeNull();
      finishBtn!.click();

      expect(received).not.toBeNull();
      expect(received!.isCalibrated).toBe(true);
      expect(modal.getIsOpen()).toBe(false);
    });
  });

  // =========================================================================
  // F9: Camera lifecycle & Setup hygiene (5 tests)
  // =========================================================================
  describe('F9: Camera lifecycle & Setup hygiene', () => {
    it('F9.1 SetupScreen acquires camera via cameraService and binds stream to #camera-video', async () => {
      const setup = new setupMod.SetupScreen();
      setup.mount(document.body as unknown as HTMLElement);
      try {
        const btn = document.getElementById('btn-allow-camera')!;
        btn.click();
        await harness.flushMicrotasks();

        expect(env.getUserMediaCalls).toBe(1);
        const stream = cameraMod.cameraService.getStream();
        expect(stream).not.toBeNull();
        const video = document.getElementById('camera-video') as unknown as FakeVideoElement;
        expect(video.srcObject).toBe(stream as unknown);
      } finally {
        setup.unmount();
      }
    });

    it('F9.2 Setup -> Stage transition reuses the single cameraService MediaStream without re-calling getUserMedia', async () => {
      const container = document.createElement('div') as unknown as HTMLElement;
      document.body.appendChild(container);
      const router = new routerMod.Router(container);
      router.register('setup', new setupMod.SetupScreen());
      router.register('stage', new stageMod.StageScreen());
      storeMod.appStore.setScreen('setup');
      router.init();
      try {
        document.getElementById('btn-allow-camera')!.click();
        await harness.flushMicrotasks();
        expect(env.getUserMediaCalls).toBe(1);

        storeMod.appStore.setDeckFile('A', { name: 'track-a.mp3', durationSec: 120, buffer: null });
        storeMod.appStore.setDeckFile('B', { name: 'track-b.mp3', durationSec: 120, buffer: null });
        calMod.saveCalibrationProfile(harness.makeCalibratedProfile());

        storeMod.appStore.setScreen('stage');
        await harness.flushMicrotasks();

        expect(env.getUserMediaCalls).toBe(1);
        const stream = cameraMod.cameraService.getStream()!;
        expect(stream.getTracks()[0].readyState).toBe('live');
      } finally {
        router.destroy();
      }
    });

    it('F9.3 SetupScreen draws live skeleton preview onto #camera-canvas during calibration tracking', async () => {
      const setup = new setupMod.SetupScreen();
      setup.mount(document.body as unknown as HTMLElement);
      try {
        document.getElementById('btn-allow-camera')!.click();
        await harness.flushMicrotasks();

        document.getElementById('btn-setup-calibrate')!.click();
        const worker = env.workers[env.workers.length - 1];
        expect(worker).toBeDefined();

        const open = harness.makeHandPose('open');
        worker.emitMessage({
          type: 'result',
          landmarks: [open],
          timestamp: 1000,
          captureTime: 995
        });

        const canvas = document.getElementById('camera-canvas') as unknown as FakeCanvasElement;
        const ctx = canvas.getContext('2d')!;
        expect(ctx.calls.some((c) => c.op === 'stroke' || c.op === 'arc')).toBe(true);
      } finally {
        setup.unmount();
      }
    });

    it('F9.4 SetupScreen safely displays special-character track names without HTML injection', () => {
      const setup = new setupMod.SetupScreen();
      setup.mount(document.body as unknown as HTMLElement);

      const safeName = '01_Acid_House & Bass <Live Edit>.mp3';
      storeMod.appStore.setDeckFile('A', { name: safeName, durationSec: 180, buffer: null });

      const box = document.getElementById('track-content-a')!;
      expect(box.textContent).toContain(safeName);
      setup.unmount();
    });

    it('F9.5 StageScreen unmount and window beforeunload both stop active MediaStream tracks', async () => {
      storeMod.appStore.setCameraPermission('granted');
      const stage = new stageMod.StageScreen();
      stage.mount(document.body as unknown as HTMLElement);
      try {
        await harness.flushMicrotasks();

        const stream = cameraMod.cameraService.getStream()!;
        expect(stream.getTracks()[0].readyState).toBe('live');

        stage.unmount();
        expect(stream.getTracks()[0].readyState).toBe('ended');
        expect(cameraMod.cameraService.getStream()).toBeNull();
      } finally {
        stage.unmount();
      }

      // Also verify beforeunload
      const dummyVideo = document.createElement('video') as unknown as HTMLVideoElement;
      const stream2 = await cameraMod.cameraService.startCamera(dummyVideo);
      expect(stream2.getTracks()[0].readyState).toBe('live');
      env.dispatchWindowEvent('beforeunload');
      expect(stream2.getTracks()[0].readyState).toBe('ended');
    });
  });

  // =========================================================================
  // F10: Live visual feedback & docs sync (5 tests)
  // =========================================================================
  describe('F10: Live visual feedback & docs sync', () => {
    it('F10.1 HandOverlayRenderer draws pinch connector line from thumb [4] to engaged fingertip', () => {
      const canvas = document.createElement('canvas') as unknown as FakeCanvasElement;
      const renderer = new handOverlayMod.HandOverlayRenderer(canvas as unknown as HTMLCanvasElement);

      const lms = harness.makeHandPose('pinch_index', { palmX: 0.25, palmY: 0.45 });
      const hand = harness.makeTrackedHand(1, lms);

      renderer.render([hand], 640, 360, 1440, 800, { 1: 8 });
      const ctx = canvas.getContext('2d')!;

      const thumbPt = landmarksMod.videoToScreen(lms[4].x, lms[4].y, 640, 360, 1440, 800);
      const tipPt = landmarksMod.videoToScreen(lms[8].x, lms[8].y, 640, 360, 1440, 800);

      // Look for a moveTo/lineTo pair connecting thumb [4] and index tip [8] in addition to the 20 bone segments
      const moveCalls = ctx.calls.filter((c) => c.op === 'moveTo');
      expect(moveCalls.length).toBeGreaterThan(landmarksMod.HAND_CONNECTIONS.length);

      let foundPinchConnector = false;
      for (let i = 0; i < ctx.calls.length - 1; i++) {
        const a = ctx.calls[i];
        const b = ctx.calls[i + 1];
        if (a.op === 'moveTo' && b.op === 'lineTo') {
          const ax = Number(a.args[0]);
          const ay = Number(a.args[1]);
          const bx = Number(b.args[0]);
          const by = Number(b.args[1]);
          const forwardMatch =
            Math.hypot(ax - thumbPt.x, ay - thumbPt.y) < 1 &&
            Math.hypot(bx - tipPt.x, by - tipPt.y) < 1;
          const reverseMatch =
            Math.hypot(ax - tipPt.x, ay - tipPt.y) < 1 &&
            Math.hypot(bx - thumbPt.x, by - thumbPt.y) < 1;
          if (forwardMatch || reverseMatch) {
            foundPinchConnector = true;
            break;
          }
        }
      }
      expect(foundPinchConnector).toBe(true);
    });

    it('F10.2 PoseChipRenderer displays activeParameterLabel and triggerState feedback', () => {
      const layer = document.createElement('div') as unknown as FakeElement;
      const renderer = new poseChipMod.PoseChipRenderer(layer as unknown as HTMLElement);

      const visual: HandGestureVisualStateCompat = {
        handId: 1,
        deckId: 'A',
        wristScreenX: 300,
        wristScreenY: 400,
        poseName: 'Bass',
        valueChipText: 'Bass +2.5 dB',
        triggerProgress: 0,
        engagedFingertip: 12,
        activeParameterLabel: 'BASS',
        triggerState: 'holding',
        isGrabActive: true
      };

      renderer.render([visual], 0, 1440, 800);
      expect(layer.textContent).toContain('BASS');
      expect(layer.textContent).toContain('Bass +2.5 dB');
      expect(layer.innerHTML.toLowerCase()).toMatch(/holding|grab|active/);
    });

    it('F10.3 PoseChipRenderer reuses persistent DOM chip nodes across consecutive frame updates', () => {
      const layer = document.createElement('div') as unknown as FakeElement;
      const renderer = new poseChipMod.PoseChipRenderer(layer as unknown as HTMLElement);

      const v1: HandGestureVisualStateCompat = {
        handId: 1,
        deckId: 'A',
        wristScreenX: 300,
        wristScreenY: 400,
        poseName: 'Volume',
        valueChipText: 'Vol 75',
        triggerProgress: 0,
        activeParameterLabel: 'VOL',
        isGrabActive: true
      };
      renderer.render([v1], 0, 1440, 800);
      const firstChipNode = layer.querySelector('.pose-chip-container');
      expect(firstChipNode).not.toBeNull();

      const v2: HandGestureVisualStateCompat = {
        ...v1,
        wristScreenX: 325,
        wristScreenY: 380,
        valueChipText: 'Vol 82'
      };
      renderer.render([v2], 0, 1440, 800);
      const secondChipNode = layer.querySelector('.pose-chip-container');
      expect(secondChipNode).toBe(firstChipNode);
      expect(layer.textContent).toContain('Vol 82');
    });

    it('F10.4 HelpGesturesOverlay documents Thumbs up for Play/Pause and omits Open hand Play/Pause', () => {
      const overlay = new helpMod.HelpGesturesOverlay();
      overlay.mount(document.body as unknown as HTMLElement);

      const playPauseRow = document.querySelector('[data-gesture="Play_Pause"]');
      expect(playPauseRow).not.toBeNull();
      const rowText = playPauseRow!.textContent.toLowerCase();
      expect(rowText).toContain('thumbs up');
      expect(rowText).not.toContain('open hand');
      overlay.unmount();
    });

    it('F10.5 GuideScreen step 3 documents instant Thumbs up Play/Pause without half-second hold', () => {
      storeMod.appStore.setGuideStep(2); // step 03 / 04
      const guide = new guideMod.GuideScreen();
      guide.mount(document.body as unknown as HTMLElement);

      const bodyEl = document.querySelector('.guide-body');
      expect(bodyEl).not.toBeNull();
      const bodyText = bodyEl!.textContent.toLowerCase();
      expect(bodyText).toContain('thumbs up');
      expect(bodyText).not.toMatch(/thumbs up[^.]*half a second/);
      guide.unmount();
    });
  });

  // =========================================================================
  // F11: Local-only zero-overhead execution (5 tests)
  // =========================================================================
  describe('F11: Local-only zero-overhead execution', () => {
    it('F11.1 public/_headers enforces strict local-only CSP directives', () => {
      const headers = fs.readFileSync(path.join(WORKSPACE_ROOT, 'public/_headers'), 'utf8');
      expect(headers).toContain("default-src 'self'");
      expect(headers).toContain("object-src 'none'");
      expect(headers).toContain("base-uri 'none'");
      expect(headers).toContain("frame-ancestors 'none'");
      expect(headers).toContain('X-Content-Type-Options: nosniff');
    });

    it('F11.2 runtime source files, index.html, and tracker.worker.js contain zero external URLs', () => {
      const filesToScan: string[] = [
        path.join(WORKSPACE_ROOT, 'index.html'),
        path.join(WORKSPACE_ROOT, 'public/tracker.worker.js')
      ];
      const walk = (dir: string): void => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) walk(full);
          else if (/\.(ts|js|css|html)$/.test(entry.name)) filesToScan.push(full);
        }
      };
      walk(path.join(WORKSPACE_ROOT, 'src'));

      for (const file of filesToScan) {
        const content = fs.readFileSync(file, 'utf8');
        expect(content, `External URL found in ${file}`).not.toMatch(/https?:\/\//i);
      }
    });

    it('F11.3 all local MediaPipe WASM, model, and @fontsource assets exist on disk', () => {
      const requiredAssets = [
        'public/tracker.worker.js',
        'public/mediapipe/vision_bundle.js',
        'public/mediapipe/wasm/vision_wasm_internal.wasm',
        'public/models/hand_landmarker.task',
        'node_modules/@fontsource/instrument-sans/package.json',
        'node_modules/@fontsource/ibm-plex-mono/package.json'
      ];
      for (const rel of requiredAssets) {
        expect(fs.existsSync(path.join(WORKSPACE_ROOT, rel)), `Missing ${rel}`).toBe(true);
      }
    });

    it('F11.4 GestureController + classifyInstantPose run with minimal per-frame overhead (< 0.5 ms/frame)', () => {
      const pinch = harness.makeHandPose('pinch_index', { palmX: 0.25, palmY: 0.45 });
      const hand = harness.makeTrackedHand(1, pinch);

      // Warmup
      for (let i = 0; i < 20; i++) {
        controller.processFrame([hand], 1000 + i * 16);
      }

      const start = performance.now();
      for (let i = 0; i < 200; i++) {
        controller.processFrame([hand], 2000 + i * 16);
      }
      const elapsed = performance.now() - start;
      const perFrameMs = elapsed / 200;
      expect(perFrameMs).toBeLessThan(0.5);
    });

    it('F11.5 CalibrationModal + PoseChipRenderer per-frame UI updates complete in < 0.5 ms/frame', () => {
      const modal = new calModalMod.CalibrationModal();
      modal.show();
      const open = harness.makeHandPose('open');
      const chipLayer = document.createElement('div') as unknown as FakeElement;
      const chipRenderer = new poseChipMod.PoseChipRenderer(chipLayer as unknown as HTMLElement);
      const visual: HandGestureVisualStateCompat = {
        handId: 1,
        deckId: 'A',
        wristScreenX: 300,
        wristScreenY: 400,
        poseName: 'Volume',
        valueChipText: 'Vol 75',
        triggerProgress: 0,
        activeParameterLabel: 'VOL',
        isGrabActive: true
      };

      const start = performance.now();
      for (let i = 0; i < 100; i++) {
        modal.processFrame(open, 1000 + i * 16, 640, 360);
        chipRenderer.render([visual], 0, 1440, 800);
      }
      const perFrameMs = (performance.now() - start) / 100;
      expect(perFrameMs).toBeLessThan(0.5);
      modal.hide();
    });
  });

  // =========================================================================
  // F12: Opaque-box E2E suite, repo & toolchain contracts (5 tests)
  // =========================================================================
  describe('F12: Opaque-box E2E suite, repo & toolchain contracts', () => {
    it('F12.1 backup-pre-overhaul git branch remains intact at commit 292d43c', () => {
      const sha = execSync('git rev-parse --short backup-pre-overhaul', {
        cwd: WORKSPACE_ROOT,
        encoding: 'utf8'
      }).trim();
      expect(sha).toBe('292d43c');
    });

    it('F12.2 tsconfig.json enforces strict typechecking flags across src and tests', () => {
      const tsconfig = JSON.parse(fs.readFileSync(path.join(WORKSPACE_ROOT, 'tsconfig.json'), 'utf8'));
      expect(tsconfig.compilerOptions.strict).toBe(true);
      expect(tsconfig.compilerOptions.noUnusedLocals).toBe(true);
      expect(tsconfig.compilerOptions.noUnusedParameters).toBe(true);
      expect(tsconfig.compilerOptions.noFallthroughCasesInSwitch).toBe(true);
      expect(tsconfig.include).toContain('tests');
    });

    it('F12.3 package.json and vite.config.ts configure local Vitest and Vite production build', () => {
      const pkg = JSON.parse(fs.readFileSync(path.join(WORKSPACE_ROOT, 'package.json'), 'utf8'));
      const viteCfg = fs.readFileSync(path.join(WORKSPACE_ROOT, 'vite.config.ts'), 'utf8');
      expect(pkg.scripts.build).toContain('vite build');
      expect(pkg.scripts.test).toContain('vitest');
      expect(viteCfg).toContain("environment: 'node'");
    });

    it('F12.4 Router transitions cleanly across landing -> guide -> setup -> stage', () => {
      const root = document.createElement('div') as unknown as HTMLElement;
      document.body.appendChild(root);
      const router = new routerMod.Router(root);
      router.register('landing', new landingMod.LandingScreen());
      router.register('guide', new guideMod.GuideScreen());
      router.register('setup', new setupMod.SetupScreen());
      router.register('stage', new stageMod.StageScreen());
      router.init();

      expect((root as unknown as FakeElement).querySelector('.screen-landing')).not.toBeNull();
      storeMod.appStore.setScreen('guide');
      expect((root as unknown as FakeElement).querySelector('.screen-guide')).not.toBeNull();
      storeMod.appStore.setScreen('setup');
      expect((root as unknown as FakeElement).querySelector('.screen-setup')).not.toBeNull();
      storeMod.appStore.setScreen('stage');
      expect((root as unknown as FakeElement).querySelector('.screen-stage')).not.toBeNull();

      router.destroy();
    });

    it('F12.5 headless Chrome CDP UI verification helper exists locally and contains zero external URLs', () => {
      const cdpScriptPath = path.join(WORKSPACE_ROOT, 'tests/e2e/cdp-ui-check.mjs');
      expect(fs.existsSync(cdpScriptPath)).toBe(true);
      const content = fs.readFileSync(cdpScriptPath, 'utf8');
      expect(content).toContain('--headless=new');
      expect(content).toContain('--use-fake-device-for-media-stream');
      expect(content).not.toMatch(/https?:\/\/(?!127\.0\.0\.1|localhost)/i);
    });
  });
});

// Unused-type safeguard check (strict noUnusedLocals)
export type _EnsureNormalizedLandmarkImportUsed = NormalizedLandmark;
