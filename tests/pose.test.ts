import { describe, it, expect, beforeEach } from 'vitest';
import { classifyInstantPose, DebouncedPoseDetector, DetectedPoseName } from '../src/vision/pose.ts';
import { NormalizedLandmark } from '../src/vision/landmarks.ts';
import { resetCalibrationProfile, saveCalibrationProfile } from '../src/vision/calibration.ts';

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
  if (config.fingers.index.ext) {
    lms[8] = { x: config.fingers.index.tipX ?? 0.45, y: config.fingers.index.tipY ?? 0.2 };
  } else {
    lms[8] = { x: config.fingers.index.tipX ?? 0.45, y: config.fingers.index.tipY ?? 0.56 };
  }

  if (config.fingers.middle.ext) {
    lms[12] = { x: config.fingers.middle.tipX ?? 0.50, y: config.fingers.middle.tipY ?? 0.18 };
  } else {
    lms[12] = { x: config.fingers.middle.tipX ?? 0.50, y: config.fingers.middle.tipY ?? 0.55 };
  }

  if (config.fingers.ring.ext) {
    lms[16] = { x: config.fingers.ring.tipX ?? 0.55, y: config.fingers.ring.tipY ?? 0.20 };
  } else {
    lms[16] = { x: config.fingers.ring.tipX ?? 0.55, y: config.fingers.ring.tipY ?? 0.56 };
  }

  if (config.fingers.pinky.ext) {
    lms[20] = { x: config.fingers.pinky.tipX ?? 0.60, y: config.fingers.pinky.tipY ?? 0.24 };
  } else {
    lms[20] = { x: config.fingers.pinky.tipX ?? 0.60, y: config.fingers.pinky.tipY ?? 0.58 };
  }

  return lms;
}

function createRotatedHand(angleDegFromVertical: number, curled = false): NormalizedLandmark[] {
  const lms: NormalizedLandmark[] = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5 }));
  // Place wrist at pixel (320, 288) -> norm (0.5, 0.8)
  const wx = 320;
  const wy = 288;
  const s = 108;
  const rad = (angleDegFromVertical * Math.PI) / 180;
  // Direction vector matching atan2(palmDx, -palmDy) = rad
  const ux = Math.sin(rad);
  const uy = -Math.cos(rad);
  // Lateral perpendicular vector (rotated +90 deg)
  const lx = -uy;
  const ly = ux;

  const setPx = (idx: number, forward: number, lateral: number) => {
    const px = wx + ux * forward * s + lx * lateral * s;
    const py = wy + uy * forward * s + ly * lateral * s;
    lms[idx] = { x: 1 - px / 640, y: py / 360 };
  };

  setPx(0, 0, 0);
  setPx(5, 0.95, 0.30);
  setPx(9, 1.0, 0);
  setPx(13, 0.95, -0.30);
  setPx(17, 0.85, -0.55);
  setPx(2, 0.50, 0.55);
  setPx(4, 1.15, 0.85);

  const tipFwd = curled ? 0.85 : 2.1;
  setPx(8, tipFwd, 0.30);
  setPx(12, tipFwd, 0);
  setPx(16, tipFwd, -0.30);
  setPx(20, curled ? 0.75 : 1.9, -0.55);

  return lms;
}

describe('Pose Recognition', () => {
  beforeEach(() => {
    resetCalibrationProfile();
  });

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

  it('rejects sideways, short, or tucked thumbs from Thumbs Up (classifies as fist)', () => {
    // 1. Sideways thumb (low vertical alignment: thumbElev / thumbExt < 0.65)
    const sideways = createSyntheticLandmarks({
      thumbTip: { x: 0.22, y: 0.60 },
      thumbJoint2: { x: 0.40, y: 0.65 },
      fingers: {
        index: { ext: false },
        middle: { ext: false },
        ring: { ext: false },
        pinky: { ext: false }
      }
    });
    expect(classifyInstantPose(sideways)).toBe('fist');

    // 2. Barely raised thumb (thumbElev < 0.55)
    const barelyRaised = createSyntheticLandmarks({
      thumbTip: { x: 0.40, y: 0.53 }, // elev = 0.40 < 0.55
      thumbJoint2: { x: 0.40, y: 0.65 },
      fingers: {
        index: { ext: false },
        middle: { ext: false },
        ring: { ext: false },
        pinky: { ext: false }
      }
    });
    expect(classifyInstantPose(barelyRaised)).toBe('fist');

    // 3. Thumb tucked close to middle knuckle (thumbFromMidBase < 0.45)
    const tucked = createSyntheticLandmarks({
      thumbTip: { x: 0.50, y: 0.44 },
      thumbJoint2: { x: 0.50, y: 0.65 },
      fingers: {
        index: { ext: false },
        middle: { ext: false },
        ring: { ext: false },
        pinky: { ext: false }
      }
    });
    expect(classifyInstantPose(tucked)).toBe('fist');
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
        index: { ext: true, tipX: 0.45, tipY: 0.31 },
        middle: { ext: true, tipX: 0.50, tipY: 0.15 },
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
        index: { ext: true, tipX: 0.45, tipY: 0.15 },
        middle: { ext: true, tipX: 0.50, tipY: 0.31 },
        ring: { ext: true, tipX: 0.55, tipY: 0.18 },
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
        ring: { ext: true, tipX: 0.55, tipY: 0.31 },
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
        pinky: { ext: true, tipX: 0.60, tipY: 0.31 }
      }
    });

    expect(classifyInstantPose(lms)).toBe('pinch_pinky');
  });

  it('achieves zero cross-misclassification across all 13 active hand poses', () => {
    const fixtures: Array<{ expected: DetectedPoseName; lms: NormalizedLandmark[] }> = [
      {
        expected: 'open',
        lms: createSyntheticLandmarks({
          thumbTip: { x: 0.35, y: 0.40 },
          fingers: { index: { ext: true }, middle: { ext: true }, ring: { ext: true }, pinky: { ext: true } }
        })
      },
      {
        expected: 'fist',
        lms: createSyntheticLandmarks({
          thumbTip: { x: 0.42, y: 0.60 },
          thumbJoint2: { x: 0.40, y: 0.62 },
          fingers: { index: { ext: false }, middle: { ext: false }, ring: { ext: false }, pinky: { ext: false } }
        })
      },
      {
        expected: 'thumbs_up',
        lms: createSyntheticLandmarks({
          thumbTip: { x: 0.40, y: 0.30 },
          thumbJoint2: { x: 0.40, y: 0.65 },
          fingers: { index: { ext: false }, middle: { ext: false }, ring: { ext: false }, pinky: { ext: false } }
        })
      },
      {
        expected: 'pinch_index',
        lms: createSyntheticLandmarks({
          thumbTip: { x: 0.45, y: 0.30 },
          fingers: {
            index: { ext: true, tipX: 0.45, tipY: 0.31 },
            middle: { ext: true, tipX: 0.50, tipY: 0.15 },
            ring: { ext: true, tipX: 0.55, tipY: 0.18 },
            pinky: { ext: true, tipX: 0.60, tipY: 0.22 }
          }
        })
      },
      {
        expected: 'pinch_middle',
        lms: createSyntheticLandmarks({
          thumbTip: { x: 0.50, y: 0.30 },
          fingers: {
            index: { ext: true, tipX: 0.45, tipY: 0.15 },
            middle: { ext: true, tipX: 0.50, tipY: 0.31 },
            ring: { ext: true, tipX: 0.55, tipY: 0.18 },
            pinky: { ext: true, tipX: 0.60, tipY: 0.22 }
          }
        })
      },
      {
        expected: 'pinch_ring',
        lms: createSyntheticLandmarks({
          thumbTip: { x: 0.55, y: 0.30 },
          fingers: {
            index: { ext: true, tipX: 0.45, tipY: 0.15 },
            middle: { ext: true, tipX: 0.50, tipY: 0.15 },
            ring: { ext: true, tipX: 0.55, tipY: 0.31 },
            pinky: { ext: true, tipX: 0.60, tipY: 0.22 }
          }
        })
      },
      {
        expected: 'pinch_pinky',
        lms: createSyntheticLandmarks({
          thumbTip: { x: 0.60, y: 0.30 },
          fingers: {
            index: { ext: true, tipX: 0.45, tipY: 0.15 },
            middle: { ext: true, tipX: 0.50, tipY: 0.15 },
            ring: { ext: true, tipX: 0.55, tipY: 0.18 },
            pinky: { ext: true, tipX: 0.60, tipY: 0.31 }
          }
        })
      },
      {
        expected: 'spiderman_inward',
        lms: createSyntheticLandmarks({
          thumbTip: { x: 0.50, y: 0.52 },
          fingers: { index: { ext: true }, middle: { ext: false }, ring: { ext: false }, pinky: { ext: true } }
        })
      },
      {
        expected: 'spiderman_outward',
        lms: createSyntheticLandmarks({
          thumbTip: { x: 0.25, y: 0.50 },
          fingers: { index: { ext: true }, middle: { ext: false }, ring: { ext: false }, pinky: { ext: true } }
        })
      },
      {
        expected: 'point',
        lms: createSyntheticLandmarks({
          thumbTip: { x: 0.50, y: 0.60 },
          fingers: { index: { ext: true, tipX: 0.45, tipY: 0.15 }, middle: { ext: false }, ring: { ext: false }, pinky: { ext: false } }
        })
      },
      {
        expected: 'peace',
        lms: createSyntheticLandmarks({
          thumbTip: { x: 0.55, y: 0.60 },
          fingers: { index: { ext: true }, middle: { ext: true }, ring: { ext: false }, pinky: { ext: false } }
        })
      },
      {
        expected: 'rotate_left',
        lms: createRotatedHand(-70)
      },
      {
        expected: 'rotate_right',
        lms: createRotatedHand(70)
      }
    ];

    for (const fixture of fixtures) {
      const actual = classifyInstantPose(fixture.lms);
      expect(actual).toBe(fixture.expected);
    }
  });

  it('rejects semi-clumped, half-closed, and ambiguous non-pinch hands', () => {
    // 1. Half-closed hand where thumb touches index, but middle/ring/pinky are relaxed (r ~ 1.45, 0 strictly extended)
    const relaxedClump = createSyntheticLandmarks({
      thumbTip: { x: 0.45, y: 0.38 },
      fingers: {
        index: { ext: false, tipX: 0.45, tipY: 0.38 },
        middle: { ext: false, tipX: 0.50, tipY: 0.38 },
        ring: { ext: false, tipX: 0.55, tipY: 0.40 },
        pinky: { ext: false, tipX: 0.60, tipY: 0.42 }
      }
    });
    expect(classifyInstantPose(relaxedClump)).toBe('none');

    // 2. Only 1 strictly extended non-target finger (middle extended, ring relaxed, pinky curled) -> requires >= 2
    const onlyOneExtended = createSyntheticLandmarks({
      thumbTip: { x: 0.45, y: 0.30 },
      fingers: {
        index: { ext: true, tipX: 0.45, tipY: 0.31 },
        middle: { ext: true, tipX: 0.50, tipY: 0.15 },
        ring: { ext: false, tipX: 0.55, tipY: 0.40 }, // relaxed, not extended
        pinky: { ext: false } // curled
      }
    });
    expect(classifyInstantPose(onlyOneExtended)).not.toBe('pinch_index');

    // 3. Another fingertip too close to thumb (violates PINCH_MARGIN / PINCH_NON_TARGET_MIN_DIST)
    const clumpedMiddle = createSyntheticLandmarks({
      thumbTip: { x: 0.45, y: 0.27 },
      fingers: {
        index: { ext: true, tipX: 0.45, tipY: 0.27 }, // d.index = 0
        middle: { ext: true, tipX: 0.48, tipY: 0.29 }, // rMiddle > 1.6, d.middle ~ 0.19 <= 0.35
        ring: { ext: true, tipX: 0.55, tipY: 0.18 },
        pinky: { ext: true, tipX: 0.60, tipY: 0.22 }
      }
    });
    expect(classifyInstantPose(clumpedMiddle)).toBe('none');
  });

  it('keeps engaged pinch active until distance exceeds release threshold (0.45)', () => {
    const lms = createSyntheticLandmarks({
      thumbTip: { x: 0.45, y: 0.30 },
      fingers: {
        index: { ext: true, tipX: 0.45, tipY: 0.38 },
        middle: { ext: true, tipX: 0.46, tipY: 0.35 },
        ring: { ext: true, tipX: 0.55, tipY: 0.18 },
        pinky: { ext: true, tipX: 0.60, tipY: 0.22 }
      }
    });

    expect(classifyInstantPose(lms, 'pinch_index')).toBe('pinch_index');

    const lmsReleased = createSyntheticLandmarks({
      thumbTip: { x: 0.45, y: 0.30 },
      fingers: {
        index: { ext: true, tipX: 0.45, tipY: 0.50 },
        middle: { ext: true, tipX: 0.50, tipY: 0.15 },
        ring: { ext: true, tipX: 0.55, tipY: 0.18 },
        pinky: { ext: true, tipX: 0.60, tipY: 0.22 }
      }
    });
    expect(classifyInstantPose(lmsReleased, 'pinch_index')).not.toBe('pinch_index');
  });

  it('distinguishes near misses: fist vs pinch', () => {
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

    expect(classifyInstantPose(lms)).toBe('fist');
  });

  it('recognizes Rotate Left and Rotate Right only across deliberate [55, 135] deg range', () => {
    const lmsLeft: NormalizedLandmark[] = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5 }));
    lmsLeft[0] = { x: 0.5, y: 0.8 };
    lmsLeft[9] = { x: 0.75, y: 0.65 };
    lmsLeft[8] = { x: 0.85, y: 0.60 };
    lmsLeft[12] = { x: 0.90, y: 0.65 };
    lmsLeft[4] = { x: 0.65, y: 0.60 };
    expect(classifyInstantPose(lmsLeft)).toBe('rotate_left');

    const lmsRight: NormalizedLandmark[] = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5 }));
    lmsRight[0] = { x: 0.5, y: 0.8 };
    lmsRight[9] = { x: 0.25, y: 0.65 };
    lmsRight[8] = { x: 0.15, y: 0.60 };
    lmsRight[12] = { x: 0.10, y: 0.65 };
    lmsRight[4] = { x: 0.35, y: 0.60 };
    expect(classifyInstantPose(lmsRight)).toBe('rotate_right');

    // Below 55 deg threshold (e.g. 52 deg) must NOT trigger rotation
    expect(classifyInstantPose(createRotatedHand(-52))).toBe('open');
    expect(classifyInstantPose(createRotatedHand(52))).toBe('open');

    // Above 135 deg (upside-down hand, e.g. 150 deg) must NOT trigger rotation
    expect(classifyInstantPose(createRotatedHand(-150))).toBe('open');
    expect(classifyInstantPose(createRotatedHand(150))).toBe('open');
  });

  it('rejects rotation on curled fists and pinch-releasing hands even when tilted >= 55 deg', () => {
    // Curled hand tilted at -75 deg -> fist, never rotate_left
    const curledTilted = createRotatedHand(-75, true);
    expect(classifyInstantPose(curledTilted)).toBe('fist');

    // Pinch-releasing tilted hand (currentEngagedPinch = 'pinch_index' or dIndex <= 0.45)
    const tiltedOpen = createRotatedHand(-75, false);
    expect(classifyInstantPose(tiltedOpen, 'pinch_index')).not.toBe('rotate_left');

    // Thumb close to index tip (dIndex <= releaseThreshold) on tilted hand
    const tiltedReleasingPinch = createRotatedHand(-75, false);
    tiltedReleasingPinch[4] = { ...tiltedReleasingPinch[8] }; // dIndex = 0
    expect(classifyInstantPose(tiltedReleasingPinch)).not.toBe('rotate_left');
  });

  it('rejects rotation during tilted pinch_ring/pinch_pinky reach/release and bent-finger release (55..100 deg)', () => {
    const mkTiltedPinchHand = (
      angleDeg: number,
      ratios: [number, number, number, number],
      pinchFinger: 'ring' | 'pinky',
      pinchDistS: number
    ): NormalizedLandmark[] => {
      const vw = 640;
      const vh = 360;
      const wx = 320;
      const wy = 280.8;
      const sc = 108;
      const rad = (angleDeg * Math.PI) / 180;
      const fx = Math.sin(rad);
      const fy = -Math.cos(rad);
      const lx = -Math.cos(rad);
      const ly = -Math.sin(rad);
      const lms: NormalizedLandmark[] = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5 }));
      const set = (i: number, f: number, l: number) => {
        const px = wx + fx * f * sc + lx * l * sc;
        const py = wy + fy * f * sc + ly * l * sc;
        lms[i] = { x: 1 - px / vw, y: py / vh };
      };
      const bases: Record<number, [number, number]> = {
        5: [0.96, 0.28],
        9: [1, 0],
        13: [0.96, -0.24],
        17: [0.88, -0.49]
      };
      set(0, 0, 0);
      set(5, bases[5][0], bases[5][1]);
      set(9, bases[9][0], bases[9][1]);
      set(13, bases[13][0], bases[13][1]);
      set(17, bases[17][0], bases[17][1]);
      const pairs: Array<[number, number, number]> = [
        [5, 8, ratios[0]],
        [9, 12, ratios[1]],
        [13, 16, ratios[2]],
        [17, 20, ratios[3]]
      ];
      for (const [bi, ti, rt] of pairs) {
        const d = Math.hypot(bases[bi][0], bases[bi][1]);
        set(ti, (bases[bi][0] / d) * rt * d, (bases[bi][1] / d) * rt * d);
      }
      set(2, 0.48, 0.45);
      set(4, 1.15, -0.25);

      const targetTipIdx = pinchFinger === 'ring' ? 16 : 20;
      const targetBaseIdx = pinchFinger === 'ring' ? 13 : 17;
      // Place fingertip at exact distance pinchDistS from thumb while keeping r_target ~ ratios[2/3]
      const t4x = (1 - lms[4].x) * vw;
      const t4y = lms[4].y * vh;
      const bx = (1 - lms[targetBaseIdx].x) * vw;
      const by = lms[targetBaseIdx].y * vh;
      const dirX = t4x - bx;
      const dirY = t4y - by;
      const dirLen = Math.hypot(dirX, dirY) || 1;
      // Move perpendicular to wrist->thumb direction so finger stays ~1.45s from wrist
      const px = t4x + (-dirY / dirLen) * pinchDistS * sc;
      const py = t4y + (dirX / dirLen) * pinchDistS * sc;
      lms[targetTipIdx] = { x: 1 - px / vw, y: py / vh };
      return lms;
    };

    for (const angle of [55, 65, 80, 100, -55, -65, -80, -100]) {
      // Ring-pinch reach (dRing = 0.28) and release transition (dRing = 0.46)
      expect(classifyInstantPose(mkTiltedPinchHand(angle, [1.85, 1.85, 1.45, 1.85], 'ring', 0.28))).toBe('none');
      expect(classifyInstantPose(mkTiltedPinchHand(angle, [1.85, 1.85, 1.45, 1.85], 'ring', 0.46))).toBe('none');
      // Pinky-pinch reach (dPinky = 0.28) and release transition (dPinky = 0.46)
      expect(classifyInstantPose(mkTiltedPinchHand(angle, [1.85, 1.85, 1.85, 1.45], 'pinky', 0.28))).toBe('none');
      expect(classifyInstantPose(mkTiltedPinchHand(angle, [1.85, 1.85, 1.85, 1.45], 'pinky', 0.46))).toBe('none');
    }

    // Bent-finger pinch release (r = [1.65, 1.46, 1.20, 1.20]) at 55..65 deg
    const mkBentTilted = (angleDeg: number): NormalizedLandmark[] => {
      const vw = 640;
      const vh = 360;
      const wx = 320;
      const wy = 280.8;
      const sc = 108;
      const rad = (angleDeg * Math.PI) / 180;
      const fx = Math.sin(rad);
      const fy = -Math.cos(rad);
      const lx = -Math.cos(rad);
      const ly = -Math.sin(rad);
      const lms: NormalizedLandmark[] = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5 }));
      const set = (i: number, f: number, l: number) => {
        const px = wx + fx * f * sc + lx * l * sc;
        const py = wy + fy * f * sc + ly * l * sc;
        lms[i] = { x: 1 - px / vw, y: py / vh };
      };
      const bases: Array<[number, number, number, number]> = [
        [5, 8, 1.65, 0.28],
        [9, 12, 1.46, 0],
        [13, 16, 1.20, -0.24],
        [17, 20, 1.20, -0.49]
      ];
      set(0, 0, 0);
      set(5, 0.96, 0.28);
      set(9, 1, 0);
      set(13, 0.96, -0.24);
      set(17, 0.88, -0.49);
      for (const [, ti, rt, lat] of bases) {
        const fwd = ti === 8 ? 0.96 : ti === 12 ? 1 : ti === 16 ? 0.96 : 0.88;
        const d = Math.hypot(fwd, lat);
        set(ti, (fwd / d) * rt * d, (lat / d) * rt * d);
      }
      set(2, 0.48, 0.45);
      set(4, 1.4, 0.7);
      return lms;
    };

    for (const angle of [55, 60, 65, -55, -60, -65]) {
      expect(classifyInstantPose(mkBentTilted(angle))).toBe('none');
    }
  });

  it('does not classify ambiguous dual-finger pinch as open under uneven calibrated pinchEngageByFinger', () => {
    saveCalibrationProfile({
      isCalibrated: true,
      pinchEngageDist: 0.225,
      pinchReleaseDist: 0.45,
      pinchEngageByFinger: { index: 0.30, middle: 0.20, ring: 0.20, pinky: 0.20 }
    });

    // All four fingers strictly extended, but index and middle are both close to thumb (0.23 and 0.25)
    const dualPinch1 = createSyntheticLandmarks({
      thumbTip: { x: 0.48, y: 0.20 },
      fingers: {
        index: { ext: true, tipX: 0.48 - (0.23 * 108) / 640, tipY: 0.20 },
        middle: { ext: true, tipX: 0.48 + (0.25 * 108) / 640, tipY: 0.20 },
        ring: { ext: true, tipX: 0.55, tipY: 0.18 },
        pinky: { ext: true, tipX: 0.60, tipY: 0.22 }
      }
    });
    expect(classifyInstantPose(dualPinch1)).toBe('none');

    // Swapped distances (d.index = 0.25, d.middle = 0.23) must also stay 'none'
    const dualPinch2 = createSyntheticLandmarks({
      thumbTip: { x: 0.48, y: 0.20 },
      fingers: {
        index: { ext: true, tipX: 0.48 - (0.25 * 108) / 640, tipY: 0.20 },
        middle: { ext: true, tipX: 0.48 + (0.23 * 108) / 640, tipY: 0.20 },
        ring: { ext: true, tipX: 0.55, tipY: 0.18 },
        pinky: { ext: true, tipX: 0.60, tipY: 0.22 }
      }
    });
    expect(classifyInstantPose(dualPinch2)).toBe('none');
  });

  it('does NOT trigger Rotate Left or Rotate Right when hand is upright or slightly angled', () => {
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

    expect(classifyInstantPose(slightLeftLms)).not.toBe('rotate_left');
    expect(classifyInstantPose(slightLeftLms)).not.toBe('rotate_right');
  });

  it('differentiates Spider-Man Inward vs Outward with knuckle axis projection and lateral deadband', () => {
    const inwardLms = createSyntheticLandmarks({
      thumbTip: { x: 0.52, y: 0.52 },
      fingers: {
        index: { ext: true },
        middle: { ext: false },
        ring: { ext: false },
        pinky: { ext: true }
      }
    });
    expect(classifyInstantPose(inwardLms)).toBe('spiderman_inward');

    const outwardLms = createSyntheticLandmarks({
      thumbTip: { x: 0.25, y: 0.50 },
      fingers: {
        index: { ext: true },
        middle: { ext: false },
        ring: { ext: false },
        pinky: { ext: true }
      }
    });
    expect(classifyInstantPose(outwardLms)).toBe('spiderman_outward');

    // Lateral deadband: thumb far enough laterally to fail inward (> 0.06) yet inside outward (< 0.22)
    // indexKnuckle at x=0.45 (px=352), pinkyKnuckle at x=0.60 (px=256).
    // thumbTip at x=0.425 -> px=368 -> dx=+16 -> lat ~ 0.148 (in (0.06, 0.22))
    const lateralDeadbandLms = createSyntheticLandmarks({
      thumbTip: { x: 0.425, y: 0.52 },
      fingers: {
        index: { ext: true },
        middle: { ext: false },
        ring: { ext: false },
        pinky: { ext: true }
      }
    });
    expect(classifyInstantPose(lateralDeadbandLms)).toBe('none');
  });

  it('confirms thumbs_up and all 4 pinches in 1 frame while debouncing peace and point over 3 frames', () => {
    const detector = new DebouncedPoseDetector();

    const thumbsUp = createSyntheticLandmarks({
      thumbTip: { x: 0.40, y: 0.30 },
      thumbJoint2: { x: 0.40, y: 0.65 },
      fingers: { index: { ext: false }, middle: { ext: false }, ring: { ext: false }, pinky: { ext: false } }
    });
    expect(detector.update(thumbsUp)).toBe('thumbs_up');

    detector.reset();
    const pinchIndex = createSyntheticLandmarks({
      thumbTip: { x: 0.45, y: 0.30 },
      fingers: {
        index: { ext: true, tipX: 0.45, tipY: 0.31 },
        middle: { ext: true, tipX: 0.50, tipY: 0.15 },
        ring: { ext: true, tipX: 0.55, tipY: 0.18 },
        pinky: { ext: true, tipX: 0.60, tipY: 0.22 }
      }
    });
    expect(detector.update(pinchIndex)).toBe('pinch_index');

    detector.reset();
    const pinchMiddle = createSyntheticLandmarks({
      thumbTip: { x: 0.50, y: 0.30 },
      fingers: {
        index: { ext: true, tipX: 0.45, tipY: 0.15 },
        middle: { ext: true, tipX: 0.50, tipY: 0.31 },
        ring: { ext: true, tipX: 0.55, tipY: 0.18 },
        pinky: { ext: true, tipX: 0.60, tipY: 0.22 }
      }
    });
    expect(detector.update(pinchMiddle)).toBe('pinch_middle');

    detector.reset();
    const peaceLms = createSyntheticLandmarks({
      thumbTip: { x: 0.55, y: 0.60 },
      fingers: { index: { ext: true }, middle: { ext: true }, ring: { ext: false }, pinky: { ext: false } }
    });
    expect(detector.update(peaceLms)).toBe('none');
    expect(detector.update(peaceLms)).toBe('none');
    expect(detector.update(peaceLms)).toBe('peace');

    detector.reset();
    const pointLms = createSyntheticLandmarks({
      thumbTip: { x: 0.50, y: 0.60 },
      fingers: { index: { ext: true, tipX: 0.45, tipY: 0.15 }, middle: { ext: false }, ring: { ext: false }, pinky: { ext: false } }
    });
    expect(detector.update(pointLms)).toBe('none');
    expect(detector.update(pointLms)).toBe('none');
    expect(detector.update(pointLms)).toBe('point');
  });

  it('rejects ambiguous thumb in Spider-Man distance deadband', () => {
    const lms = createSyntheticLandmarks({
      thumbTip: { x: 0.40, y: 0.50 },
      fingers: {
        index: { ext: true },
        middle: { ext: false },
        ring: { ext: false },
        pinky: { ext: true }
      }
    });

    expect(classifyInstantPose(lms)).toBe('none');
  });

  it('does not classify a closed hand with fingers touching thumb as a pinch', () => {
    const lms = createSyntheticLandmarks({
      thumbTip: { x: 0.45, y: 0.56 },
      fingers: {
        index: { ext: false, tipX: 0.45, tipY: 0.56 },
        middle: { ext: false, tipX: 0.50, tipY: 0.55 },
        ring: { ext: false, tipX: 0.55, tipY: 0.56 },
        pinky: { ext: false, tipX: 0.60, tipY: 0.58 }
      }
    });

    expect(classifyInstantPose(lms)).not.toBe('pinch_index');
    expect(classifyInstantPose(lms)).toBe('fist');
  });

  it('returns none for resting fingers and invalid/zero-scale landmark inputs', () => {
    const relaxed = createSyntheticLandmarks({
      thumbTip: { x: 0.45, y: 0.50 },
      fingers: {
        index: { ext: false, tipX: 0.45, tipY: 0.38 },
        middle: { ext: false, tipX: 0.50, tipY: 0.38 },
        ring: { ext: false, tipX: 0.55, tipY: 0.40 },
        pinky: { ext: false, tipX: 0.60, tipY: 0.42 }
      }
    });
    expect(classifyInstantPose(relaxed)).toBe('none');
    expect(classifyInstantPose([])).toBe('none');

    const zeroScale = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5 }));
    expect(classifyInstantPose(zeroScale)).toBe('none');
  });

  it('processes 1000 pose classification frames with negligible per-frame latency', () => {
    const detector = new DebouncedPoseDetector();
    const pinchLms = createSyntheticLandmarks({
      thumbTip: { x: 0.45, y: 0.30 },
      fingers: {
        index: { ext: true, tipX: 0.45, tipY: 0.31 },
        middle: { ext: true, tipX: 0.50, tipY: 0.15 },
        ring: { ext: true, tipX: 0.55, tipY: 0.18 },
        pinky: { ext: true, tipX: 0.60, tipY: 0.22 }
      }
    });

    const start = performance.now();
    for (let i = 0; i < 1000; i++) {
      detector.update(pinchLms);
    }
    const elapsedMs = performance.now() - start;
    expect(elapsedMs).toBeLessThan(100);
  });

  it('detects shaka instantly and separates it from fist, thumbs_up, and spiderman', () => {
    const shakaLms = createSyntheticLandmarks({
      thumbTip: { x: 0.22, y: 0.50 },
      thumbJoint2: { x: 0.34, y: 0.62 },
      fingers: {
        index: { ext: false },
        middle: { ext: false },
        ring: { ext: false },
        pinky: { ext: true }
      }
    });
    expect(classifyInstantPose(shakaLms)).toBe('shaka');

    const detector = new DebouncedPoseDetector();
    expect(detector.update(shakaLms)).toBe('shaka');

    // Curled pinky with thumb tucked -> fist, not shaka
    const fistLms = createSyntheticLandmarks({
      thumbTip: { x: 0.52, y: 0.52 },
      fingers: {
        index: { ext: false },
        middle: { ext: false },
        ring: { ext: false },
        pinky: { ext: false }
      }
    });
    expect(classifyInstantPose(fistLms)).toBe('fist');
  });
});
