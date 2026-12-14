import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  CALIBRATION_STEPS,
  CalibrationSession,
  DEFAULT_CALIBRATION_PROFILE,
  computeCalibrationTelemetry,
  computeHandCoordinateFrame,
  getActiveCalibrationProfile,
  loadCalibrationProfile,
  resetCalibrationProfile,
  sanitizeCalibrationProfile,
  saveCalibrationProfile,
  toHandLocal
} from '../src/vision/calibration.ts';
import { classifyInstantPose } from '../src/vision/pose.ts';
import { NormalizedLandmark } from '../src/vision/landmarks.ts';

function createBaseHand(): NormalizedLandmark[] {
  const lms: NormalizedLandmark[] = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5 }));
  lms[0] = { x: 0.5, y: 0.8 };
  lms[9] = { x: 0.5, y: 0.5 }; // s = 0.3 * 360 = 108px
  lms[5] = { x: 0.45, y: 0.52 };
  lms[13] = { x: 0.55, y: 0.52 };
  lms[17] = { x: 0.60, y: 0.55 };
  lms[2] = { x: 0.40, y: 0.65 };
  return lms;
}

function makeOpenHand(): NormalizedLandmark[] {
  const lms = createBaseHand();
  lms[8] = { x: 0.45, y: 0.20 };
  lms[12] = { x: 0.50, y: 0.18 };
  lms[16] = { x: 0.55, y: 0.20 };
  lms[20] = { x: 0.60, y: 0.22 };
  lms[4] = { x: 0.35, y: 0.40 };
  return lms;
}

function makeFistHand(): NormalizedLandmark[] {
  const lms = createBaseHand();
  lms[8] = { x: 0.45, y: 0.56 };
  lms[12] = { x: 0.50, y: 0.55 };
  lms[16] = { x: 0.55, y: 0.56 };
  lms[20] = { x: 0.60, y: 0.58 };
  lms[2] = { x: 0.40, y: 0.62 };
  lms[4] = { x: 0.42, y: 0.60 }; // thumb tucked down
  return lms;
}

function makeThumbsUpHand(elevY = 0.30): NormalizedLandmark[] {
  const lms = makeFistHand();
  lms[2] = { x: 0.40, y: 0.65 };
  lms[4] = { x: 0.40, y: elevY };
  return lms;
}

function makeSpidermanInwardHand(): NormalizedLandmark[] {
  const lms = createBaseHand();
  lms[8] = { x: 0.45, y: 0.20 };
  lms[12] = { x: 0.50, y: 0.55 };
  lms[16] = { x: 0.55, y: 0.56 };
  lms[20] = { x: 0.60, y: 0.24 };
  lms[4] = { x: 0.50, y: 0.52 };
  return lms;
}

function makeSpidermanOutwardHand(): NormalizedLandmark[] {
  const lms = makeSpidermanInwardHand();
  lms[4] = { x: 0.25, y: 0.50 };
  return lms;
}

function makeShakaHand(): NormalizedLandmark[] {
  const lms = makeFistHand();
  lms[18] = { x: 0.60, y: 0.42 };
  lms[19] = { x: 0.60, y: 0.30 };
  lms[20] = { x: 0.60, y: 0.20 };
  lms[2] = { x: 0.34, y: 0.62 };
  lms[3] = { x: 0.28, y: 0.56 };
  lms[4] = { x: 0.22, y: 0.50 };
  return lms;
}

function makePinchHand(target: 'index' | 'middle' | 'ring' | 'pinky', gapY = 0.01): NormalizedLandmark[] {
  const lms = makeOpenHand();
  lms[8] = { x: 0.45, y: 0.15 };
  lms[12] = { x: 0.50, y: 0.15 };
  lms[16] = { x: 0.55, y: 0.18 };
  lms[20] = { x: 0.60, y: 0.22 };

  if (target === 'index') {
    lms[4] = { x: 0.45, y: 0.30 };
    lms[8] = { x: 0.45, y: 0.30 + gapY };
  } else if (target === 'middle') {
    lms[4] = { x: 0.50, y: 0.30 };
    lms[12] = { x: 0.50, y: 0.30 + gapY };
  } else if (target === 'ring') {
    lms[4] = { x: 0.55, y: 0.30 };
    lms[16] = { x: 0.55, y: 0.30 + gapY };
  } else {
    lms[4] = { x: 0.60, y: 0.30 };
    lms[20] = { x: 0.60, y: 0.30 + gapY };
  }
  return lms;
}

function createMemoryLocalStorage(initial: Record<string, string> = {}) {
  const store = new Map<string, string>(Object.entries(initial));
  return {
    getItem: vi.fn((key: string) => (store.has(key) ? store.get(key)! : null)),
    setItem: vi.fn((key: string, val: string) => {
      store.set(key, String(val));
    }),
    removeItem: vi.fn((key: string) => {
      store.delete(key);
    }),
    clear: vi.fn(() => store.clear()),
    key: vi.fn((idx: number) => Array.from(store.keys())[idx] ?? null),
    get length() {
      return store.size;
    }
  };
}

describe('Hand Calibration System & Coordinate Frame', () => {
  beforeEach(() => {
    resetCalibrationProfile();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('computes scale-normalized hand coordinate frame', () => {
    const pts = Array.from({ length: 21 }, () => ({ x: 320, y: 180 }));
    pts[0] = { x: 320, y: 300 };
    pts[9] = { x: 320, y: 180 };

    const frame = computeHandCoordinateFrame(pts);
    expect(frame).not.toBeNull();
    if (!frame) return;

    expect(frame.s).toBeCloseTo(120, 1);
    expect(frame.origin.x).toBe(320);
    expect(frame.origin.y).toBe(300);
    expect(frame.uY.x).toBeCloseTo(0, 2);
    expect(frame.uY.y).toBeCloseTo(-1, 2);

    const localMid = toHandLocal(pts[9], frame);
    expect(localMid.x).toBeCloseTo(0, 2);
    expect(localMid.y).toBeCloseTo(1.0, 2);

    const rightPt = { x: 380, y: 180 };
    const localRight = toHandLocal(rightPt, frame);
    expect(Math.abs(localRight.x)).toBeCloseTo(0.5, 2);
  });

  it('scales invariant to camera distance (scale s cancels out)', () => {
    const ptsClose = Array.from({ length: 21 }, () => ({ x: 320, y: 100 }));
    ptsClose[0] = { x: 320, y: 300 };
    ptsClose[9] = { x: 320, y: 100 };
    const thumbClose = { x: 220, y: 100 };
    const frameClose = computeHandCoordinateFrame(ptsClose)!;
    const localClose = toHandLocal(thumbClose, frameClose);

    const ptsFar = Array.from({ length: 21 }, () => ({ x: 320, y: 200 }));
    ptsFar[0] = { x: 320, y: 300 };
    ptsFar[9] = { x: 320, y: 200 };
    const thumbFar = { x: 270, y: 200 };
    const frameFar = computeHandCoordinateFrame(ptsFar)!;
    const localFar = toHandLocal(thumbFar, frameFar);

    expect(localClose.x).toBeCloseTo(localFar.x, 2);
    expect(localClose.y).toBeCloseTo(localFar.y, 2);
  });

  it('defines all 10 active calibration steps in order with unique icons', () => {
    expect(CALIBRATION_STEPS.map((s) => s.id)).toEqual([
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
    ]);

    const nonPinchIcons = CALIBRATION_STEPS.filter((s) => !s.id.startsWith('pinch_')).map((s) =>
      s.icon.trim()
    );
    expect(nonPinchIcons.every((ic) => ic.length > 0)).toBe(true);
    expect(new Set(nonPinchIcons).size).toBe(6);
    const pinchIcons = CALIBRATION_STEPS.filter((s) => s.id.startsWith('pinch_')).map((s) =>
      s.icon.trim()
    );
    expect(pinchIcons.every((ic) => ic.length === 0)).toBe(true);
  });

  it('progresses through all 10 calibration steps and locks in complete personalized profile', () => {
    const session = new CalibrationSession();
    expect(session.isComplete()).toBe(false);
    expect(session.getTotalSteps()).toBe(10);
    expect(session.getCurrentStep()?.id).toBe('open');

    const stepFixtures: Array<{ step: string; lms: NormalizedLandmark[] }> = [
      { step: 'open', lms: makeOpenHand() },
      { step: 'fist', lms: makeFistHand() },
      { step: 'thumbs_up', lms: makeThumbsUpHand() },
      { step: 'spiderman_inward', lms: makeSpidermanInwardHand() },
      { step: 'spiderman_outward', lms: makeSpidermanOutwardHand() },
      { step: 'pinch_index', lms: makePinchHand('index') },
      { step: 'pinch_middle', lms: makePinchHand('middle') },
      { step: 'pinch_ring', lms: makePinchHand('ring') },
      { step: 'pinch_pinky', lms: makePinchHand('pinky') },
      { step: 'shaka', lms: makeShakaHand() }
    ];

    let t = 1000;
    let finalRes = null;

    for (let sIdx = 0; sIdx < stepFixtures.length; sIdx++) {
      const { step, lms } = stepFixtures[sIdx];
      expect(session.getCurrentStep()?.id).toBe(step);

      for (let i = 0; i < 20; i++) {
        finalRes = session.processFrame(lms, t);
        expect(finalRes.telemetry).not.toBeNull();
        if (i < 19) {
          expect(finalRes.isStepComplete).toBe(false);
          expect(finalRes.stepId).toBe(step);
          expect(finalRes.progress).toBeCloseTo((i + 1) / 20, 4);
        }
        t += 33;
      }

      expect(finalRes?.isStepComplete).toBe(true);
      if (sIdx < stepFixtures.length - 1) {
        expect(finalRes?.isAllDone).toBe(false);
        // Verify 400ms cooldown window holds before next step accepts samples
        const cooldownRes = session.processFrame(stepFixtures[sIdx + 1].lms, t);
        expect(cooldownRes.feedback).toBe('Next sign...');
        expect(cooldownRes.isStepComplete).toBe(true);
        t += 500;
      }
    }

    expect(session.isComplete()).toBe(true);
    expect(finalRes?.isAllDone).toBe(true);
    expect(finalRes?.stepId).toBe('done');
    expect(finalRes?.feedback).toBe('Ratios locked in!');

    const active = getActiveCalibrationProfile();
    expect(active.isCalibrated).toBe(true);
    expect(active.extendedRatio).toBeGreaterThan(1.4);
    expect(active.curledRatio).toBeLessThanOrEqual(active.extendedRatio - 0.15);
    expect(active.thumbsUpElevationRatio).toBeGreaterThan(0.3);
    expect(active.thumbsUpExtensionRatio).toBeGreaterThan(0.35);
    expect(active.spidermanOutwardDist).toBeGreaterThanOrEqual(active.spidermanInwardDist + 0.10);
    expect(active.spidermanOutwardLat).toBeGreaterThanOrEqual(active.spidermanInwardLat + 0.08);
    expect(active.pinchReleaseDist).toBeGreaterThanOrEqual(active.pinchEngageDist + 0.14);
    expect(active.pinchEngageByFinger).toBeDefined();
    expect(active.pinchEngageByFinger?.index).toBeGreaterThan(0.15);
    expect(active.pinchEngageByFinger?.middle).toBeGreaterThan(0.15);
    expect(active.pinchEngageByFinger?.ring).toBeGreaterThan(0.15);
    expect(active.pinchEngageByFinger?.pinky).toBeGreaterThan(0.15);
  });

  it('rejects mismatched poses during calibration and returns actionable coaching strings', () => {
    const session = new CalibrationSession();

    // Missing or tiny hand
    const missingRes = session.processFrame([], 1000);
    expect(missingRes.telemetry).toBeNull();
    expect(missingRes.progress).toBe(0);
    expect(missingRes.feedback).toBe('Show hand to camera');

    const tinyLms = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5 }));
    const tinyRes = session.processFrame(tinyLms, 1000);
    expect(tinyRes.telemetry).toBeNull();
    expect(tinyRes.feedback).toBe('Move hand closer');

    // Step 0 ('open'): feeding a closed fist is rejected with coaching
    const openBad = session.processFrame(makeFistHand(), 1000);
    expect(openBad.progress).toBe(0);
    expect(openBad.feedback).toBe('Spread and extend all four fingers wide');

    // Advance to Step 1 ('fist')
    let t = 2000;
    for (let i = 0; i < 20; i++) {
      session.processFrame(makeOpenHand(), t);
      t += 33;
    }
    t += 500;
    expect(session.getCurrentStep()?.id).toBe('fist');

    // Thumbs-up frame must NOT advance 'fist'
    const fistBad = session.processFrame(makeThumbsUpHand(), t);
    expect(fistBad.progress).toBe(0);
    expect(fistBad.feedback).toBe('Tuck your thumb down across your fist');

    // Advance to Step 2 ('thumbs_up')
    for (let i = 0; i < 20; i++) {
      session.processFrame(makeFistHand(), t);
      t += 33;
    }
    t += 500;
    expect(session.getCurrentStep()?.id).toBe('thumbs_up');

    const thumbsUpBadOpen = session.processFrame(makeOpenHand(), t);
    expect(thumbsUpBadOpen.progress).toBe(0);
    expect(thumbsUpBadOpen.feedback).toBe('Curl all four fingers tightly into a fist');

    const thumbsUpBadFist = session.processFrame(makeFistHand(), t);
    expect(thumbsUpBadFist.progress).toBe(0);
    expect(thumbsUpBadFist.feedback).toBe('Extend your thumb clearly outward');

    // Advance to Step 3 ('spiderman_inward')
    for (let i = 0; i < 20; i++) {
      session.processFrame(makeThumbsUpHand(), t);
      t += 33;
    }
    t += 500;
    expect(session.getCurrentStep()?.id).toBe('spiderman_inward');

    const spInBadFist = session.processFrame(makeFistHand(), t);
    expect(spInBadFist.progress).toBe(0);
    expect(spInBadFist.feedback).toBe('Extend your index and pinky fingers');

    const spInBadOpen = session.processFrame(makeOpenHand(), t);
    expect(spInBadOpen.progress).toBe(0);
    expect(spInBadOpen.feedback).toBe('Curl your middle and ring fingers down');

    const spInBadOutward = session.processFrame(makeSpidermanOutwardHand(), t);
    expect(spInBadOutward.progress).toBe(0);
    expect(spInBadOutward.feedback).toBe('Fold your thumb inward across your palm');

    // Advance to Step 4 ('spiderman_outward')
    for (let i = 0; i < 20; i++) {
      session.processFrame(makeSpidermanInwardHand(), t);
      t += 33;
    }
    t += 500;
    expect(session.getCurrentStep()?.id).toBe('spiderman_outward');

    const spOutBadInward = session.processFrame(makeSpidermanInwardHand(), t);
    expect(spOutBadInward.progress).toBe(0);
    expect(spOutBadInward.feedback).toBe('Stick your thumb straight out to the side');

    // Advance to Step 5 ('pinch_index')
    for (let i = 0; i < 20; i++) {
      session.processFrame(makeSpidermanOutwardHand(), t);
      t += 33;
    }
    t += 500;
    expect(session.getCurrentStep()?.id).toBe('pinch_index');

    // Closed fist must NOT advance pinch_index
    const pinchBadFist = session.processFrame(makeFistHand(), t);
    expect(pinchBadFist.progress).toBe(0);
    expect(pinchBadFist.feedback).toBe('Keep your non-pinched fingers open and extended');

    // Wrong finger pinch (middle pinch) must NOT advance pinch_index
    const pinchBadWrongFinger = session.processFrame(makePinchHand('middle'), t);
    expect(pinchBadWrongFinger.progress).toBe(0);
    expect(pinchBadWrongFinger.feedback).toBe('Touch your thumb only to your index fingertip');
  });

  it('computes accurate scale-normalized CalibrationTelemetry across upright and tilted hands', () => {
    const open = makeOpenHand();
    const tOpen = computeCalibrationTelemetry(open, 640, 360);
    expect(tOpen).not.toBeNull();
    if (!tOpen) return;

    expect(tOpen.scale).toBeCloseTo(108, 1);
    expect(tOpen.fingerRatios.index).toBeGreaterThan(1.6);
    expect(tOpen.fingerRatios.middle).toBeGreaterThan(1.6);
    expect(tOpen.palmAngleDeg).toBeCloseTo(0, 1);

    const thumbsUp = makeThumbsUpHand();
    const tThumb = computeCalibrationTelemetry(thumbsUp, 640, 360);
    expect(tThumb).not.toBeNull();
    expect(tThumb!.thumbElevationRatio).toBeCloseTo(1.167, 2);
    expect(tThumb!.thumbExtensionRatio).toBeCloseTo(1.167, 2);

    // Invalid inputs return null
    expect(computeCalibrationTelemetry([], 640, 360)).toBeNull();
    expect(computeCalibrationTelemetry(open, 0, 360)).toBeNull();
  });

  it('persists profiles to localStorage, migrates v1 JSON safely, and handles corrupt JSON', () => {
    const memStorage = createMemoryLocalStorage();
    vi.stubGlobal('localStorage', memStorage);

    saveCalibrationProfile({
      extendedRatio: 1.54,
      curledRatio: 1.24,
      thumbsUpElevationRatio: 0.42,
      pinchEngageByFinger: { index: 0.24, middle: 0.26, ring: 0.28, pinky: 0.30 }
    });
    expect(memStorage.setItem).toHaveBeenCalledTimes(1);

    const loaded = loadCalibrationProfile();
    expect(loaded.isCalibrated).toBe(true);
    expect(loaded.extendedRatio).toBe(1.54);
    expect(loaded.curledRatio).toBe(1.24);
    expect(loaded.thumbsUpElevationRatio).toBe(0.42);
    expect(loaded.pinchEngageByFinger?.pinky).toBe(0.30);

    // Simulate older v1 JSON stored without thumbsUp*, spiderman*Lat, or pinchEngageByFinger
    memStorage.setItem(
      'deckhand_hand_calibration_v1',
      JSON.stringify({
        isCalibrated: true,
        extendedRatio: 1.55,
        curledRatio: 1.28,
        spidermanInwardDist: 0.56,
        spidermanOutwardDist: 0.72,
        pinchEngageDist: 0.26,
        pinchReleaseDist: 0.44
      })
    );
    const migrated = loadCalibrationProfile();
    expect(migrated.isCalibrated).toBe(true);
    expect(migrated.extendedRatio).toBe(1.55);
    expect(migrated.thumbsUpElevationRatio).toBe(DEFAULT_CALIBRATION_PROFILE.thumbsUpElevationRatio);
    expect(migrated.spidermanInwardLat).toBe(DEFAULT_CALIBRATION_PROFILE.spidermanInwardLat);
    expect(migrated.pinchEngageByFinger).toEqual({
      index: 0.26,
      middle: 0.26,
      ring: 0.26,
      pinky: 0.26
    });

    // Corrupt JSON and invalid types must never throw
    for (const bad of ['{bad json', 'null', '[]', '{}']) {
      memStorage.setItem('deckhand_hand_calibration_v1', bad);
      const fallback = loadCalibrationProfile();
      expect(fallback.isCalibrated).toBe(false);
      expect(fallback.extendedRatio).toBe(DEFAULT_CALIBRATION_PROFILE.extendedRatio);
    }

    // Partial invalid numeric values sanitize cleanly without NaN
    memStorage.setItem(
      'deckhand_hand_calibration_v1',
      JSON.stringify({
        isCalibrated: true,
        extendedRatio: 'oops',
        curledRatio: null,
        spidermanInwardDist: 0.65,
        spidermanOutwardDist: 0.66 // violates deadband, gets corrected to >= 0.75
      })
    );
    const sanitized = loadCalibrationProfile();
    expect(sanitized.isCalibrated).toBe(true);
    expect(sanitized.extendedRatio).toBe(DEFAULT_CALIBRATION_PROFILE.extendedRatio);
    expect(sanitized.curledRatio).toBe(DEFAULT_CALIBRATION_PROFILE.curledRatio);
    expect(sanitized.spidermanOutwardDist).toBeGreaterThanOrEqual(sanitized.spidermanInwardDist + 0.10);

    // Reset clears localStorage and restores defaults
    resetCalibrationProfile();
    expect(memStorage.removeItem).toHaveBeenCalledWith('deckhand_hand_calibration_v1');
    expect(getActiveCalibrationProfile().isCalibrated).toBe(false);
  });

  it('updates classifyInstantPose thresholds when custom calibration profile is active', () => {
    saveCalibrationProfile({
      isCalibrated: true,
      extendedRatio: 1.6,
      curledRatio: 1.3,
      spidermanInwardDist: 0.52,
      spidermanOutwardDist: 0.75,
      pinchEngageDist: 0.28,
      pinchReleaseDist: 0.45
    });

    const lms = makeSpidermanInwardHand();
    lms[4] = { x: 0.39, y: 0.50 }; // dist ~ 0.65s inside deadband (0.52, 0.75)
    expect(classifyInstantPose(lms)).toBe('none');

    lms[4] = { x: 0.25, y: 0.50 };
    expect(classifyInstantPose(lms)).toBe('spiderman_outward');

    // Compact thumbs_up (elev = 0.42) fails default (0.55), passes calibrated (0.38)
    const compactThumbsUp = makeThumbsUpHand(0.523); // (0.65 - 0.523)*360 / 108 = 0.423s
    expect(classifyInstantPose(compactThumbsUp)).toBe('fist');

    saveCalibrationProfile({
      thumbsUpElevationRatio: 0.38,
      thumbsUpExtensionRatio: 0.38
    });
    expect(classifyInstantPose(compactThumbsUp)).toBe('thumbs_up');

    // Per-finger pinchEngageByFinger adaptation: keep pinky extended (y=0.24) and move thumb to 0.317s below it
    const widePinkyPinch = makeOpenHand();
    widePinkyPinch[8] = { x: 0.45, y: 0.15 };
    widePinkyPinch[12] = { x: 0.50, y: 0.15 };
    widePinkyPinch[16] = { x: 0.55, y: 0.18 };
    widePinkyPinch[20] = { x: 0.60, y: 0.24 };
    widePinkyPinch[4] = { x: 0.60, y: 0.335 }; // d.pinky = 0.095 * 360 / 108 = 0.317s
    expect(classifyInstantPose(widePinkyPinch)).toBe('open'); // default 0.25 rejects 0.317s

    saveCalibrationProfile({
      pinchEngageByFinger: { index: 0.22, middle: 0.25, ring: 0.25, pinky: 0.34 }
    });
    expect(classifyInstantPose(widePinkyPinch)).toBe('pinch_pinky');
  });

  it('sanitizeCalibrationProfile enforces pinchReleaseDist >= maxFingerEngage + 0.14', () => {
    const sanitized = sanitizeCalibrationProfile({
      isCalibrated: true,
      pinchEngageDist: 0.20,
      pinchReleaseDist: 0.34,
      pinchEngageByFinger: { index: 0.40, middle: 0.20, ring: 0.20, pinky: 0.20 }
    });
    expect(sanitized.pinchEngageByFinger?.index).toBe(0.40);
    expect(sanitized.pinchReleaseDist).toBeGreaterThanOrEqual(0.40 + 0.14);

    // Floating-point edge case: 0.29 + 0.14 = 0.43000000000000005
    const sanitizedEdge = sanitizeCalibrationProfile({
      isCalibrated: true,
      pinchEngageDist: 0.20,
      pinchReleaseDist: 0.35,
      pinchEngageByFinger: { index: 0.20, middle: 0.29, ring: 0.20, pinky: 0.20 }
    });
    expect(sanitizedEdge.pinchReleaseDist).toBeGreaterThanOrEqual(0.29 + 0.14);
  });

  it('rejects NaN and Infinity landmarks in computeCalibrationTelemetry and CalibrationSession.processFrame', () => {
    const open = makeOpenHand();
    for (const badVal of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const badThumb = open.map((lm) => ({ ...lm }));
      badThumb[4] = { x: badVal, y: badVal };
      expect(computeCalibrationTelemetry(badThumb, 640, 360)).toBeNull();

      const badIndex = open.map((lm) => ({ ...lm }));
      badIndex[8] = { x: badVal, y: 0.2 };
      expect(computeCalibrationTelemetry(badIndex, 640, 360)).toBeNull();
    }

    const session = new CalibrationSession();
    const stepFixtures: Array<{ step: string; lms: NormalizedLandmark[] }> = [
      { step: 'open', lms: makeOpenHand() },
      { step: 'fist', lms: makeFistHand() },
      { step: 'thumbs_up', lms: makeThumbsUpHand() },
      { step: 'spiderman_inward', lms: makeSpidermanInwardHand() },
      { step: 'spiderman_outward', lms: makeSpidermanOutwardHand() },
      { step: 'pinch_index', lms: makePinchHand('index') },
      { step: 'pinch_middle', lms: makePinchHand('middle') },
      { step: 'pinch_ring', lms: makePinchHand('ring') },
      { step: 'pinch_pinky', lms: makePinchHand('pinky') },
      { step: 'shaka', lms: makeShakaHand() }
    ];

    let t = 1000;
    for (let sIdx = 0; sIdx < stepFixtures.length; sIdx++) {
      const { step, lms } = stepFixtures[sIdx];
      expect(session.getCurrentStep()?.id).toBe(step);

      // Corrupt thumb tip (4) and index tip (8) with NaN / Infinity before feeding valid frames
      const nanThumb = lms.map((p) => ({ ...p }));
      nanThumb[4] = { x: Number.NaN, y: Number.NaN };
      const resNanThumb = session.processFrame(nanThumb, t);
      expect(resNanThumb.progress).toBe(0);
      expect(resNanThumb.telemetry).toBeNull();

      const infFinger = lms.map((p) => ({ ...p }));
      infFinger[16] = { x: Number.POSITIVE_INFINITY, y: 0.3 };
      const resInfFinger = session.processFrame(infFinger, t);
      expect(resInfFinger.progress).toBe(0);
      expect(resInfFinger.telemetry).toBeNull();

      // Now advance step with valid landmarks
      for (let i = 0; i < 20; i++) {
        session.processFrame(lms, t);
        t += 33;
      }
      t += 500;
    }

    expect(session.isComplete()).toBe(true);
  });
});
