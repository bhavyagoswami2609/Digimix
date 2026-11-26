import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BrowserShimEnv,
  FakeCanvasElement,
  FakeElement,
  FakeMediaStream,
  FakeVideoElement,
  installBrowserShims,
  teardownBrowserShims
} from './helpers/browser-shim.ts';
import type {
  CalibrationModalCompat,
  CalibrationProfileCompat,
  HandGestureVisualStateCompat,
  NodeFsSubset,
  NodePathSubset
} from './helpers/gesture-harness.ts';
import type { GestureController } from '../../src/gesture/controller.ts';

let WORKSPACE_ROOT = '';
let fs: NodeFsSubset;
let path: NodePathSubset;

let env: BrowserShimEnv;
let harness: typeof import('./helpers/gesture-harness.ts');
let configMod: typeof import('../../src/config.ts');
let storeMod: typeof import('../../src/app/store.ts');
let poseMod: typeof import('../../src/vision/pose.ts');
let calMod: typeof import('../../src/vision/calibration.ts');
let grabMod: typeof import('../../src/gesture/grab.ts');
let cameraMod: typeof import('../../src/vision/camera.ts');
let landmarksMod: typeof import('../../src/vision/landmarks.ts');
let trackerMod: typeof import('../../src/vision/tracker-client.ts');
let calModalMod: typeof import('../../src/ui/calibration-modal.ts');
let handOverlayMod: typeof import('../../src/ui/hand-overlay.ts');
let poseChipMod: typeof import('../../src/ui/pose-chip.ts');
let setupMod: typeof import('../../src/app/screens/setup.ts');
let stageMod: typeof import('../../src/app/screens/stage.ts');
let guideMod: typeof import('../../src/app/screens/guide.ts');
let tuningMod: typeof import('../../src/app/tuning-panel.ts');
let helpMod: typeof import('../../src/app/help-overlay.ts');
let routerMod: typeof import('../../src/app/router.ts');
let controller: GestureController;

beforeAll(async () => {
  env = installBrowserShims();
  vi.resetModules();

  harness = await import('./helpers/gesture-harness.ts');
  configMod = await import('../../src/config.ts');
  WORKSPACE_ROOT = harness.getWorkspaceRoot();
  const nodeHelpers = await harness.loadNodeHelpers();
  fs = nodeHelpers.fs;
  path = nodeHelpers.path;
  storeMod = await import('../../src/app/store.ts');
  poseMod = await import('../../src/vision/pose.ts');
  calMod = await import('../../src/vision/calibration.ts');
  grabMod = await import('../../src/gesture/grab.ts');
  cameraMod = await import('../../src/vision/camera.ts');
  landmarksMod = await import('../../src/vision/landmarks.ts');
  trackerMod = await import('../../src/vision/tracker-client.ts');
  calModalMod = await import('../../src/ui/calibration-modal.ts');
  handOverlayMod = await import('../../src/ui/hand-overlay.ts');
  poseChipMod = await import('../../src/ui/pose-chip.ts');
  setupMod = await import('../../src/app/screens/setup.ts');
  stageMod = await import('../../src/app/screens/stage.ts');
  guideMod = await import('../../src/app/screens/guide.ts');
  tuningMod = await import('../../src/app/tuning-panel.ts');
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

describe('Tier 2 — Boundaries, Deadbands & Invalid/Adversarial Inputs (F1–F12)', () => {
  // =========================================================================
  // F1 Boundaries (5 tests)
  // =========================================================================
  describe('F1 Boundaries: thumbs_up latch, rest & near-misses', () => {
    it('F1.B1 holding thumbs_up continuously for 2000 ms stays latched without re-toggling', () => {
      const thumbs = harness.makeHandPose('thumbs_up', { palmX: 0.25, palmY: 0.45 });
      controller.processFrame([harness.makeTrackedHand(1, thumbs)], 1000);
      expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(true);

      for (let t = 1016; t <= 3000; t += 16) {
        controller.processFrame([harness.makeTrackedHand(1, thumbs)], t);
        expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(true);
      }
    });

    it('F1.B2 1-frame neutral flicker does not unlatch thumbs_up for accidental double-toggle', () => {
      const thumbs = harness.makeHandPose('thumbs_up', { palmX: 0.25, palmY: 0.45 });
      const relaxed = harness.makeHandPose('relaxed', { palmX: 0.25, palmY: 0.45 });

      controller.processFrame([harness.makeTrackedHand(1, thumbs)], 1000);
      expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(true);

      // Single 16 ms flicker
      controller.processFrame([harness.makeTrackedHand(1, relaxed)], 1016);
      controller.processFrame([harness.makeTrackedHand(1, thumbs)], 1032);
      expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(true);
    });

    it('F1.B3 entering rest zone unlatches thumbs_up immediately for next toggle', () => {
      const thumbs = harness.makeHandPose('thumbs_up', { palmX: 0.25, palmY: 0.45 });
      const restHand = harness.makeHandPose('thumbs_up', { palmX: 0.25, palmY: 0.90 });

      controller.processFrame([harness.makeTrackedHand(1, thumbs)], 1000);
      expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(true);

      controller.processFrame([harness.makeTrackedHand(1, restHand, { isInRestZone: true })], 1032);
      controller.processFrame([harness.makeTrackedHand(1, thumbs, { isInRestZone: false })], 1064);
      expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(false);
    });

    it('F1.B4 low_thumbs_up near-miss never triggers play_pause', () => {
      const low = harness.makeHandPose('low_thumbs_up', { palmX: 0.25, palmY: 0.45 });
      for (let t = 1000; t <= 1300; t += 16) {
        controller.processFrame([harness.makeTrackedHand(1, low)], t);
      }
      expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(false);
    });

    it('F1.B5 sideways_thumbs_up horizontal thumb never triggers play_pause', () => {
      const sideways = harness.makeHandPose('sideways_thumbs_up', { palmX: 0.25, palmY: 0.45 });
      for (let t = 1000; t <= 1300; t += 16) {
        controller.processFrame([harness.makeTrackedHand(1, sideways)], t);
      }
      expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(false);
    });
  });

  // =========================================================================
  // F2 Boundaries (5 tests)
  // =========================================================================
  describe('F2 Boundaries: open palm deadzones & jitter', () => {
    it('F2.B1 relaxed hand (r = 1.45) never triggers play_pause', () => {
      const relaxed = harness.makeHandPose('relaxed', { palmX: 0.25, palmY: 0.45, fingerRatio: 1.45 });
      for (let t = 1000; t <= 1500; t += 16) {
        controller.processFrame([harness.makeTrackedHand(1, relaxed)], t);
      }
      expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(false);
    });

    it('F2.B2 open palm inside center deadband [0.47, 0.53] never toggles either deck', () => {
      const deadbandOpen = harness.makeHandPose('open', { palmX: 0.50, palmY: 0.45 });
      for (let t = 1000; t <= 1300; t += 16) {
        controller.processFrame([harness.makeTrackedHand(1, deadbandOpen, { palmX: 0.50, deckId: 'A' })], t);
      }
      expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(false);
      expect(storeMod.appStore.getState().decks.B.isPlaying).toBe(false);
    });

    it('F2.B3 open palm tilted 35 degrees never triggers play_pause, restart, or cue', () => {
      storeMod.appStore.setDeckPosition('A', 25);
      storeMod.appStore.setHotCuePosition('A', 10);
      const tilted = harness.makeHandPose('open', { palmX: 0.25, palmY: 0.45, angleDeg: -35 });
      for (let t = 1000; t <= 1800; t += 16) {
        controller.processFrame([harness.makeTrackedHand(1, tilted)], t);
      }
      expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(false);
      expect(storeMod.appStore.getState().decks.A.currentPositionSec).toBe(25);
    });

    it('F2.B4 open hand entering rest zone leaves playing deck playing', () => {
      storeMod.appStore.setTransportPlaying('A', true);
      const restOpen = harness.makeHandPose('open', { palmX: 0.25, palmY: 0.90 });
      controller.processFrame([harness.makeTrackedHand(1, restOpen, { palmY: 0.90 })], 1000);
      expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(true);
    });

    it('F2.B5 rapid alternating open <-> relaxed jitter over 50 frames never fires play_pause', () => {
      const open = harness.makeHandPose('open', { palmX: 0.25, palmY: 0.45 });
      const relaxed = harness.makeHandPose('relaxed', { palmX: 0.25, palmY: 0.45 });
      for (let i = 0; i < 50; i++) {
        const lms = i % 2 === 0 ? open : relaxed;
        controller.processFrame([harness.makeTrackedHand(1, lms)], 1000 + i * 16);
      }
      expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(false);
    });
  });

  // =========================================================================
  // F3 Boundaries (5 tests)
  // =========================================================================
  describe('F3 Boundaries: pinch thresholds, detents & arbitration', () => {
    it('F3.B1 pinch engage boundary (inside threshold engages vs outside stays open)', () => {
      const thresh = configMod.POSE_CONFIG.PINCH_ENGAGE_DISTANCE;
      const engageLms = harness.makeHandPose('pinch_index', { pinchDist: thresh - 0.02 });
      const nonEngageLms = harness.makeHandPose('pinch_index', { pinchDist: thresh + 0.02 });
      expect(poseMod.classifyInstantPose(engageLms)).toBe('pinch_index');
      expect(poseMod.classifyInstantPose(nonEngageLms)).toBe('open');
    });

    it('F3.B2 pinch release hysteresis (d=0.40 stays engaged, d=0.47 releases)', () => {
      const heldLms = harness.makeHandPose('pinch_index', { pinchDist: 0.40 });
      const releasedLms = harness.makeHandPose('pinch_index', { pinchDist: 0.47 });
      expect(poseMod.classifyInstantPose(heldLms, 'pinch_index')).toBe('pinch_index');
      expect(poseMod.classifyInstantPose(releasedLms, 'pinch_index')).toBe('open');
    });

    it('F3.B3 GrabController clamps output to [0, 1] and applies ±0.02 default detent', () => {
      const grab = new grabMod.GrabController();
      grab.startGrab({ type: 'deck', deckId: 'A', control: 'bass' }, 0.5, 0.25, 0.5, 1000);

      // Extreme upward move -> clamped to 1
      const r1 = grab.updateGrab(0.25, 0.0, 1016, 1.0);
      expect(r1).not.toBeNull();
      expect(r1!.newU).toBe(1);
      // Extreme downward move -> clamped to 0
      const r2 = grab.updateGrab(0.25, 1.0, 1032, 1.0);
      expect(r2).not.toBeNull();
      expect(r2!.newU).toBe(0);
      // Tiny move within ±0.02 of 0.50 -> snapped to exact 0.50
      const r3 = grab.updateGrab(0.25, 0.496, 1048, 1.0);
      expect(r3).not.toBeNull();
      expect(r3!.newU).toBe(0.5);
    });

    it('F3.B4 Tempo BPM-match detent snaps within 0.1 BPM and releases past 0.02 exit distance', () => {
      const grab = new grabMod.GrabController();
      grab.startGrab({ type: 'deck', deckId: 'A', control: 'tempo' }, 0.5, 0.25, 0.5, 1000);

      // With baseBpm=120 and otherBpm=120, u=0.501 -> ~120.04 BPM (< 0.1 diff) -> snapped
      const snapped = grab.updateGrab(0.25, 0.499, 1016, 1.0, 120, 120);
      expect(snapped).not.toBeNull();
      expect(snapped!.chipLabel).toBe('Matched');
      expect(snapped!.newU).toBeCloseTo(0.5, 4);

      // Move beyond TEMPO_SNAP_EXIT_DISTANCE (0.02)
      const exited = grab.updateGrab(0.25, 0.40, 1032, 1.0, 120, 120);
      expect(exited).not.toBeNull();
      expect(exited!.chipLabel).toBeNull();
      expect(exited!.newU).toBeGreaterThan(0.52);
    });

    it('F3.B5 two hands attempting to grab the same crossfader arbitrate cleanly', () => {
      const p1 = harness.makeHandPose('point', { palmX: 0.25, palmY: 0.50 });
      const p2 = harness.makeHandPose('point', { palmX: 0.75, palmY: 0.50 });

      for (const t of [1000, 1016, 1032]) {
        controller.processFrame(
          [
            harness.makeTrackedHand(1, p1, { deckId: 'A' }),
            harness.makeTrackedHand(2, p2, { deckId: 'B' })
          ],
          t
        );
      }
      expect(storeMod.appStore.getState().activeCrossfader).toBe(true);

      // Move hand 2 only — should be ignored while hand 1 holds crossfader
      const p2Moved = harness.makeHandPose('point', { palmX: 0.90, palmY: 0.50 });
      controller.processFrame(
        [
          harness.makeTrackedHand(1, p1, { deckId: 'A' }),
          harness.makeTrackedHand(2, p2Moved, { deckId: 'B' })
        ],
        1048
      );
      expect(storeMod.appStore.getState().crossfader).toBe(0.5);

      // Move hand 1 (holder) — should update crossfader immediately (+16 ms)
      const p1Moved = harness.makeHandPose('point', { palmX: 0.35, palmY: 0.50 });
      controller.processFrame(
        [
          harness.makeTrackedHand(1, p1Moved, { deckId: 'A' }),
          harness.makeTrackedHand(2, p2Moved, { deckId: 'B' })
        ],
        1064
      );
      expect(storeMod.appStore.getState().crossfader).toBeGreaterThan(0.5);
    });
  });

  // =========================================================================
  // F4 Boundaries (5 tests)
  // =========================================================================
  describe('F4 Boundaries: post-grab guard window timing & isolation', () => {
    it('F4.B1 guard blocks thumbs_up right after release (48 ms) and permits after window expiry (750 ms)', () => {
      const pinch = harness.makeHandPose('pinch_index', { palmX: 0.25, palmY: 0.50 });
      const open = harness.makeHandPose('open', { palmX: 0.25, palmY: 0.50 });
      const thumbs = harness.makeHandPose('thumbs_up', { palmX: 0.25, palmY: 0.50 });

      controller.processFrame([harness.makeTrackedHand(1, pinch)], 1000);
      controller.processFrame([harness.makeTrackedHand(1, pinch)], 1016);
      expect(storeMod.appStore.getState().decks.A.activeControl).toBe('volume');
      controller.processFrame([harness.makeTrackedHand(1, open)], 1032);
      controller.processFrame([harness.makeTrackedHand(1, thumbs)], 1080);
      expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(false);

      // After guard window expires
      controller.processFrame([harness.makeTrackedHand(1, open)], 1800);
      controller.processFrame([harness.makeTrackedHand(1, thumbs)], 1850);
      expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(true);
    });

    it('F4.B2 guard blocks restart and cue_paused immediately after releasing pinch_ring / pinch_pinky', () => {
      storeMod.appStore.setDeckPosition('A', 22);
      storeMod.appStore.setHotCuePosition('A', 5);

      const pinchRing = harness.makeHandPose('pinch_ring', { palmX: 0.25, palmY: 0.50 });
      const rotLeft = harness.makeHandPose('rotate_left', { palmX: 0.25, palmY: 0.50 });

      controller.processFrame([harness.makeTrackedHand(1, pinchRing)], 1000);
      controller.processFrame([harness.makeTrackedHand(1, pinchRing)], 1016);
      expect(storeMod.appStore.getState().decks.A.activeControl).toBe('mid');
      for (let t = 1032; t <= 1100; t += 16) {
        controller.processFrame([harness.makeTrackedHand(1, rotLeft)], t);
      }
      expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(false);
      expect(storeMod.appStore.getState().decks.A.currentPositionSec).toBe(22);

      // Part B: pinch_pinky -> rotate_right (cue_paused)
      const ctrl2 = harness.resetGestureTestState();
      storeMod.appStore.setDeckPosition('A', 35);
      storeMod.appStore.setHotCuePosition('A', 12);

      const pinchPinky = harness.makeHandPose('pinch_pinky', { palmX: 0.25, palmY: 0.50 });
      const rotRight = harness.makeHandPose('rotate_right', { palmX: 0.25, palmY: 0.50 });

      ctrl2.processFrame([harness.makeTrackedHand(1, pinchPinky)], 1000);
      ctrl2.processFrame([harness.makeTrackedHand(1, pinchPinky)], 1016);
      expect(storeMod.appStore.getState().decks.A.activeControl).toBe('treble');
      for (let t = 1032; t <= 1100; t += 16) {
        ctrl2.processFrame([harness.makeTrackedHand(1, rotRight)], t);
      }
      expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(false);
      expect(storeMod.appStore.getState().decks.A.currentPositionSec).toBe(35);
    });

    it('F4.B3 guard blocks transport without blocking immediate re-grab of continuous controls', () => {
      const pinchIdx = harness.makeHandPose('pinch_index', { palmX: 0.25, palmY: 0.55 });
      const open = harness.makeHandPose('open', { palmX: 0.25, palmY: 0.55 });
      const pinchMid = harness.makeHandPose('pinch_middle', { palmX: 0.25, palmY: 0.55 });
      const pinchMidUp = harness.makeHandPose('pinch_middle', { palmX: 0.25, palmY: 0.45 });

      controller.processFrame([harness.makeTrackedHand(1, pinchIdx)], 1000);
      controller.processFrame([harness.makeTrackedHand(1, open)], 1016);
      // Immediate new grab during guard window must still work at 0 ms!
      controller.processFrame([harness.makeTrackedHand(1, pinchMid)], 1048);
      controller.processFrame([harness.makeTrackedHand(1, pinchMidUp)], 1064);

      expect(storeMod.appStore.getState().decks.A.activeControl).toBe('bass');
      expect(storeMod.appStore.getState().decks.A.bass).toBeGreaterThan(0.5);
    });

    it('F4.B4 visiting rest zone after grab release preserves guard inside window and permits thumbs_up after expiry', () => {
      const pinch = harness.makeHandPose('pinch_index', { palmX: 0.25, palmY: 0.50 });
      const open = harness.makeHandPose('open', { palmX: 0.25, palmY: 0.50 });
      const rest = harness.makeHandPose('relaxed', { palmX: 0.25, palmY: 0.90 });
      const thumbs = harness.makeHandPose('thumbs_up', { palmX: 0.25, palmY: 0.50 });

      controller.processFrame([harness.makeTrackedHand(1, pinch)], 1000);
      expect(storeMod.appStore.getState().decks.A.activeControl).toBe('volume');
      controller.processFrame([harness.makeTrackedHand(1, open)], 1016);
      expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(false);
      controller.processFrame([harness.makeTrackedHand(1, rest, { palmY: 0.90, isInRestZone: true })], 1032);
      expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(false);
      controller.processFrame([harness.makeTrackedHand(1, thumbs, { isInRestZone: false })], 1100);
      expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(false);

      controller.processFrame([harness.makeTrackedHand(1, rest, { palmY: 0.90, isInRestZone: true })], 1400);
      controller.processFrame([harness.makeTrackedHand(1, thumbs, { isInRestZone: false })], 1800);
      expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(true);
    });

    it('F4.B5 post-grab guard on Deck A (hand 1) does not block Deck B (hand 2) thumbs_up', () => {
      const pinchA = harness.makeHandPose('pinch_index', { palmX: 0.25, palmY: 0.50 });
      const openA = harness.makeHandPose('open', { palmX: 0.25, palmY: 0.50 });
      const thumbsB = harness.makeHandPose('thumbs_up', { palmX: 0.75, palmY: 0.50 });

      controller.processFrame([harness.makeTrackedHand(1, pinchA)], 1000);
      controller.processFrame(
        [
          harness.makeTrackedHand(1, openA),
          harness.makeTrackedHand(2, thumbsB, { deckId: 'B' })
        ],
        1032
      );

      expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(false);
      expect(storeMod.appStore.getState().decks.B.isPlaying).toBe(true);
    });
  });

  // =========================================================================
  // F5 Boundaries (6 tests)
  // =========================================================================
  describe('F5 Boundaries: pose deadbands & malformed inputs', () => {
    it('F5.B1 clumped and semi-curled false pinches are rejected and never return pinch_index', () => {
      const clumped = harness.makeHandPose('clumped_pinch_index');
      const semiCurled = harness.makeHandPose('semi_curled_pinch_index');
      expect(poseMod.classifyInstantPose(clumped)).toBe('fist');
      expect(poseMod.classifyInstantPose(semiCurled)).not.toBe('pinch_index');
    });

    it('F5.B2 pinch margin violation (< 0.15 between nearest two fingertips) returns none', () => {
      const ambiguous = harness.makeHandPose('ambiguous_pinch');
      expect(poseMod.classifyInstantPose(ambiguous)).toBe('none');
    });

    it('F5.B3 Spider-Man thumb in lateral deadband (0.08..0.18) returns none', () => {
      const ambig = harness.makeHandPose('ambiguous_spiderman');
      expect(poseMod.classifyInstantPose(ambig)).toBe('none');
    });

    it('F5.B4 wrist rotation below deliberate threshold (40 deg, 52 deg) or curled pinch at 70 deg never fires rotate', () => {
      const slight40 = harness.makeHandPose('open', { angleDeg: -40 });
      const borderline52 = harness.makeHandPose('open', { angleDeg: -52 });
      const curledPinch70 = harness.makeHandPose('clumped_pinch_index', { angleDeg: -70 });

      expect(poseMod.classifyInstantPose(slight40)).toBe('open');
      expect(poseMod.classifyInstantPose(borderline52)).not.toBe('rotate_left');
      expect(poseMod.classifyInstantPose(curledPinch70)).not.toBe('rotate_left');
    });

    it('F5.B5 relaxed hand (fingerRatio 1.45) falls strictly in deadband and returns none', () => {
      const relaxed = harness.makeHandPose('relaxed', { fingerRatio: 1.45 });
      expect(poseMod.classifyInstantPose(relaxed)).toBe('none');
    });

    it('F5.B6 malformed inputs ([], < 21 landmarks, NaN/Infinity, collapsed scale) return none safely', () => {
      expect(poseMod.classifyInstantPose([])).toBe('none');
      expect(poseMod.classifyInstantPose(harness.makeHandPose('short_array'))).toBe('none');
      expect(poseMod.classifyInstantPose(harness.makeHandPose('nan_coords'))).toBe('none');
      expect(poseMod.computeFingerMetrics([])).toBeNull();
    });
  });

  // =========================================================================
  // F6 Boundaries (6 tests)
  // =========================================================================
  describe('F6 Boundaries: calibration backward compat, corruption & deadbands', () => {
    it('F6.B1 legacy v1 stored profile JSON merges cleanly with new defaults on loadCalibrationProfile', () => {
      localStorage.setItem(
        'deckhand_hand_calibration_v1',
        JSON.stringify({
          isCalibrated: true,
          extendedRatio: 1.52,
          curledRatio: 1.22,
          spidermanInwardDist: 0.56,
          spidermanOutwardDist: 0.74,
          pinchEngageDist: 0.29,
          pinchReleaseDist: 0.46
        })
      );
      const loaded = calMod.loadCalibrationProfile() as CalibrationProfileCompat;
      expect(loaded.isCalibrated).toBe(true);
      expect(loaded.extendedRatio).toBe(1.52);
      expect(loaded.thumbsUpElevationRatio).toBeTypeOf('number');
      expect(loaded.spidermanInwardLat).toBeTypeOf('number');
    });

    it('F6.B2 corrupted JSON in localStorage falls back cleanly to DEFAULT_CALIBRATION_PROFILE', () => {
      localStorage.setItem('deckhand_hand_calibration_v1', '{not valid json');
      const loaded = calMod.loadCalibrationProfile();
      expect(loaded.isCalibrated).toBe(false);
      expect(loaded.extendedRatio).toBe(calMod.DEFAULT_CALIBRATION_PROFILE.extendedRatio);
    });

    it('F6.B3 CalibrationSession enforces safe deadbands even when user samples are close together', () => {
      const session = new calMod.CalibrationSession();
      let now = 1000;
      const stepIds = harness.getStepIds(calMod.CALIBRATION_STEPS);

      for (const stepId of stepIds) {
        let lms = harness.makeHandPose(stepId as Parameters<typeof harness.makeHandPose>[0]);
        if (stepId === 'open') lms = harness.makeHandPose('open', { fingerRatio: 1.45 });
        if (stepId === 'fist') lms = harness.makeHandPose('fist', { fingerRatio: 1.35 });

        for (let i = 0; i < 30; i++) {
          harness.processCalibrationFrame(session, lms, now);
          now += 16;
        }
        now += 450;
      }

      expect(session.isComplete()).toBe(true);
      const prof = calMod.getActiveCalibrationProfile();
      expect(prof.isCalibrated).toBe(true);
      expect(prof.extendedRatio - prof.curledRatio).toBeGreaterThanOrEqual(0.14);
      expect(prof.spidermanOutwardDist - prof.spidermanInwardDist).toBeGreaterThanOrEqual(0.09);
    });

    it('F6.B4 mismatched pose presented during a calibration step does not advance progress', () => {
      const session = new calMod.CalibrationSession();
      const fist = harness.makeHandPose('fist');
      const r1 = harness.processCalibrationFrame(session, fist, 1000);
      const r2 = harness.processCalibrationFrame(session, fist, 1016);
      expect(r1.progress).toBe(0);
      expect(r2.progress).toBe(0);
      expect(session.getStepIndex()).toBe(0);
    });

    it('F6.B5 calling CalibrationSession.reset() mid-sweep discards partial samples and returns to step 0', () => {
      const session = new calMod.CalibrationSession();
      const open = harness.makeHandPose('open');
      for (let i = 0; i < 30; i++) {
        harness.processCalibrationFrame(session, open, 1000 + i * 16);
      }
      expect(session.getStepIndex()).toBeGreaterThan(0);

      session.reset();
      expect(session.getStepIndex()).toBe(0);
      expect(session.isComplete()).toBe(false);
    });

    it('F6.B6 left-hand calibration sweep produces valid invariant profile ratios', () => {
      const session = new calMod.CalibrationSession();
      let now = 1000;
      for (const stepId of harness.getStepIds(calMod.CALIBRATION_STEPS)) {
        const lms = harness.makeHandPose(stepId as Parameters<typeof harness.makeHandPose>[0], {
          handedness: 'left',
          palmX: 0.75
        });
        for (let i = 0; i < 30; i++) {
          harness.processCalibrationFrame(session, lms, now);
          now += 16;
        }
        now += 450;
      }

      expect(session.isComplete()).toBe(true);
      expect(calMod.getActiveCalibrationProfile().isCalibrated).toBe(true);
    });
  });

  // =========================================================================
  // F7 Boundaries (5 tests)
  // =========================================================================
  describe('F7 Boundaries: telemetry null/distance/coaching edge cases', () => {
    it('F7.B1 empty landmarks returns telemetry: null and Show hand coaching prompt', () => {
      const session = new calMod.CalibrationSession();
      const res = harness.processCalibrationFrame(session, [], 1000);
      expect(res.telemetry).toBeNull();
      expect(res.progress).toBe(0);
      expect(res.feedback.toLowerCase()).toContain('show hand');
    });

    it('F7.B2 tiny far-away hand (s <= 10 px) prompts Move hand closer', () => {
      const session = new calMod.CalibrationSession();
      const small = harness.makeHandPose('open', { scalePx: 8 });
      const res = harness.processCalibrationFrame(session, small, 1000);
      expect(res.progress).toBe(0);
      expect(res.feedback.toLowerCase()).toContain('closer');
    });

    it('F7.B3 ambiguous spiderman thumb during spiderman_inward emits actionable coaching', () => {
      const session = new calMod.CalibrationSession();
      let now = 1000;
      // Advance to spiderman_inward step
      while (session.getCurrentStep()?.id !== 'spiderman_inward' && !session.isComplete()) {
        const stepId = session.getCurrentStep()!.id as Parameters<typeof harness.makeHandPose>[0];
        const lms = harness.makeHandPose(stepId);
        for (let i = 0; i < 30; i++) {
          harness.processCalibrationFrame(session, lms, now);
          now += 16;
        }
        now += 450;
      }

      const ambig = harness.makeHandPose('ambiguous_spiderman');
      const res = harness.processCalibrationFrame(session, ambig, now);
      expect(res.progress).toBe(0);
      expect(res.feedback.length).toBeGreaterThan(5);
    });

    it('F7.B4 low thumb during thumbs_up step does not advance and coaches user', () => {
      const session = new calMod.CalibrationSession();
      let now = 1000;
      while ((session.getCurrentStep()?.id as string) !== 'thumbs_up' && !session.isComplete()) {
        const stepId = session.getCurrentStep()!.id as Parameters<typeof harness.makeHandPose>[0];
        const lms = harness.makeHandPose(stepId);
        for (let i = 0; i < 30; i++) {
          harness.processCalibrationFrame(session, lms, now);
          now += 16;
        }
        now += 450;
      }

      const lowThumb = harness.makeHandPose('low_thumbs_up');
      const res = harness.processCalibrationFrame(session, lowThumb, now);
      expect(res.progress).toBe(0);
      expect(res.feedback.length).toBeGreaterThan(5);
    });

    it('F7.B5 calling processFrame after calibration completion is idempotent', () => {
      const session = new calMod.CalibrationSession();
      let now = 1000;
      for (const stepId of harness.getStepIds(calMod.CALIBRATION_STEPS)) {
        const lms = harness.makeHandPose(stepId as Parameters<typeof harness.makeHandPose>[0]);
        for (let i = 0; i < 30; i++) {
          harness.processCalibrationFrame(session, lms, now);
          now += 16;
        }
        now += 450;
      }

      const extra = harness.processCalibrationFrame(session, harness.makeHandPose('open'), now + 100);
      expect(extra.progress).toBe(1);
      expect(extra.isAllDone).toBe(true);
    });
  });

  // =========================================================================
  // F8 Boundaries (5 tests)
  // =========================================================================
  describe('F8 Boundaries: CalibrationModal safety & Stage gating', () => {
    it('F8.B1 CalibrationModal.processFrame ignores < 21 landmarks and closed modal state safely', () => {
      const modal = new calModalMod.CalibrationModal();
      expect(() => modal.processFrame(harness.makeHandPose('open'), 1000)).not.toThrow();
      modal.show();
      expect(() => modal.processFrame([], 1016)).not.toThrow();
      expect(() => modal.processFrame(harness.makeHandPose('short_array'), 1032)).not.toThrow();
      modal.hide();
    });

    it('F8.B2 CalibrationModal.attachMediaStream attaches stream and attachMediaStream(null) clears video srcObject', () => {
      const modal = new calModalMod.CalibrationModal() as CalibrationModalCompat;
      modal.show();
      try {
        expect(typeof modal.attachMediaStream).toBe('function');
        const video = document.getElementById('calibration-modal-overlay')?.querySelector('video') as unknown as FakeVideoElement | null;
        expect(video).not.toBeNull();
        const stream = new FakeMediaStream() as unknown as MediaStream;
        modal.attachMediaStream!(stream);
        expect(video!.srcObject).toBe(stream as unknown);
        expect(() => modal.attachMediaStream!(null)).not.toThrow();
        expect(video!.srcObject).toBeNull();
      } finally {
        modal.hide();
      }
    });

    it('F8.B3 StageScreen suppresses deck playback/control mutations while CalibrationModal is open', async () => {
      storeMod.appStore.setCameraPermission('granted');
      const stage = new stageMod.StageScreen();
      stage.mount(document.body as unknown as HTMLElement);
      try {
        await harness.flushMicrotasks();

        // Open TuningPanel and click Run Calibration Sweep
        document.getElementById('btn-header-tuning')!.click();
        document.getElementById('btn-start-calibration')!.click();
        expect(document.getElementById('calibration-modal-overlay')).not.toBeNull();

        const worker = env.workers[env.workers.length - 1];
        expect(worker).toBeDefined();

        // Send thumbs_up and pinch_index frames while modal is open
        worker.emitMessage({
          type: 'result',
          landmarks: [harness.makeHandPose('thumbs_up', { palmX: 0.25, palmY: 0.45 })],
          timestamp: 1000,
          captureTime: 995
        });
        worker.emitMessage({
          type: 'result',
          landmarks: [harness.makeHandPose('pinch_index', { palmX: 0.25, palmY: 0.30 })],
          timestamp: 1020,
          captureTime: 1015
        });

        expect(storeMod.appStore.getState().decks.A.isPlaying).toBe(false);
        expect(storeMod.appStore.getState().decks.A.volume).toBe(0.75);
      } finally {
        stage.unmount();
      }
    });

    it('F8.B4 TuningPanel.unmount() closes any open CalibrationModal cleanly', () => {
      const panel = new tuningMod.TuningPanel();
      panel.mount(document.body as unknown as HTMLElement);
      document.getElementById('btn-start-calibration')!.click();
      expect(document.getElementById('calibration-modal-overlay')).not.toBeNull();

      panel.unmount();
      expect(document.getElementById('calibration-modal-overlay')).toBeNull();
    });

    it('F8.B5 clicking #btn-calibration-reset in modal done view restores default uncalibrated profile', () => {
      const modal = new calModalMod.CalibrationModal();
      modal.show();
      let now = 1000;
      for (const stepId of harness.getStepIds(calMod.CALIBRATION_STEPS)) {
        const lms = harness.makeHandPose(stepId as Parameters<typeof harness.makeHandPose>[0]);
        for (let i = 0; i < 30; i++) {
          modal.processFrame(lms, now, 640, 360);
          now += 16;
        }
        now += 450;
      }

      expect(calMod.getActiveCalibrationProfile().isCalibrated).toBe(true);
      document.getElementById('btn-calibration-reset')!.click();
      expect(calMod.getActiveCalibrationProfile().isCalibrated).toBe(false);
      modal.hide();
    });
  });

  // =========================================================================
  // F9 Boundaries (5 tests)
  // =========================================================================
  describe('F9 Boundaries: XSS escaping, camera errors & invalid audio files', () => {
    it('F9.B1 SetupScreen neutralizes XSS track filenames (<img onerror=...> and <script>) via escaping/textContent', () => {
      const setup = new setupMod.SetupScreen();
      setup.mount(document.body as unknown as HTMLElement);

      const xssImg = '<img src=x onerror=alert(1)>';
      const xssScript = '<script>window.__xss=1</script>';
      storeMod.appStore.setDeckFile('A', { name: xssImg, durationSec: 120, buffer: null });
      storeMod.appStore.setDeckFile('B', { name: xssScript, durationSec: 120, buffer: null });

      const contentA = document.getElementById('track-content-a')!;
      const contentB = document.getElementById('track-content-b')!;
      expect(contentA.querySelector('img')).toBeNull();
      expect(contentB.querySelector('script')).toBeNull();
      expect(contentA.textContent).toContain(xssImg);
      expect(contentB.textContent).toContain(xssScript);
      setup.unmount();
    });

    it('F9.B2 SetupScreen handles camera NotAllowedError cleanly with mouse-only fallback', async () => {
      env.getUserMediaMode = 'deny';
      const setup = new setupMod.SetupScreen();
      setup.mount(document.body as unknown as HTMLElement);
      try {
        document.getElementById('btn-allow-camera')!.click();
        await harness.flushMicrotasks();

        expect(storeMod.appStore.getState().camera.permission).toBe('denied');
        expect(document.getElementById('btn-camera-mouse-instead')).not.toBeNull();
      } finally {
        setup.unmount();
      }
    });

    it('F9.B3 SetupScreen handles camera NotFoundError cleanly', async () => {
      env.getUserMediaMode = 'not-found';
      const setup = new setupMod.SetupScreen();
      setup.mount(document.body as unknown as HTMLElement);
      try {
        document.getElementById('btn-allow-camera')!.click();
        await harness.flushMicrotasks();

        expect(storeMod.appStore.getState().camera.permission).toBe('not-found');
      } finally {
        setup.unmount();
      }
    });

    it('F9.B4 navigating SetupScreen -> LandingScreen stops active camera stream tracks', async () => {
      const root = document.createElement('div') as unknown as HTMLElement;
      document.body.appendChild(root);
      const router = new routerMod.Router(root);
      const landingMod = await import('../../src/app/screens/landing.ts');
      router.register('landing', new landingMod.LandingScreen());
      router.register('setup', new setupMod.SetupScreen());
      storeMod.appStore.setScreen('setup');
      router.init();
      try {
        document.getElementById('btn-allow-camera')!.click();
        await harness.flushMicrotasks();

        const stream = cameraMod.cameraService.getStream()!;
        expect(stream.getTracks()[0].readyState).toBe('live');

        storeMod.appStore.setScreen('landing');
        expect(stream.getTracks()[0].readyState).toBe('ended');
      } finally {
        router.destroy();
      }
    });

    it('F9.B5 SetupScreen rejects oversized (> 200 MB) and non-audio files cleanly', async () => {
      const setup = new setupMod.SetupScreen();
      setup.mount(document.body as unknown as HTMLElement);
      try {
        const inputA = document.getElementById('file-input-a') as unknown as FakeElement;
        inputA.files = [harness.createFakeAudioFile('huge.mp3', 201 * 1024 * 1024, 'audio/mpeg')];
        inputA.dispatchEvent({ type: 'change' });
        await harness.flushMicrotasks();
        expect(storeMod.appStore.getState().decks.A.file).toBeNull();

        const inputB = document.getElementById('file-input-b') as unknown as FakeElement;
        inputB.files = [harness.createFakeAudioFile('malware.exe', 1024, 'application/octet-stream')];
        inputB.dispatchEvent({ type: 'change' });
        await harness.flushMicrotasks();
        expect(storeMod.appStore.getState().decks.B.file).toBeNull();
      } finally {
        setup.unmount();
      }
    });
  });

  // =========================================================================
  // F10 Boundaries (5 tests)
  // =========================================================================
  describe('F10 Boundaries: visual renderer edge states', () => {
    it('F10.B1 HandOverlayRenderer handles 0 hands, videoWidth=0, and undefined engagedFingertips', () => {
      const canvas = document.createElement('canvas') as unknown as FakeCanvasElement;
      const renderer = new handOverlayMod.HandOverlayRenderer(canvas as unknown as HTMLCanvasElement);
      const hand = harness.makeTrackedHand(1, harness.makeHandPose('open'));

      expect(() => renderer.render([], 640, 360, 1440, 800)).not.toThrow();
      expect(() => renderer.render([hand], 0, 360, 1440, 800)).not.toThrow();
      expect(() => renderer.render([hand], 640, 360, 1440, 800, undefined)).not.toThrow();
    });

    it('F10.B2 PoseChipRenderer renders holding -> fired -> guarded -> idle and clears cleanly', () => {
      const layer = document.createElement('div') as unknown as FakeElement;
      const renderer = new poseChipMod.PoseChipRenderer(layer as unknown as HTMLElement);

      for (const state of ['holding', 'fired', 'guarded', 'idle'] as const) {
        const visual: HandGestureVisualStateCompat = {
          handId: 1,
          deckId: 'A',
          wristScreenX: 250,
          wristScreenY: 350,
          poseName: 'Play',
          valueChipText: null,
          triggerProgress: state === 'holding' ? 0.5 : 1,
          activeParameterLabel: 'PLAY/PAUSE',
          triggerState: state,
          isGrabActive: false
        };
        renderer.render([visual], 0, 1440, 800);
        expect(layer.querySelector('.pose-chip-container')).not.toBeNull();
        expect(layer.textContent.toUpperCase()).toContain('PLAY/PAUSE');
        if (state !== 'idle') {
          expect(layer.innerHTML.toLowerCase()).toContain(state === 'guarded' ? 'guard' : state);
        }
      }

      renderer.clear();
      expect(layer.children.length).toBe(0);
    });

    it('F10.B3 HelpGesturesOverlay.updateLiveHighlighting ignores unknown pose strings without throwing', () => {
      const overlay = new helpMod.HelpGesturesOverlay();
      overlay.mount(document.body as unknown as HTMLElement);

      const unknown: HandGestureVisualStateCompat = {
        handId: 1,
        deckId: 'A',
        wristScreenX: 100,
        wristScreenY: 100,
        poseName: 'NonExistentPose',
        valueChipText: null,
        triggerProgress: 0
      };
      expect(() => overlay.updateLiveHighlighting([unknown])).not.toThrow();
      overlay.unmount();
    });

    it('F10.B4 PoseChipRenderer removes stale chip DOM nodes when a hand disappears', () => {
      const layer = document.createElement('div') as unknown as FakeElement;
      const renderer = new poseChipMod.PoseChipRenderer(layer as unknown as HTMLElement);

      const v1: HandGestureVisualStateCompat = {
        handId: 1,
        deckId: 'A',
        wristScreenX: 200,
        wristScreenY: 300,
        poseName: 'Volume',
        valueChipText: 'Vol 75',
        triggerProgress: 0,
        activeParameterLabel: 'VOL',
        isGrabActive: true
      };
      renderer.render([v1], 0, 1440, 800);
      expect(layer.querySelectorAll('.pose-chip-container').length).toBe(1);

      renderer.render([], 0, 1440, 800);
      expect(layer.querySelectorAll('.pose-chip-container').length).toBe(0);
    });

    it('F10.B5 HandOverlayRenderer colors Deck A (#E8793A) vs Deck B (#4FA3D1) fingertips distinctly', () => {
      const canvas = document.createElement('canvas') as unknown as FakeCanvasElement;
      const renderer = new handOverlayMod.HandOverlayRenderer(canvas as unknown as HTMLCanvasElement);

      const handA = harness.makeTrackedHand(1, harness.makeHandPose('pinch_index', { palmX: 0.25 }), { deckId: 'A' });
      const handB = harness.makeTrackedHand(2, harness.makeHandPose('pinch_index', { palmX: 0.75 }), { deckId: 'B' });

      renderer.render([handA, handB], 640, 360, 1440, 800, { 1: 8, 2: 8 });
      const ctx = canvas.getContext('2d')!;
      const usedColors = new Set(ctx.calls.map((c) => String(c.fillStyle)));
      expect(usedColors.has('#E8793A')).toBe(true);
      expect(usedColors.has('#4FA3D1')).toBe(true);
    });
  });

  // =========================================================================
  // F11 Boundaries (6 tests)
  // =========================================================================
  describe('F11 Boundaries: resilience, reduced motion & static security checks', () => {
    it('F11.B1 storage errors (QuotaExceededError) never crash calibration or store tuning persistence', () => {
      env.storageShouldThrow = true;
      expect(() => calMod.saveCalibrationProfile(harness.makeCalibratedProfile())).not.toThrow();
      expect(() => calMod.loadCalibrationProfile()).not.toThrow();
      expect(() => storeMod.appStore.updateTuning({ sensitivity: 1.4 })).not.toThrow();
    });

    it('F11.B2 Worker constructor throwing marks trackingStatus=failed without crashing TrackerClient', () => {
      env.workerShouldThrow = true;
      expect(() => new trackerMod.TrackerClient()).not.toThrow();
      expect(storeMod.appStore.getState().camera.trackingStatus).toBe('failed');
    });

    it('F11.B3 prefers-reduced-motion disables GuideScreen RAF animation loop', () => {
      env.reducedMotion = true;
      const guide = new guideMod.GuideScreen();
      guide.mount(document.body as unknown as HTMLElement);
      expect(env.rafCallbacks.size).toBe(0);
      guide.unmount();
    });

    it('F11.B4 source files, index.html, and worker contain zero eval() or new Function()', () => {
      const files: string[] = [
        path.join(WORKSPACE_ROOT, 'index.html'),
        path.join(WORKSPACE_ROOT, 'public/tracker.worker.js')
      ];
      const walk = (dir: string): void => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) walk(full);
          else if (/\.(ts|js|html)$/.test(entry.name)) files.push(full);
        }
      };
      walk(path.join(WORKSPACE_ROOT, 'src'));

      for (const file of files) {
        const content = fs.readFileSync(file, 'utf8');
        expect(content, `Unsafe eval/Function in ${file}`).not.toMatch(/\beval\s*\(|new\s+Function\s*\(/);
      }
    });

    it('F11.B5 public/_headers CSP prohibits wildcard * or remote http/https origins', () => {
      const headers = fs.readFileSync(path.join(WORKSPACE_ROOT, 'public/_headers'), 'utf8');
      const cspLine = headers.split('\n').find((l: string) => l.includes('Content-Security-Policy')) ?? '';
      expect(cspLine).toContain("default-src 'self'");
      expect(cspLine).not.toMatch(/\s\*\s|https?:\/\//);
    });

    it('F11.B6 HandOverlayRenderer skips malformed < 21-landmark hands without throwing', () => {
      const canvas = document.createElement('canvas') as unknown as FakeCanvasElement;
      const renderer = new handOverlayMod.HandOverlayRenderer(canvas as unknown as HTMLCanvasElement);
      const badHand = harness.makeTrackedHand(1, harness.makeHandPose('short_array'));
      expect(() => renderer.render([badHand], 640, 360, 1440, 800, { 1: 8 })).not.toThrow();
    });
  });

  // =========================================================================
  // F12 Boundaries (6 tests)
  // =========================================================================
  describe('F12 Boundaries: listener/interval hygiene & UI edge interactions', () => {
    it('F12.B1 repeated StageScreen mount/unmount cycles leak zero window listeners or intervals', async () => {
      for (let i = 0; i < 3; i++) {
        const stage = new stageMod.StageScreen();
        stage.mount(document.body as unknown as HTMLElement);
        try {
          await harness.flushMicrotasks();
        } finally {
          stage.unmount();
        }
      }
      const totalListeners = Array.from(env.windowListeners.values()).reduce((sum, s) => sum + s.size, 0);
      expect(totalListeners).toBe(0);
      expect(env.activeIntervals.size).toBe(0);
    });

    it('F12.B2 TuningPanel slider inputs update appStore and reset button restores defaults', () => {
      const panel = new tuningMod.TuningPanel();
      panel.mount(document.body as unknown as HTMLElement);

      const slider = document.getElementById('slider-sensitivity') as unknown as FakeElement;
      slider.value = '1.75';
      slider.dispatchEvent({ type: 'input' });
      expect(storeMod.appStore.getState().tuning.sensitivity).toBe(1.75);

      document.getElementById('btn-reset-tuning')!.click();
      expect(storeMod.appStore.getState().tuning.sensitivity).toBe(1.0);
      panel.unmount();
    });

    it('F12.B3 HelpGesturesOverlay closes on close button or backdrop click', () => {
      storeMod.appStore.setGesturesOverlay(true);
      const overlay = new helpMod.HelpGesturesOverlay();
      overlay.mount(document.body as unknown as HTMLElement);

      document.getElementById('btn-overlay-close')!.click();
      expect(storeMod.appStore.getState().overlays.showGestures).toBe(false);

      storeMod.appStore.setGesturesOverlay(true);
      const backdrop = document.querySelector('.overlay-backdrop')!;
      (backdrop as unknown as FakeElement).dispatchEvent({ type: 'click', target: backdrop });
      expect(storeMod.appStore.getState().overlays.showGestures).toBe(false);
      overlay.unmount();
    });

    it('F12.B4 StageScreen keyboard handler ignores key-repeat events cleanly', async () => {
      const stage = new stageMod.StageScreen();
      stage.mount(document.body as unknown as HTMLElement);
      try {
        await harness.flushMicrotasks();

        env.dispatchWindowEvent('keydown', { key: 'm', repeat: true });
        expect(storeMod.appStore.getState().isMuted).toBe(false);

        env.dispatchWindowEvent('keydown', { key: 'm', repeat: false });
        expect(storeMod.appStore.getState().isMuted).toBe(true);
      } finally {
        stage.unmount();
      }
    });

    it('F12.B5 assignDeck horizontal deadband [0.47, 0.53] preserves currently assigned deck', () => {
      expect(landmarksMod.assignDeck(0.49, 'A')).toBe('A');
      expect(landmarksMod.assignDeck(0.51, 'B')).toBe('B');
      expect(landmarksMod.assignDeck(0.45, 'B')).toBe('A');
      expect(landmarksMod.assignDeck(0.55, 'A')).toBe('B');
    });

    it('F12.B6 teardownBrowserShims cleanly restores globalThis descriptors and removes shimmed DOM globals', () => {
      expect(typeof globalThis.document).toBe('object');
      teardownBrowserShims();
      expect(typeof (globalThis as Record<string, unknown>).document).toBe('undefined');
      const restoredNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
      expect(restoredNav?.configurable).toBe(true);
      expect(typeof restoredNav?.get).toBe('function');

      // Re-install shims cleanly for afterAll teardown
      env = installBrowserShims();
    });
  });
});
