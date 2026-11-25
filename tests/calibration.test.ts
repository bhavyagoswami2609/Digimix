import { describe, it, expect, beforeEach } from 'vitest';
import {
  computeHandCoordinateFrame,
  toHandLocal,
  CalibrationSession,
  saveCalibrationProfile,
  resetCalibrationProfile,
  getActiveCalibrationProfile
} from '../src/vision/calibration.ts';
import { classifyInstantPose } from '../src/vision/pose.ts';
import { NormalizedLandmark } from '../src/vision/landmarks.ts';

describe('Hand Calibration System & Coordinate Frame', () => {
  beforeEach(() => {
    resetCalibrationProfile();
  });

  it('computes scale-normalized hand coordinate frame', () => {
    // Synthetic points in pixels: wrist at (320, 300), midBase at (320, 180) => dy = -120px
    const pts = Array.from({ length: 21 }, () => ({ x: 320, y: 180 }));
    pts[0] = { x: 320, y: 300 }; // wrist
    pts[9] = { x: 320, y: 180 }; // mid MCP

    const frame = computeHandCoordinateFrame(pts);
    expect(frame).not.toBeNull();
    if (!frame) return;

    expect(frame.s).toBeCloseTo(120, 1);
    expect(frame.origin.x).toBe(320);
    expect(frame.origin.y).toBe(300);
    expect(frame.uY.x).toBeCloseTo(0, 2);
    expect(frame.uY.y).toBeCloseTo(-1, 2); // points upward

    // Transform midBase into hand local frame: should be at y' = 1.0, x' = 0.0
    const localMid = toHandLocal(pts[9], frame);
    expect(localMid.x).toBeCloseTo(0, 2);
    expect(localMid.y).toBeCloseTo(1.0, 2);

    // Transform a point offset laterally by 60px to the right of hand
    const rightPt = { x: 380, y: 180 };
    const localRight = toHandLocal(rightPt, frame);
    expect(Math.abs(localRight.x)).toBeCloseTo(0.5, 2);
  });

  it('scales invariant to camera distance (scale s cancels out)', () => {
    // Hand close to camera: s = 200px
    const ptsClose = Array.from({ length: 21 }, () => ({ x: 320, y: 100 }));
    ptsClose[0] = { x: 320, y: 300 };
    ptsClose[9] = { x: 320, y: 100 }; // s = 200
    const thumbClose = { x: 220, y: 100 }; // offset 100px laterally
    const frameClose = computeHandCoordinateFrame(ptsClose)!;
    const localClose = toHandLocal(thumbClose, frameClose);

    // Hand far from camera: s = 100px (half the size)
    const ptsFar = Array.from({ length: 21 }, () => ({ x: 320, y: 200 }));
    ptsFar[0] = { x: 320, y: 300 };
    ptsFar[9] = { x: 320, y: 200 }; // s = 100
    const thumbFar = { x: 270, y: 200 }; // offset 50px laterally (proportionally identical)
    const frameFar = computeHandCoordinateFrame(ptsFar)!;
    const localFar = toHandLocal(thumbFar, frameFar);

    // Lateral ratio should be identical regardless of distance
    expect(localClose.x).toBeCloseTo(localFar.x, 2);
    expect(localClose.y).toBeCloseTo(localFar.y, 2);
  });

  it('progresses through all 5 calibration steps and locks in personalized profile', () => {
    const session = new CalibrationSession();
    expect(session.isComplete()).toBe(false);
    expect(session.getCurrentStep()?.id).toBe('open');

    // Create synthetic landmarks for each step
    const mockLandmarks: NormalizedLandmark[] = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5 }));
    mockLandmarks[0] = { x: 0.5, y: 0.8 };
    mockLandmarks[9] = { x: 0.5, y: 0.5 }; // s = 0.3 * 360 = 108

    // Step 0: Open hand (all extended: tips at y = 0.20)
    mockLandmarks[8] = { x: 0.45, y: 0.20 };
    mockLandmarks[12] = { x: 0.50, y: 0.18 };
    mockLandmarks[16] = { x: 0.55, y: 0.20 };
    mockLandmarks[20] = { x: 0.60, y: 0.22 };
    mockLandmarks[4] = { x: 0.35, y: 0.40 };

    let t = 1000;
    // Feed 20 frames for open hand step
    for (let i = 0; i < 20; i++) {
      session.processFrame(mockLandmarks, t);
      t += 33;
    }

    t += 500; // pass cooldown
    expect(session.getCurrentStep()?.id).toBe('fist');

    // Step 1: Fist (all curled: tips at y = 0.56)
    mockLandmarks[8] = { x: 0.45, y: 0.56 };
    mockLandmarks[12] = { x: 0.50, y: 0.55 };
    mockLandmarks[16] = { x: 0.55, y: 0.56 };
    mockLandmarks[20] = { x: 0.60, y: 0.58 };
    for (let i = 0; i < 20; i++) {
      session.processFrame(mockLandmarks, t);
      t += 33;
    }

    t += 500;
    expect(session.getCurrentStep()?.id).toBe('spiderman_inward');

    // Step 2: Spider-Man Inward (thumb folded across landmark 9: thumb at 0.50, 0.52)
    mockLandmarks[8] = { x: 0.45, y: 0.20 };
    mockLandmarks[20] = { x: 0.60, y: 0.22 };
    mockLandmarks[4] = { x: 0.50, y: 0.52 };
    for (let i = 0; i < 20; i++) {
      session.processFrame(mockLandmarks, t);
      t += 33;
    }

    t += 500;
    expect(session.getCurrentStep()?.id).toBe('spiderman_outward');

    // Step 3: Spider-Man Outward (thumb extended out sideways: thumb at 0.25, 0.50)
    mockLandmarks[4] = { x: 0.25, y: 0.50 };
    for (let i = 0; i < 20; i++) {
      session.processFrame(mockLandmarks, t);
      t += 33;
    }

    t += 500;
    expect(session.getCurrentStep()?.id).toBe('pinch_index');

    // Step 4: Index pinch (thumb touches index tip)
    mockLandmarks[8] = { x: 0.45, y: 0.35 };
    mockLandmarks[4] = { x: 0.45, y: 0.35 };
    let finalRes;
    for (let i = 0; i < 20; i++) {
      finalRes = session.processFrame(mockLandmarks, t);
      t += 33;
    }

    expect(session.isComplete()).toBe(true);
    expect(finalRes?.isAllDone).toBe(true);

    const active = getActiveCalibrationProfile();
    expect(active.isCalibrated).toBe(true);
    expect(active.extendedRatio).toBeGreaterThan(1.4);
    expect(active.curledRatio).toBeLessThan(active.extendedRatio);
    expect(active.spidermanOutwardDist).toBeGreaterThan(active.spidermanInwardDist);
  });

  it('updates classifyInstantPose thresholds when custom calibration profile is active', () => {
    // Custom calibration where user has longer thumb reach (outward threshold = 0.75, inward = 0.52)
    saveCalibrationProfile({
      isCalibrated: true,
      extendedRatio: 1.6,
      curledRatio: 1.3,
      spidermanInwardDist: 0.52,
      spidermanOutwardDist: 0.75,
      pinchEngageDist: 0.28,
      pinchReleaseDist: 0.45
    });

    const lms: NormalizedLandmark[] = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5 }));
    lms[0] = { x: 0.5, y: 0.8 };
    lms[9] = { x: 0.5, y: 0.5 };
    lms[5] = { x: 0.45, y: 0.52 };
    lms[13] = { x: 0.55, y: 0.52 };
    lms[17] = { x: 0.60, y: 0.55 };

    // Index & pinky extended, middle & ring curled
    lms[8] = { x: 0.45, y: 0.20 };
    lms[12] = { x: 0.50, y: 0.55 };
    lms[16] = { x: 0.55, y: 0.56 };
    lms[20] = { x: 0.60, y: 0.24 };

    // With thumb distance in middle zone: e.g. delta x = 0.11 * 640 / 108 = 0.65s
    // Since inward is <=0.52 and outward is >=0.75, this 0.65s thumb should be in the deadband ('none')
    lms[4] = { x: 0.39, y: 0.50 };
    expect(classifyInstantPose(lms)).toBe('none');

    // When thumb reaches far outward (delta x = 0.15 * 640 / 108 = 0.88s > 0.75s)
    lms[4] = { x: 0.25, y: 0.50 };
    expect(classifyInstantPose(lms)).toBe('spiderman_outward');
  });
});
