import { describe, it, expect } from 'vitest';
import { classifyInstantPose, DebouncedPoseDetector } from '../src/vision/pose.ts';
import { NormalizedLandmark } from '../src/vision/landmarks.ts';

/**
 * Creates synthetic 21 landmarks for testing poses
 */
function createSyntheticLandmarks(config: {
  thumbTip: { x: number; y: number };
  thumbJoint2?: { x: number; y: number };
  fingers: {
    index: { ext: boolean; tipX?: number; tipY?: number };
    middle: { ext: boolean; tipX?: number; tipY?: number };
    ring: { ext: boolean; tipX?: number; tipY?: number };
    pinky: { ext: boolean; tipX?: number; tipY?: number };
  };
}): NormalizedLandmark[] {
  const lms: NormalizedLandmark[] = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5 }));
  // Wrist at (0.5, 0.8)
  lms[0] = { x: 0.5, y: 0.8 };

  // Middle base (landmark 9) at (0.5, 0.5) => s = 0.3 * 360 = 108px
  lms[9] = { x: 0.5, y: 0.5 };

  // Bases
  lms[5] = { x: 0.45, y: 0.52 }; // index base
  lms[13] = { x: 0.55, y: 0.52 }; // ring base
  lms[17] = { x: 0.60, y: 0.55 }; // pinky base

  // Thumb
  lms[2] = config.thumbJoint2 || { x: 0.40, y: 0.65 };
  lms[4] = config.thumbTip;

  // Finger tips: extended (tip far from wrist, r > 1.6) vs curled (tip close to base, r < 1.3)
  // Index (tip 8)
  if (config.fingers.index.ext) {
    lms[8] = { x: config.fingers.index.tipX ?? 0.45, y: config.fingers.index.tipY ?? 0.2 };
  } else {
    lms[8] = { x: config.fingers.index.tipX ?? 0.45, y: config.fingers.index.tipY ?? 0.56 };
  }

  // Middle (tip 12)
  if (config.fingers.middle.ext) {
    lms[12] = { x: config.fingers.middle.tipX ?? 0.50, y: config.fingers.middle.tipY ?? 0.18 };
  } else {
    lms[12] = { x: config.fingers.middle.tipX ?? 0.50, y: config.fingers.middle.tipY ?? 0.55 };
  }

  // Ring (tip 16)
  if (config.fingers.ring.ext) {
    lms[16] = { x: config.fingers.ring.tipX ?? 0.55, y: config.fingers.ring.tipY ?? 0.20 };
  } else {
    lms[16] = { x: config.fingers.ring.tipX ?? 0.55, y: config.fingers.ring.tipY ?? 0.56 };
  }

  // Pinky (tip 20)
  if (config.fingers.pinky.ext) {
    lms[20] = { x: config.fingers.pinky.tipX ?? 0.60, y: config.fingers.pinky.tipY ?? 0.24 };
  } else {
    lms[20] = { x: config.fingers.pinky.tipX ?? 0.60, y: config.fingers.pinky.tipY ?? 0.58 };
  }

  return lms;
}

describe('Pose Recognition', () => {
  it('recognizes Thumbs Up when all 4 fingers curled and thumb tip is high', () => {
    const lms = createSyntheticLandmarks({
      thumbTip: { x: 0.40, y: 0.30 }, // High above landmark 2 (y=0.65)
      thumbJoint2: { x: 0.40, y: 0.65 },
      fingers: {
        index: { ext: false },
        middle: { ext: false },
        ring: { ext: false },
        pinky: { ext: false }
      }
    });

    expect(classifyInstantPose(lms)).toBe('thumbs_up');
  });

  it('recognizes Fist when all 4 fingers curled and not thumbs up', () => {
    const lms = createSyntheticLandmarks({
      thumbTip: { x: 0.42, y: 0.60 }, // Rested against fingers, not high
      thumbJoint2: { x: 0.40, y: 0.62 },
      fingers: {
        index: { ext: false },
        middle: { ext: false },
        ring: { ext: false },
        pinky: { ext: false }
      }
    });

    expect(classifyInstantPose(lms)).toBe('fist');
  });

  it('recognizes Point when index extended and other 3 curled and d(index) > 0.45', () => {
    const lms = createSyntheticLandmarks({
      thumbTip: { x: 0.50, y: 0.60 }, // thumb tucked
      fingers: {
        index: { ext: true, tipX: 0.45, tipY: 0.15 }, // extended forward
        middle: { ext: false },
        ring: { ext: false },
        pinky: { ext: false }
      }
    });

    expect(classifyInstantPose(lms)).toBe('point');
  });

  it('recognizes Peace when index and middle extended, ring and pinky curled', () => {
    const lms = createSyntheticLandmarks({
      thumbTip: { x: 0.55, y: 0.60 },
      fingers: {
        index: { ext: true },
        middle: { ext: true },
        ring: { ext: false },
        pinky: { ext: false }
      }
    });

    expect(classifyInstantPose(lms)).toBe('peace');
  });

  it('recognizes Spider-Man thumb inward for setting hot cue', () => {
    const lms = createSyntheticLandmarks({
      thumbTip: { x: 0.50, y: 0.52 }, // thumb tucked inward over middle/ring
      fingers: {
        index: { ext: true },
        middle: { ext: false },
        ring: { ext: false },
        pinky: { ext: true }
      }
    });

    expect(classifyInstantPose(lms)).toBe('spiderman_inward');
  });

  it('recognizes Spider-Man thumb outward for jumping to hot cue', () => {
    const lms = createSyntheticLandmarks({
      thumbTip: { x: 0.25, y: 0.50 }, // thumb extended outward to the side
      fingers: {
        index: { ext: true },
        middle: { ext: false },
        ring: { ext: false },
        pinky: { ext: true }
      }
    });

    expect(classifyInstantPose(lms)).toBe('spiderman_outward');
  });

  it('recognizes Open Hand when all four fingers are extended', () => {
    const lms = createSyntheticLandmarks({
      thumbTip: { x: 0.35, y: 0.40 }, // thumb extended
      fingers: {
        index: { ext: true },
        middle: { ext: true },
        ring: { ext: true },
        pinky: { ext: true }
      }
    });

    expect(classifyInstantPose(lms)).toBe('open');
  });

  it('recognizes Index Pinch when thumb touches index and other fingers extended', () => {
    const lms = createSyntheticLandmarks({
      thumbTip: { x: 0.45, y: 0.30 },
      fingers: {
        index: { ext: true, tipX: 0.45, tipY: 0.31 }, // d < 0.28
        middle: { ext: true, tipX: 0.50, tipY: 0.15 }, // far away
        ring: { ext: true, tipX: 0.55, tipY: 0.18 },
        pinky: { ext: true, tipX: 0.60, tipY: 0.22 }
      }
    });

    expect(classifyInstantPose(lms)).toBe('pinch_index');
  });

  it('recognizes Middle Pinch (Bass EQ) when thumb touches middle fingertip and other fingers extended', () => {
    const lms = createSyntheticLandmarks({
      thumbTip: { x: 0.50, y: 0.30 },
      fingers: {
        index: { ext: true, tipX: 0.45, tipY: 0.15 }, // far away
        middle: { ext: true, tipX: 0.50, tipY: 0.31 }, // d < 0.28
        ring: { ext: true, tipX: 0.55, tipY: 0.18 }, // far away
        pinky: { ext: true, tipX: 0.60, tipY: 0.22 }
      }
    });

    expect(classifyInstantPose(lms)).toBe('pinch_middle');
  });

  it('recognizes Ring Pinch (Mid EQ) when thumb touches ring fingertip and other fingers extended', () => {
    const lms = createSyntheticLandmarks({
      thumbTip: { x: 0.55, y: 0.30 },
      fingers: {
        index: { ext: true, tipX: 0.45, tipY: 0.15 },
        middle: { ext: true, tipX: 0.50, tipY: 0.15 },
        ring: { ext: true, tipX: 0.55, tipY: 0.31 }, // d < 0.28
        pinky: { ext: true, tipX: 0.60, tipY: 0.22 }
      }
    });

    expect(classifyInstantPose(lms)).toBe('pinch_ring');
  });

  it('recognizes Pinky Pinch (Treble EQ) when thumb touches pinky fingertip and other fingers extended', () => {
    const lms = createSyntheticLandmarks({
      thumbTip: { x: 0.60, y: 0.30 },
      fingers: {
        index: { ext: true, tipX: 0.45, tipY: 0.15 },
        middle: { ext: true, tipX: 0.50, tipY: 0.15 },
        ring: { ext: true, tipX: 0.55, tipY: 0.18 },
        pinky: { ext: true, tipX: 0.60, tipY: 0.31 } // d < 0.28
      }
    });

    expect(classifyInstantPose(lms)).toBe('pinch_pinky');
  });

  it('segregates continuous grab poses from instant trigger poses without misclassification', () => {
    // 1. Fist vs Point vs Peace:
    // Fist: all curled
    const fistLms = createSyntheticLandmarks({
      thumbTip: { x: 0.42, y: 0.60 },
      thumbJoint2: { x: 0.40, y: 0.62 },
      fingers: { index: { ext: false }, middle: { ext: false }, ring: { ext: false }, pinky: { ext: false } }
    });
    expect(classifyInstantPose(fistLms)).toBe('fist');

    // Point: only index extended
    const pointLms = createSyntheticLandmarks({
      thumbTip: { x: 0.50, y: 0.60 },
      fingers: { index: { ext: true, tipX: 0.45, tipY: 0.15 }, middle: { ext: false }, ring: { ext: false }, pinky: { ext: false } }
    });
    expect(classifyInstantPose(pointLms)).toBe('point');

    // Peace: index and middle extended
    const peaceLms = createSyntheticLandmarks({
      thumbTip: { x: 0.55, y: 0.60 },
      fingers: { index: { ext: true }, middle: { ext: true }, ring: { ext: false }, pinky: { ext: false } }
    });
    expect(classifyInstantPose(peaceLms)).toBe('peace');

    // Open hand: all four extended
    const openLms = createSyntheticLandmarks({
      thumbTip: { x: 0.35, y: 0.40 },
      fingers: { index: { ext: true }, middle: { ext: true }, ring: { ext: true }, pinky: { ext: true } }
    });
    expect(classifyInstantPose(openLms)).toBe('open');

    // None of these should misclassify as a pinch or rotation
    expect(classifyInstantPose(fistLms)).not.toBe('rotate_left');
    expect(classifyInstantPose(pointLms)).not.toBe('pinch_index');
    expect(classifyInstantPose(peaceLms)).not.toBe('open');
    expect(classifyInstantPose(openLms)).not.toBe('point');
  });

  it('keeps engaged pinch active until distance exceeds release threshold (0.45)', () => {
    // Engaged pinch where middle finger is close (margin < 0.15), but index d <= 0.45
    const lms = createSyntheticLandmarks({
      thumbTip: { x: 0.45, y: 0.30 },
      fingers: {
        index: { ext: true, tipX: 0.45, tipY: 0.38 }, // d ≈ 0.27 (still <= 0.45)
        middle: { ext: true, tipX: 0.46, tipY: 0.35 }, // middle finger close
        ring: { ext: true, tipX: 0.55, tipY: 0.18 },
        pinky: { ext: true, tipX: 0.60, tipY: 0.22 }
      }
    });

    // When already engaged, stays engaged!
    expect(classifyInstantPose(lms, 'pinch_index')).toBe('pinch_index');

    // When released past 0.45 (tipY = 0.50 => distance > 0.45)
    const lmsReleased = createSyntheticLandmarks({
      thumbTip: { x: 0.45, y: 0.30 },
      fingers: {
        index: { ext: true, tipX: 0.45, tipY: 0.50 }, // d > 0.45
        middle: { ext: true, tipX: 0.50, tipY: 0.15 },
        ring: { ext: true, tipX: 0.55, tipY: 0.18 },
        pinky: { ext: true, tipX: 0.60, tipY: 0.22 }
      }
    });
    expect(classifyInstantPose(lmsReleased, 'pinch_index')).not.toBe('pinch_index');
  });

  it('distinguishes near misses: fist vs pinch', () => {
    // If middle, ring, pinky are curled, pinch requires at least 2 other fingers NOT curled
    const lms = createSyntheticLandmarks({
      thumbTip: { x: 0.45, y: 0.64 },
      thumbJoint2: { x: 0.40, y: 0.62 },
      fingers: {
        index: { ext: false, tipX: 0.45, tipY: 0.64 },
        middle: { ext: false },
        ring: { ext: false },
        pinky: { ext: false }
      }
    });

    // Should classify as fist, NOT pinch, because other fingers are curled
    expect(classifyInstantPose(lms)).toBe('fist');
  });

  it('recognizes Rotate Left when hand is rotated towards the left', () => {
    const lms: NormalizedLandmark[] = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5 }));
    lms[0] = { x: 0.5, y: 0.8 }; // wrist (mirrored x = 0.5)
    lms[9] = { x: 0.75, y: 0.65 }; // midBase (mirrored x = 0.25, to the left of wrist)
    lms[8] = { x: 0.85, y: 0.60 }; // index tip (mirrored x = 0.15)
    lms[12] = { x: 0.90, y: 0.65 }; // mid tip (mirrored x = 0.10)
    lms[4] = { x: 0.65, y: 0.60 }; // thumb

    expect(classifyInstantPose(lms)).toBe('rotate_left');
  });

  it('recognizes Rotate Right when hand is rotated towards the right', () => {
    const lms: NormalizedLandmark[] = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5 }));
    lms[0] = { x: 0.5, y: 0.8 }; // wrist (mirrored x = 0.5)
    lms[9] = { x: 0.25, y: 0.65 }; // midBase (mirrored x = 0.75, to the right of wrist)
    lms[8] = { x: 0.15, y: 0.60 }; // index tip (mirrored x = 0.85)
    lms[12] = { x: 0.10, y: 0.65 }; // mid tip (mirrored x = 0.90)
    lms[4] = { x: 0.35, y: 0.60 }; // thumb

    expect(classifyInstantPose(lms)).toBe('rotate_right');
  });

  it('does NOT trigger Rotate Left or Rotate Right when hand is upright or slightly angled (0 to 35 deg)', () => {
    // 1. Straight upright open hand (angle ~0 deg)
    const uprightLms = createSyntheticLandmarks({
      thumbTip: { x: 0.35, y: 0.40 },
      fingers: {
        index: { ext: true },
        middle: { ext: true },
        ring: { ext: true },
        pinky: { ext: true }
      }
    });
    expect(classifyInstantPose(uprightLms)).toBe('open');
    expect(classifyInstantPose(uprightLms)).not.toBe('rotate_left');
    expect(classifyInstantPose(uprightLms)).not.toBe('rotate_right');

    // 2. Slightly tilted hand to the left (angle ~21 deg from vertical)
    // wrist at (0.5, 0.8) -> (320, 288)
    // midBase at (0.56, 0.52) -> mirrored x = 281.6, y = 187.2
    // dx = -38.4, -dy = 100.8 -> angle = atan2(-38.4, 100.8) = -20.8 deg (well below 50 deg threshold)
    const slightLeftLms: NormalizedLandmark[] = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5 }));
    slightLeftLms[0] = { x: 0.5, y: 0.8 };
    slightLeftLms[9] = { x: 0.56, y: 0.52 };
    slightLeftLms[8] = { x: 0.58, y: 0.20 };
    slightLeftLms[12] = { x: 0.60, y: 0.18 };
    slightLeftLms[16] = { x: 0.64, y: 0.20 };
    slightLeftLms[20] = { x: 0.68, y: 0.22 };
    slightLeftLms[4] = { x: 0.48, y: 0.40 };
    slightLeftLms[5] = { x: 0.53, y: 0.52 };
    slightLeftLms[17] = { x: 0.62, y: 0.55 };

    // Must NOT trigger rotate_left because tilt is under 50 degrees!
    expect(classifyInstantPose(slightLeftLms)).not.toBe('rotate_left');
    expect(classifyInstantPose(slightLeftLms)).not.toBe('rotate_right');

    // 3. Slightly tilted hand to the right (angle ~21 deg from vertical)
    const slightRightLms: NormalizedLandmark[] = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5 }));
    slightRightLms[0] = { x: 0.5, y: 0.8 };
    slightRightLms[9] = { x: 0.44, y: 0.52 };
    slightRightLms[8] = { x: 0.42, y: 0.20 };
    slightRightLms[12] = { x: 0.40, y: 0.18 };
    slightRightLms[16] = { x: 0.36, y: 0.20 };
    slightRightLms[20] = { x: 0.32, y: 0.22 };
    slightRightLms[4] = { x: 0.52, y: 0.40 };
    slightRightLms[5] = { x: 0.47, y: 0.52 };
    slightRightLms[17] = { x: 0.38, y: 0.55 };

    // Must NOT trigger rotate_right because tilt is under 50 degrees!
    expect(classifyInstantPose(slightRightLms)).not.toBe('rotate_left');
    expect(classifyInstantPose(slightRightLms)).not.toBe('rotate_right');
  });

  it('triggers Rotate Left and Rotate Right only when hand clearly crosses the 50 degree threshold', () => {
    // 71.3 degree left rotation
    const strongLeft: NormalizedLandmark[] = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5 }));
    strongLeft[0] = { x: 0.5, y: 0.8 };
    strongLeft[9] = { x: 0.75, y: 0.65 };
    strongLeft[8] = { x: 0.85, y: 0.60 };
    strongLeft[12] = { x: 0.90, y: 0.65 };
    strongLeft[4] = { x: 0.65, y: 0.60 };
    expect(classifyInstantPose(strongLeft)).toBe('rotate_left');

    // 71.3 degree right rotation
    const strongRight: NormalizedLandmark[] = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5 }));
    strongRight[0] = { x: 0.5, y: 0.8 };
    strongRight[9] = { x: 0.25, y: 0.65 };
    strongRight[8] = { x: 0.15, y: 0.60 };
    strongRight[12] = { x: 0.10, y: 0.65 };
    strongRight[4] = { x: 0.35, y: 0.60 };
    expect(classifyInstantPose(strongRight)).toBe('rotate_right');
  });

  it('differentiates Spider-Man Inward vs Outward with knuckle axis projection', () => {
    // Spider-Man Inward: thumb folded across ring/middle knuckle (lateral projection <= 0.08)
    const inwardLms = createSyntheticLandmarks({
      thumbTip: { x: 0.52, y: 0.52 }, // folded across
      fingers: {
        index: { ext: true },
        middle: { ext: false },
        ring: { ext: false },
        pinky: { ext: true }
      }
    });
    expect(classifyInstantPose(inwardLms)).toBe('spiderman_inward');

    // Spider-Man Outward: thumb sticking out laterally away from index knuckle (lateral projection >= 0.18)
    const outwardLms = createSyntheticLandmarks({
      thumbTip: { x: 0.25, y: 0.50 }, // extended out laterally
      fingers: {
        index: { ext: true },
        middle: { ext: false },
        ring: { ext: false },
        pinky: { ext: true }
      }
    });
    expect(classifyInstantPose(outwardLms)).toBe('spiderman_outward');
  });

  it('debounces pose detection over 3 consecutive frames', () => {
    const detector = new DebouncedPoseDetector();
    const peaceLms = createSyntheticLandmarks({
      thumbTip: { x: 0.55, y: 0.60 },
      fingers: { index: { ext: true }, middle: { ext: true }, ring: { ext: false }, pinky: { ext: false } }
    });

    // Frame 1: not yet active
    expect(detector.update(peaceLms)).toBe('none');
    // Frame 2: not yet active
    expect(detector.update(peaceLms)).toBe('none');
    // Frame 3: confirmed!
    expect(detector.update(peaceLms)).toBe('peace');
  });

  it('rejects ambiguous thumb in Spider-Man pose to prevent false switching between inward and outward', () => {
    // Thumb tip is halfway between tucked and spread out (in the deadband zone: dist ~0.59 * s)
    const lms = createSyntheticLandmarks({
      thumbTip: { x: 0.40, y: 0.50 }, // distance ~0.59 * s (within deadband [0.58, 0.70])
      fingers: {
        index: { ext: true },
        middle: { ext: false },
        ring: { ext: false },
        pinky: { ext: true }
      }
    });

    // Should return 'none', refusing to guess until the user commits
    expect(classifyInstantPose(lms)).toBe('none');
  });

  it('does not classify a closed hand with fingers touching thumb as a pinch', () => {
    // When a hand is closed / balled up, thumb may touch index tip, but middle and ring are curled
    const lms = createSyntheticLandmarks({
      thumbTip: { x: 0.45, y: 0.56 },
      fingers: {
        index: { ext: false, tipX: 0.45, tipY: 0.56 }, // touches thumb
        middle: { ext: false, tipX: 0.50, tipY: 0.55 }, // curled
        ring: { ext: false, tipX: 0.55, tipY: 0.56 },   // curled
        pinky: { ext: false, tipX: 0.60, tipY: 0.58 }   // curled
      }
    });

    // Must be classified as fist or none, NEVER pinch_index!
    expect(classifyInstantPose(lms)).not.toBe('pinch_index');
    expect(classifyInstantPose(lms)).toBe('fist');
  });

  it('returns none when hand is resting with relaxed, half-bent fingers', () => {
    // Relaxed hand: fingers are neither fully extended (r > 1.6) nor fully curled (r < 1.3)
    // tipY at 0.38 gives r ≈ 1.45 (middle state)
    const lms = createSyntheticLandmarks({
      thumbTip: { x: 0.45, y: 0.50 },
      fingers: {
        index: { ext: false, tipX: 0.45, tipY: 0.38 },
        middle: { ext: false, tipX: 0.50, tipY: 0.38 },
        ring: { ext: false, tipX: 0.55, tipY: 0.40 },
        pinky: { ext: false, tipX: 0.60, tipY: 0.42 }
      }
    });

    expect(classifyInstantPose(lms)).toBe('none');
  });
});
