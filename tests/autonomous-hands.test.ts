import { describe, it, expect, beforeEach } from 'vitest';
import { appStore } from '../src/app/store.ts';
import { GestureController } from '../src/gesture/controller.ts';
import { TrackedHand } from '../src/vision/tracker-client.ts';
import { OneEuroPoint2D } from '../src/vision/one-euro.ts';
import { NormalizedLandmark, assignDeck } from '../src/vision/landmarks.ts';

import { CONTROL_CONFIG, VISION_CONFIG } from '../src/config.ts';

type MockPose =
  | 'pinch_index'
  | 'pinch_middle'
  | 'peace'
  | 'open'
  | 'thumbs_up'
  | 'spiderman_inward'
  | 'spiderman_outward'
  | 'point'
  | 'fist'
  | 'rotate_left'
  | 'rotate_right';

function createMockLandmarks(pose: MockPose): NormalizedLandmark[] {
  // 21 landmarks
  // Wrist at (0.5, 0.7), middle knuckle at (0.5, 0.5) => scale s = 0.2 * 360 = 72px
  const lms: NormalizedLandmark[] = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5, z: 0 }));

  lms[0] = { x: 0.5, y: 0.7, z: 0 };
  lms[9] = { x: 0.5, y: 0.5, z: 0 };

  if (pose === 'rotate_left') {
    lms[0] = { x: 0.5, y: 0.7, z: 0 };
    lms[9] = { x: 0.75, y: 0.65, z: 0 };
    lms[8] = { x: 0.85, y: 0.60, z: 0 };
    lms[12] = { x: 0.90, y: 0.65, z: 0 };
    lms[4] = { x: 0.65, y: 0.60, z: 0 };
  } else if (pose === 'rotate_right') {
    lms[0] = { x: 0.5, y: 0.7, z: 0 };
    lms[9] = { x: 0.25, y: 0.65, z: 0 };
    lms[8] = { x: 0.15, y: 0.60, z: 0 };
    lms[12] = { x: 0.10, y: 0.65, z: 0 };
    lms[4] = { x: 0.35, y: 0.60, z: 0 };
  } else if (pose === 'open') {
    lms[4] = { x: 0.35, y: 0.4, z: 0 };
    lms[8] = { x: 0.45, y: 0.2, z: 0 };
    lms[12] = { x: 0.50, y: 0.18, z: 0 };
    lms[16] = { x: 0.55, y: 0.2, z: 0 };
    lms[20] = { x: 0.60, y: 0.25, z: 0 };
  } else if (pose === 'thumbs_up') {
    // Four fingers curled tightly near palm (r < 1.3), thumb extended decisively upward
    lms[8] = { x: 0.48, y: 0.55, z: 0 };
    lms[12] = { x: 0.50, y: 0.55, z: 0 };
    lms[16] = { x: 0.52, y: 0.55, z: 0 };
    lms[20] = { x: 0.54, y: 0.55, z: 0 };
    lms[2] = { x: 0.45, y: 0.52, z: 0 };
    lms[4] = { x: 0.45, y: 0.30, z: 0 };
  } else if (pose === 'fist') {
    lms[8] = { x: 0.48, y: 0.55, z: 0 };
    lms[12] = { x: 0.50, y: 0.55, z: 0 };
    lms[16] = { x: 0.52, y: 0.55, z: 0 };
    lms[20] = { x: 0.54, y: 0.55, z: 0 };
    lms[2] = { x: 0.46, y: 0.52, z: 0 };
    lms[4] = { x: 0.50, y: 0.52, z: 0 };
  } else if (pose === 'pinch_index') {
    lms[4] = { x: 0.48, y: 0.35, z: 0 };
    lms[8] = { x: 0.48, y: 0.35, z: 0 };
    lms[12] = { x: 0.50, y: 0.2, z: 0 };
    lms[16] = { x: 0.55, y: 0.2, z: 0 };
    lms[20] = { x: 0.60, y: 0.25, z: 0 };
  } else if (pose === 'pinch_middle') {
    lms[4] = { x: 0.50, y: 0.35, z: 0 };
    lms[12] = { x: 0.50, y: 0.35, z: 0 };
    lms[8] = { x: 0.45, y: 0.2, z: 0 };
    lms[16] = { x: 0.55, y: 0.2, z: 0 };
    lms[20] = { x: 0.60, y: 0.25, z: 0 };
  } else if (pose === 'peace') {
    lms[8] = { x: 0.45, y: 0.2, z: 0 };
    lms[12] = { x: 0.50, y: 0.18, z: 0 };
    lms[16] = { x: 0.55, y: 0.55, z: 0 };
    lms[20] = { x: 0.60, y: 0.55, z: 0 };
    lms[4] = { x: 0.55, y: 0.55, z: 0 };
  } else if (pose === 'point') {
    lms[8] = { x: 0.48, y: 0.2, z: 0 };
    lms[4] = { x: 0.52, y: 0.55, z: 0 };
    lms[12] = { x: 0.50, y: 0.55, z: 0 };
    lms[16] = { x: 0.55, y: 0.55, z: 0 };
    lms[20] = { x: 0.60, y: 0.55, z: 0 };
  } else if (pose === 'spiderman_inward') {
    lms[8] = { x: 0.45, y: 0.2, z: 0 };
    lms[20] = { x: 0.60, y: 0.25, z: 0 };
    lms[12] = { x: 0.50, y: 0.55, z: 0 };
    lms[16] = { x: 0.55, y: 0.55, z: 0 };
    lms[4] = { x: 0.50, y: 0.50, z: 0 };
  } else if (pose === 'spiderman_outward') {
    lms[8] = { x: 0.45, y: 0.2, z: 0 };
    lms[20] = { x: 0.60, y: 0.25, z: 0 };
    lms[12] = { x: 0.50, y: 0.55, z: 0 };
    lms[16] = { x: 0.55, y: 0.55, z: 0 };
    lms[4] = { x: 0.30, y: 0.40, z: 0 };
  }

  return lms;
}

function createTrackedHand(
  id: number,
  deckId: 'A' | 'B',
  x: number,
  y: number,
  pose: MockPose,
  isInRestZone = false
): TrackedHand {
  return {
    id,
    deckId,
    rawLandmarks: createMockLandmarks(pose),
    rawPalmCenter: { x, y },
    smoothedPalmCenter: { x, y },
    lastSeenTime: 1000,
    isInRestZone,
    filter: new OneEuroPoint2D(1.2, 0.5)
  };
}

describe('Autonomous Two-Hand Simultaneous Mixing', () => {
  let controller: GestureController;

  beforeEach(() => {
    controller = new GestureController();
    appStore.setDeckControl('A', 'volume', 0.75);
    appStore.setDeckControl('B', 'volume', 0.75);
    appStore.setDeckControl('A', 'bass', 0.5);
    appStore.setDeckControl('B', 'bass', 0.5);
    appStore.setActiveControl('A', null);
    appStore.setActiveControl('B', null);
    appStore.setCrossfader(0.5);
    appStore.setActiveCrossfader(false);
    appStore.setTransportPlaying('A', false);
    appStore.setTransportPlaying('B', false);
  });

  it('allows both hands to simultaneously control Deck A and Deck B volume autonomously with 0 ms arming', () => {
    const handA = createTrackedHand(1, 'A', 0.30, 0.50, 'pinch_index');
    const handB = createTrackedHand(2, 'B', 0.70, 0.50, 'pinch_index');

    // Frame 1: Both hands engage Volume immediately at 0 ms
    const v1 = controller.processFrame([handA, handB], 1000);
    expect(appStore.getState().decks.A.activeControl).toBe('volume');
    expect(appStore.getState().decks.B.activeControl).toBe('volume');
    expect(v1.every((v) => v.isGrabActive && v.activeParameterLabel === 'VOL')).toBe(true);

    // Frame 2 (+16 ms, no artificial arming wait): both hands mutate values immediately
    handA.smoothedPalmCenter.y = 0.40;
    handB.smoothedPalmCenter.y = 0.60;
    controller.processFrame([handA, handB], 1016);

    const state = appStore.getState();
    expect(state.decks.A.volume).toBeGreaterThan(0.75);
    expect(state.decks.B.volume).toBeLessThan(0.75);
    expect(controller.getActiveDeckForHand(1)).toBe('A');
    expect(controller.getActiveDeckForHand(2)).toBe('B');
  });

  it('allows Hand 1 to control Crossfader while Hand 2 controls Deck B Volume simultaneously at 0 ms', () => {
    const handA = createTrackedHand(1, 'A', 0.30, 0.50, 'point');
    const handB = createTrackedHand(2, 'B', 0.70, 0.50, 'pinch_index');

    // Frame 1: point and pinch_index both engage immediately
    const v1 = controller.processFrame([handA, handB], 1000);
    expect(appStore.getState().activeCrossfader).toBe(true);
    expect(appStore.getState().decks.B.activeControl).toBe('volume');
    expect(v1.find((v) => v.handId === 1)?.activeParameterLabel).toBe('XFADE');
    expect(v1.find((v) => v.handId === 2)?.activeParameterLabel).toBe('VOL');

    // Frame 2 (+16 ms): move Hand A right and Hand B up
    handA.smoothedPalmCenter.x = 0.40;
    handB.smoothedPalmCenter.y = 0.40;
    controller.processFrame([handA, handB], 1016);

    const state = appStore.getState();
    expect(state.crossfader).toBeGreaterThan(0.50);
    expect(state.activeCrossfader).toBe(true);
    expect(state.decks.B.volume).toBeGreaterThan(0.75);
    expect(state.decks.B.activeControl).toBe('volume');
  });

  it('allows instantaneous thumbs_up play and hot cue triggers on both decks independently', () => {
    const handA = createTrackedHand(1, 'A', 0.30, 0.50, 'thumbs_up');
    const handB = createTrackedHand(2, 'B', 0.70, 0.50, 'spiderman_inward');

    const visuals = controller.processFrame([handA, handB], 1000);

    const state = appStore.getState();
    expect(state.decks.A.isPlaying).toBe(true);
    expect(state.decks.B.isPlaying).toBe(false);
    expect(state.decks.B.hotCueAction).toBe('set');

    const visA = visuals.find((v) => v.handId === 1);
    const visB = visuals.find((v) => v.handId === 2);
    expect(visA?.activeParameterLabel).toBe('PLAY/PAUSE');
    expect(visA?.triggerState).toBe('fired');
    expect(visB?.activeParameterLabel).toBe('HOT CUE');
    expect(visB?.triggerState).toBe('fired');
  });

  it('never fires play_pause, cue, or restart on open hand or reach-pinch-sweep-open transitions', () => {
    appStore.setDeckPosition('A', 42);
    appStore.setHotCuePosition('A', 12);
    appStore.setTransportPlaying('A', true);

    // Sustained open palm while playing -> stays playing
    for (let t = 1000; t <= 1400; t += 16) {
      controller.processFrame([createTrackedHand(1, 'A', 0.30, 0.50, 'open')], t);
    }
    expect(appStore.getState().decks.A.isPlaying).toBe(true);

    // open -> pinch_index -> sweep -> open
    controller.processFrame([createTrackedHand(1, 'A', 0.30, 0.50, 'pinch_index')], 1500);
    controller.processFrame([createTrackedHand(1, 'A', 0.30, 0.42, 'pinch_index')], 1516);
    controller.processFrame([createTrackedHand(1, 'A', 0.30, 0.42, 'open')], 1532);
    controller.processFrame([createTrackedHand(1, 'A', 0.30, 0.42, 'open')], 1548);
    expect(appStore.getState().decks.A.isPlaying).toBe(true);
    expect(appStore.getState().decks.A.volume).toBeGreaterThan(0.75);

    // Pause explicitly with thumbs_up (after guard expires), then verify open -> pinch_middle -> sweep -> open while paused
    controller.processFrame([createTrackedHand(1, 'A', 0.30, 0.50, 'open')], 2300);
    controller.processFrame([createTrackedHand(1, 'A', 0.30, 0.50, 'thumbs_up')], 2316);
    expect(appStore.getState().decks.A.isPlaying).toBe(false);

    controller.processFrame([createTrackedHand(1, 'A', 0.30, 0.50, 'open')], 2400);
    controller.processFrame([createTrackedHand(1, 'A', 0.30, 0.50, 'pinch_middle')], 2416);
    controller.processFrame([createTrackedHand(1, 'A', 0.30, 0.40, 'pinch_middle')], 2432);
    controller.processFrame([createTrackedHand(1, 'A', 0.30, 0.40, 'open')], 2448);
    expect(appStore.getState().decks.A.bass).toBeGreaterThan(0.5);
    expect(appStore.getState().decks.A.isPlaying).toBe(false);
    expect(appStore.getState().decks.A.currentPositionSec).toBe(42);
  });

  it('while paused, rotates hand towards the left to restart song from the beginning and play', () => {
    appStore.setDeckPosition('A', 45);
    appStore.setTransportPlaying('A', false);

    const handA = createTrackedHand(1, 'A', 0.30, 0.50, 'rotate_left');
    const visuals = controller.processFrame([handA], 1000);

    const state = appStore.getState();
    expect(state.decks.A.currentPositionSec).toBe(0);
    expect(state.decks.A.isPlaying).toBe(true);
    expect(visuals[0].activeParameterLabel).toBe('RESTART');
    expect(visuals[0].triggerState).toBe('fired');
  });

  it('while paused, rotates hand towards the right to jump to hot cue point while remaining paused', () => {
    appStore.setDeckPosition('A', 45);
    appStore.setHotCuePosition('A', 15);
    appStore.setTransportPlaying('A', false);

    const handA = createTrackedHand(1, 'A', 0.30, 0.50, 'rotate_right');
    const visuals = controller.processFrame([handA], 1000);

    const state = appStore.getState();
    expect(state.decks.A.currentPositionSec).toBe(15);
    expect(state.decks.A.isPlaying).toBe(false);
    expect(visuals[0].activeParameterLabel).toBe('CUE');
    expect(visuals[0].triggerState).toBe('fired');
  });

  it('while playing, rotations do not trigger restart or cue jump', () => {
    appStore.setDeckPosition('A', 45);
    appStore.setTransportPlaying('A', true);

    const handA = createTrackedHand(1, 'A', 0.30, 0.50, 'rotate_left');
    controller.processFrame([handA], 1000);

    const state = appStore.getState();
    expect(state.decks.A.currentPositionSec).toBe(45);
    expect(state.decks.A.isPlaying).toBe(true);
  });

  it('keeps playback position when paused and resumed with thumbs_up', () => {
    appStore.setDeckPosition('A', 30);
    appStore.setTransportPlaying('A', false);

    const handA = createTrackedHand(1, 'A', 0.30, 0.50, 'thumbs_up');
    const visuals = controller.processFrame([handA], 1000);

    const state = appStore.getState();
    expect(state.decks.A.isPlaying).toBe(true);
    expect(state.decks.A.currentPositionSec).toBe(30);
    expect(visuals[0].triggerState).toBe('fired');
  });

  it('pauses playback when playing and thumbs_up gesture is performed, latching across holds and resetting on rest zone', () => {
    appStore.setDeckPosition('A', 50);
    appStore.setTransportPlaying('A', true);

    const handA = createTrackedHand(1, 'A', 0.30, 0.50, 'thumbs_up');
    controller.processFrame([handA], 1000);
    expect(appStore.getState().decks.A.isPlaying).toBe(false);
    expect(appStore.getState().decks.A.currentPositionSec).toBe(50);

    // Continued thumbs_up stays latched
    const latched = controller.processFrame([handA], 1016);
    expect(appStore.getState().decks.A.isPlaying).toBe(false);
    expect(latched[0].triggerState).toBe('latched');

    // Entering rest zone unlatches immediately
    controller.processFrame([createTrackedHand(1, 'A', 0.30, 0.90, 'thumbs_up', true)], 1032);
    controller.processFrame([createTrackedHand(1, 'A', 0.30, 0.50, 'thumbs_up', false)], 1048);
    expect(appStore.getState().decks.A.isPlaying).toBe(true);
  });

  it('while playing, rotate_right does not trigger hot cue jump and keeps playing', () => {
    appStore.setDeckPosition('A', 50);
    appStore.setHotCuePosition('A', 15);
    appStore.setTransportPlaying('A', true);

    const handA = createTrackedHand(1, 'A', 0.30, 0.50, 'rotate_right');
    controller.processFrame([handA], 1000);

    const state = appStore.getState();
    expect(state.decks.A.currentPositionSec).toBe(50);
    expect(state.decks.A.isPlaying).toBe(true);
  });

  it('post-grab guard blocks play_pause, restart, cue_paused, and hotcue inside guard window, permits re-grab, and expires cleanly', () => {
    const guardMs = CONTROL_CONFIG.POST_GRAB_GUARD_MS;
    appStore.setDeckPosition('A', 30);
    appStore.setHotCuePosition('A', 10);

    // Grab pinch_index then release directly to thumbs_up
    controller.processFrame([createTrackedHand(1, 'A', 0.30, 0.50, 'pinch_index')], 1000);
    const vGuardedThumbs = controller.processFrame([createTrackedHand(1, 'A', 0.30, 0.50, 'thumbs_up')], 1032);
    expect(appStore.getState().decks.A.isPlaying).toBe(false);
    expect(vGuardedThumbs[0].triggerState).toBe('guarded');
    expect(vGuardedThumbs[0].activeParameterLabel).toBe('PLAY/PAUSE');

    // Also blocks rotate_left, rotate_right, and spiderman_outward inside guard window
    const vGuardedRestart = controller.processFrame([createTrackedHand(1, 'A', 0.30, 0.50, 'rotate_left')], 1100);
    expect(appStore.getState().decks.A.isPlaying).toBe(false);
    expect(appStore.getState().decks.A.currentPositionSec).toBe(30);
    expect(vGuardedRestart[0].triggerState).toBe('guarded');
    expect(vGuardedRestart[0].activeParameterLabel).toBe('RESTART');

    const vGuardedCue = controller.processFrame([createTrackedHand(1, 'A', 0.30, 0.50, 'rotate_right')], 1150);
    expect(appStore.getState().decks.A.currentPositionSec).toBe(30);
    expect(vGuardedCue[0].triggerState).toBe('guarded');
    expect(vGuardedCue[0].activeParameterLabel).toBe('CUE');

    const vGuardedHotCue = controller.processFrame([createTrackedHand(1, 'A', 0.30, 0.50, 'spiderman_outward')], 1200);
    expect(appStore.getState().decks.A.isPlaying).toBe(false);
    expect(vGuardedHotCue[0].triggerState).toBe('guarded');
    expect(vGuardedHotCue[0].activeParameterLabel).toBe('HOT CUE');

    // Immediate re-grab (pinch_middle) still works at 0 ms inside guard window
    controller.processFrame([createTrackedHand(1, 'A', 0.30, 0.50, 'pinch_middle')], 1250);
    expect(appStore.getState().decks.A.activeControl).toBe('bass');
    controller.processFrame([createTrackedHand(1, 'A', 0.30, 0.40, 'pinch_middle')], 1266);
    expect(appStore.getState().decks.A.bass).toBeGreaterThan(0.5);

    // Release at 1282, visit rest zone inside window (guard preserved), then verify blocked before expiry and allowed after expiry
    controller.processFrame([createTrackedHand(1, 'A', 0.30, 0.50, 'open')], 1282);
    controller.processFrame([createTrackedHand(1, 'A', 0.30, 0.90, 'open', true)], 1300);
    controller.processFrame([createTrackedHand(1, 'A', 0.30, 0.50, 'thumbs_up', false)], 1350);
    expect(appStore.getState().decks.A.isPlaying).toBe(false);

    // Advance past guard expiry (1282 + guardMs)
    const afterExpiry = 1282 + guardMs + 10;
    const vAllowed = controller.processFrame([createTrackedHand(1, 'A', 0.30, 0.50, 'thumbs_up')], afterExpiry);
    expect(appStore.getState().decks.A.isPlaying).toBe(true);
    expect(vAllowed[0].triggerState).toBe('fired');
  });

  it('post-grab guard is isolated per hand so guarding Hand 1 on Deck A never blocks Hand 2 on Deck B', () => {
    controller.processFrame([createTrackedHand(1, 'A', 0.25, 0.50, 'pinch_index')], 1000);
    controller.processFrame(
      [
        createTrackedHand(1, 'A', 0.25, 0.50, 'thumbs_up'),
        createTrackedHand(2, 'B', 0.75, 0.50, 'thumbs_up')
      ],
      1032
    );

    expect(appStore.getState().decks.A.isPlaying).toBe(false);
    expect(appStore.getState().decks.B.isPlaying).toBe(true);
  });

  it('preserves active grab across brief hand disappearance <= HAND_LOST_TIMEOUT_MS and releases after timeout', () => {
    const handA = createTrackedHand(1, 'A', 0.25, 0.50, 'pinch_index');
    controller.processFrame([handA], 1000);
    expect(appStore.getState().decks.A.activeControl).toBe('volume');

    // Hand disappears for 200 ms (<= 250 ms) -> grab preserved
    controller.processFrame([], 1200);
    expect(appStore.getState().decks.A.activeControl).toBe('volume');

    // Hand disappears past HAND_LOST_TIMEOUT_MS -> grab released and post-grab guard armed
    controller.processFrame([], 1200 + VISION_CONFIG.HAND_LOST_TIMEOUT_MS + 10);
    expect(appStore.getState().decks.A.activeControl).toBeNull();
  });

  it('two hands on the left side of the screen strictly control Deck A without misassigning Deck B', () => {
    const hand1 = createTrackedHand(1, 'A', 0.20, 0.50, 'pinch_index'); // Volume
    const hand2 = createTrackedHand(2, 'A', 0.35, 0.50, 'pinch_middle'); // Bass

    controller.processFrame([hand1, hand2], 1000);

    hand1.smoothedPalmCenter.y = 0.40;
    hand2.smoothedPalmCenter.y = 0.60;
    controller.processFrame([hand1, hand2], 1016);

    const state = appStore.getState();
    expect(state.decks.A.volume).toBeGreaterThan(0.75);
    expect(state.decks.A.bass).toBeLessThan(0.50);

    expect(state.decks.B.volume).toBe(0.75);
    expect(state.decks.B.bass).toBe(0.50);
    expect(state.decks.B.activeControl).toBeNull();
  });

  it('two hands on the left side arbitrate identical control grabs cleanly', () => {
    const hand1 = createTrackedHand(1, 'A', 0.20, 0.50, 'pinch_index');
    const hand2 = createTrackedHand(2, 'A', 0.35, 0.50, 'pinch_index');

    controller.processFrame([hand1, hand2], 1000);
    expect(controller.getActiveDeckForHand(1)).toBe('A');

    hand1.smoothedPalmCenter.y = 0.40;
    hand2.smoothedPalmCenter.y = 0.70;
    controller.processFrame([hand1, hand2], 1016);

    const state = appStore.getState();
    expect(state.decks.A.volume).toBeGreaterThan(0.75);
  });

  it('two hands on the right side of the screen strictly control Deck B without affecting Deck A', () => {
    appStore.setDeckPosition('B', 40);
    appStore.setTransportPlaying('B', false);
    appStore.setDeckPosition('A', 25);
    appStore.setTransportPlaying('A', false);

    const hand1 = createTrackedHand(1, 'B', 0.65, 0.50, 'rotate_left');
    controller.processFrame([hand1], 1000);

    const state = appStore.getState();
    expect(state.decks.B.currentPositionSec).toBe(0);
    expect(state.decks.B.isPlaying).toBe(true);
    expect(state.decks.A.currentPositionSec).toBe(25);
    expect(state.decks.A.isPlaying).toBe(false);
  });

  it('spatial boundary hysteresis prevents toggling when moving near the center deadband', () => {
    let currentDeck: 'A' | 'B' | null = null;

    currentDeck = assignDeck(0.30, currentDeck);
    expect(currentDeck).toBe('A');

    currentDeck = assignDeck(0.48, currentDeck);
    expect(currentDeck).toBe('A');

    currentDeck = assignDeck(0.52, currentDeck);
    expect(currentDeck).toBe('A');

    currentDeck = assignDeck(0.55, currentDeck);
    expect(currentDeck).toBe('B');

    currentDeck = assignDeck(0.51, currentDeck);
    expect(currentDeck).toBe('B');

    currentDeck = assignDeck(0.48, currentDeck);
    expect(currentDeck).toBe('B');

    currentDeck = assignDeck(0.44, currentDeck);
    expect(currentDeck).toBe('A');
  });

  it('benchmarks dual-hand GestureController.processFrame under 0.5 ms/frame', () => {
    const handA = createTrackedHand(1, 'A', 0.25, 0.50, 'pinch_index');
    const handB = createTrackedHand(2, 'B', 0.75, 0.50, 'peace');
    const lmsPinch = createMockLandmarks('pinch_index');
    const lmsOpen = createMockLandmarks('open');
    const lmsPeace = createMockLandmarks('peace');

    for (let i = 0; i < 30; i++) {
      controller.processFrame([handA, handB], 1000 + i * 16);
    }

    const frames = 1000;
    const start = performance.now();
    for (let i = 0; i < frames; i++) {
      handA.rawLandmarks = i % 20 === 0 ? lmsOpen : lmsPinch;
      handA.smoothedPalmCenter.y = 0.45 + (i % 5) * 0.01;
      handB.rawLandmarks = lmsPeace;
      handB.smoothedPalmCenter.y = 0.50 - (i % 5) * 0.01;
      controller.processFrame([handA, handB], 2000 + i * 16);
    }
    const perFrameMs = (performance.now() - start) / frames;
    expect(perFrameMs).toBeLessThan(0.5);
  });
});
