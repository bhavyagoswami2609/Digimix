import { POSE_CONFIG } from '../config.ts';
import { NormalizedLandmark } from './landmarks.ts';

export interface HandCalibrationProfile {
  isCalibrated: boolean;
  extendedRatio: number;
  curledRatio: number;
  spidermanInwardDist: number;
  spidermanOutwardDist: number;
  pinchEngageDist: number;
  pinchReleaseDist: number;
  calibratedAt?: number;
}

export const DEFAULT_CALIBRATION_PROFILE: HandCalibrationProfile = {
  isCalibrated: false,
  extendedRatio: POSE_CONFIG.FINGER_EXTENDED_RATIO, // 1.6
  curledRatio: POSE_CONFIG.FINGER_CURLED_RATIO,     // 1.3
  spidermanInwardDist: 0.58,
  spidermanOutwardDist: 0.70,
  pinchEngageDist: POSE_CONFIG.PINCH_ENGAGE_DISTANCE,   // 0.28
  pinchReleaseDist: POSE_CONFIG.PINCH_RELEASE_DISTANCE // 0.45
};

const STORAGE_KEY = 'deckhand_hand_calibration_v1';

let activeProfile: HandCalibrationProfile = { ...DEFAULT_CALIBRATION_PROFILE };

export function loadCalibrationProfile(): HandCalibrationProfile {
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        activeProfile = { ...DEFAULT_CALIBRATION_PROFILE, ...parsed, isCalibrated: true };
        return activeProfile;
      }
    }
  } catch {
    // Ignore storage errors
  }
  activeProfile = { ...DEFAULT_CALIBRATION_PROFILE };
  return activeProfile;
}

export function saveCalibrationProfile(profile: HandCalibrationProfile): void {
  activeProfile = { ...profile, isCalibrated: true, calibratedAt: Date.now() };
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(activeProfile));
    }
  } catch {
    // Ignore storage errors
  }
}

export function resetCalibrationProfile(): void {
  activeProfile = { ...DEFAULT_CALIBRATION_PROFILE, isCalibrated: false };
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

export function getActiveCalibrationProfile(): HandCalibrationProfile {
  return activeProfile;
}

// Initial load
loadCalibrationProfile();

export interface HandLocalPoint {
  x: number; // Lateral offset normalized by scale s
  y: number; // Longitudinal offset normalized by scale s
}

export interface HandCoordinateFrame {
  origin: { x: number; y: number };
  s: number; // Wrist (0) to middle MCP (9) distance in pixels
  uY: { x: number; y: number }; // Longitudinal unit vector (wrist to mid MCP)
  uX: { x: number; y: number }; // Lateral unit vector (perpendicular to uY)
}

/**
 * Computes the normalized hand-centric coordinate frame using the wrist as the origin
 * and middle knuckle (landmark 9) as the primary longitudinal axis.
 */
export function computeHandCoordinateFrame(
  pts: Array<{ x: number; y: number }>
): HandCoordinateFrame | null {
  if (!pts || pts.length < 21) return null;
  const wrist = pts[0];
  const midMcp = pts[9];

  const dx = midMcp.x - wrist.x;
  const dy = midMcp.y - wrist.y;
  const s = Math.hypot(dx, dy);
  if (s <= 0.001) return null;

  const uY = { x: dx / s, y: dy / s };
  // Lateral perpendicular unit vector (rotated 90 deg counter-clockwise)
  const uX = { x: -uY.y, y: uY.x };

  return { origin: wrist, s, uY, uX };
}

/**
 * Transforms a point in image pixels into normalized hand coordinates (scale-invariant).
 */
export function toHandLocal(
  pt: { x: number; y: number },
  frame: HandCoordinateFrame
): HandLocalPoint {
  const dx = pt.x - frame.origin.x;
  const dy = pt.y - frame.origin.y;
  return {
    x: (dx * frame.uX.x + dy * frame.uX.y) / frame.s,
    y: (dx * frame.uY.x + dy * frame.uY.y) / frame.s
  };
}

export type CalibrationStepId =
  | 'open'
  | 'fist'
  | 'spiderman_inward'
  | 'spiderman_outward'
  | 'pinch_index'
  | 'done';

export interface CalibrationStepConfig {
  id: CalibrationStepId;
  title: string;
  instruction: string;
  hint: string;
  icon: string;
}

export const CALIBRATION_STEPS: CalibrationStepConfig[] = [
  {
    id: 'open',
    title: 'Open Hand',
    instruction: 'Hold your hand open with fingers spread naturally.',
    hint: 'This establishes your hand span and extended finger ratio.',
    icon: '✋'
  },
  {
    id: 'fist',
    title: 'Closed Fist',
    instruction: 'Make a natural closed fist with fingers tucked in.',
    hint: 'Locks in your curled finger ratio so relaxed hands are never misread.',
    icon: '✊'
  },
  {
    id: 'spiderman_inward',
    title: 'Spider-Man (Thumb In)',
    instruction: 'Extend index & pinky with thumb folded across middle & ring.',
    hint: 'Used for Set Hot Cue (Rock On sign).',
    icon: '🤘'
  },
  {
    id: 'spiderman_outward',
    title: 'Spider-Man (Thumb Out)',
    instruction: 'Extend index & pinky with thumb pointing out to the side.',
    hint: 'Used for Jump Hot Cue (I Love You sign).',
    icon: '🤟'
  },
  {
    id: 'pinch_index',
    title: 'Index Pinch',
    instruction: 'Touch your thumb tip to your index fingertip with others open.',
    hint: 'Calibrates pinch engagement distance for volume/EQ sliders.',
    icon: '👌'
  }
];

export interface CalibrationSample {
  openRatios?: number[];
  fistRatios?: number[];
  spidermanInwardDist?: number;
  spidermanOutwardDist?: number;
  pinchDist?: number;
}

/**
 * Interactive controller for conducting a multi-step calibration sweep.
 */
export class CalibrationSession {
  private stepIndex = 0;
  private sampleCount = 0;
  private readonly requiredSamples = 20; // ~300ms at 60fps
  private collectedSamples: {
    openR: number[][];
    fistR: number[][];
    spidermanInward: number[];
    spidermanOutward: number[];
    pinch: number[];
  } = {
    openR: [],
    fistR: [],
    spidermanInward: [],
    spidermanOutward: [],
    pinch: []
  };

  private stepCooldownUntil = 0;

  getCurrentStep(): CalibrationStepConfig | null {
    if (this.stepIndex >= CALIBRATION_STEPS.length) return null;
    return CALIBRATION_STEPS[this.stepIndex];
  }

  getStepIndex(): number {
    return this.stepIndex;
  }

  getTotalSteps(): number {
    return CALIBRATION_STEPS.length;
  }

  isComplete(): boolean {
    return this.stepIndex >= CALIBRATION_STEPS.length;
  }

  reset(): void {
    this.stepIndex = 0;
    this.sampleCount = 0;
    this.stepCooldownUntil = 0;
    this.collectedSamples = {
      openR: [],
      fistR: [],
      spidermanInward: [],
      spidermanOutward: [],
      pinch: []
    };
  }

  /**
   * Process a frame during calibration.
   * Returns current progress (0..1) for the current step.
   */
  processFrame(
    landmarks: NormalizedLandmark[],
    now: number,
    videoWidth = 640,
    videoHeight = 360
  ): { progress: number; isStepComplete: boolean; isAllDone: boolean; feedback: string } {
    if (this.isComplete()) {
      return { progress: 1.0, isStepComplete: true, isAllDone: true, feedback: 'Calibration complete!' };
    }

    if (now < this.stepCooldownUntil) {
      return { progress: 1.0, isStepComplete: true, isAllDone: false, feedback: 'Next sign...' };
    }

    if (!landmarks || landmarks.length < 21) {
      return { progress: 0, isStepComplete: false, isAllDone: false, feedback: 'Show hand to camera' };
    }

    // Convert to pixel coords
    const pts = landmarks.map((lm) => ({
      x: (1 - lm.x) * videoWidth,
      y: lm.y * videoHeight
    }));

    const wrist = pts[0];
    const midBase = pts[9];
    const s = Math.hypot(wrist.x - midBase.x, wrist.y - midBase.y);
    if (s <= 10) {
      return { progress: 0, isStepComplete: false, isAllDone: false, feedback: 'Move hand closer' };
    }

    const thumbTip = pts[4];
    const fingers = [
      { key: 'index', base: pts[5], tip: pts[8] },
      { key: 'middle', base: pts[9], tip: pts[12] },
      { key: 'ring', base: pts[13], tip: pts[16] },
      { key: 'pinky', base: pts[17], tip: pts[20] }
    ];

    const currentStep = CALIBRATION_STEPS[this.stepIndex];

    switch (currentStep.id) {
      case 'open': {
        const ratios = fingers.map((f) => {
          const dTip = Math.hypot(wrist.x - f.tip.x, wrist.y - f.tip.y);
          const dBase = Math.hypot(wrist.x - f.base.x, wrist.y - f.base.y);
          return dBase > 0 ? dTip / dBase : 0;
        });
        const allExtended = ratios.every((r) => r > 1.35);
        if (allExtended) {
          this.collectedSamples.openR.push(ratios);
          this.sampleCount++;
        }
        break;
      }
      case 'fist': {
        const ratios = fingers.map((f) => {
          const dTip = Math.hypot(wrist.x - f.tip.x, wrist.y - f.tip.y);
          const dBase = Math.hypot(wrist.x - f.base.x, wrist.y - f.base.y);
          return dBase > 0 ? dTip / dBase : 0;
        });
        const allCurled = ratios.every((r) => r < 1.45);
        if (allCurled) {
          this.collectedSamples.fistR.push(ratios);
          this.sampleCount++;
        }
        break;
      }
      case 'spiderman_inward': {
        const distThumbToMidBase = Math.hypot(thumbTip.x - midBase.x, thumbTip.y - midBase.y) / s;
        const kx = pts[5].x - pts[17].x;
        const ky = pts[5].y - pts[17].y;
        const kLen = Math.hypot(kx, ky);
        const thumbLateral =
          kLen > 10
            ? ((thumbTip.x - pts[5].x) * (kx / kLen) + (thumbTip.y - pts[5].y) * (ky / kLen)) / s
            : 0;

        // Inward thumb must be folded across middle/ring knuckles (not extended laterally)
        if (distThumbToMidBase < 0.68 && (kLen <= 10 || thumbLateral <= 0.12)) {
          this.collectedSamples.spidermanInward.push(distThumbToMidBase);
          this.sampleCount++;
        }
        break;
      }
      case 'spiderman_outward': {
        const distThumbToMidBase = Math.hypot(thumbTip.x - midBase.x, thumbTip.y - midBase.y) / s;
        const kx = pts[5].x - pts[17].x;
        const ky = pts[5].y - pts[17].y;
        const kLen = Math.hypot(kx, ky);
        const thumbLateral =
          kLen > 10
            ? ((thumbTip.x - pts[5].x) * (kx / kLen) + (thumbTip.y - pts[5].y) * (ky / kLen)) / s
            : 0.5;

        // Outward thumb must be extended laterally outward to the side
        if (distThumbToMidBase > 0.60 && (kLen <= 10 || thumbLateral >= 0.15)) {
          this.collectedSamples.spidermanOutward.push(distThumbToMidBase);
          this.sampleCount++;
        }
        break;
      }
      case 'pinch_index': {
        const distThumbIndex = Math.hypot(thumbTip.x - pts[8].x, thumbTip.y - pts[8].y) / s;
        if (distThumbIndex < 0.38) {
          this.collectedSamples.pinch.push(distThumbIndex);
          this.sampleCount++;
        }
        break;
      }
    }

    const progress = Math.min(1.0, this.sampleCount / this.requiredSamples);

    if (this.sampleCount >= this.requiredSamples) {
      // Step complete!
      this.sampleCount = 0;
      this.stepIndex++;
      this.stepCooldownUntil = now + 400; // 400ms pause before next step

      if (this.isComplete()) {
        this.computeAndApplyProfile();
        return { progress: 1.0, isStepComplete: true, isAllDone: true, feedback: 'Ratios locked in!' };
      }

      return { progress: 1.0, isStepComplete: true, isAllDone: false, feedback: 'Great! Next step...' };
    }

    return {
      progress,
      isStepComplete: false,
      isAllDone: false,
      feedback: progress > 0 ? `Hold steady: ${Math.round(progress * 100)}%` : 'Match the sign'
    };
  }

  private computeAndApplyProfile(): HandCalibrationProfile {
    // 1. Extended ratio: average of open finger ratios * 0.85 (safe threshold)
    let extRatio = DEFAULT_CALIBRATION_PROFILE.extendedRatio;
    if (this.collectedSamples.openR.length > 0) {
      const allR = this.collectedSamples.openR.flat();
      const avg = allR.reduce((a, b) => a + b, 0) / allR.length;
      extRatio = Math.max(1.42, Math.min(1.70, avg * 0.86));
    }

    // 2. Curled ratio: average of fist finger ratios * 1.15
    let curlRatio = DEFAULT_CALIBRATION_PROFILE.curledRatio;
    if (this.collectedSamples.fistR.length > 0) {
      const allR = this.collectedSamples.fistR.flat();
      const avg = allR.reduce((a, b) => a + b, 0) / allR.length;
      curlRatio = Math.max(1.15, Math.min(1.35, avg * 1.14));
    }

    // Ensure curlRatio < extRatio with a safe deadband
    if (curlRatio >= extRatio - 0.15) {
      curlRatio = extRatio - 0.20;
    }

    // 3. Spider-Man inward vs outward
    let spInward = DEFAULT_CALIBRATION_PROFILE.spidermanInwardDist;
    if (this.collectedSamples.spidermanInward.length > 0) {
      const avg =
        this.collectedSamples.spidermanInward.reduce((a, b) => a + b, 0) /
        this.collectedSamples.spidermanInward.length;
      spInward = Math.min(0.62, avg + 0.05);
    }

    let spOutward = DEFAULT_CALIBRATION_PROFILE.spidermanOutwardDist;
    if (this.collectedSamples.spidermanOutward.length > 0) {
      const avg =
        this.collectedSamples.spidermanOutward.reduce((a, b) => a + b, 0) /
        this.collectedSamples.spidermanOutward.length;
      spOutward = Math.max(0.68, avg - 0.04);
    }

    // Enforce deadband between inward and outward
    if (spOutward <= spInward + 0.10) {
      spOutward = spInward + 0.12;
    }

    // 4. Pinch engage distance
    let pinchEngage = DEFAULT_CALIBRATION_PROFILE.pinchEngageDist;
    if (this.collectedSamples.pinch.length > 0) {
      const avg =
        this.collectedSamples.pinch.reduce((a, b) => a + b, 0) / this.collectedSamples.pinch.length;
      pinchEngage = Math.max(0.24, Math.min(0.35, avg + 0.06));
    }
    const pinchRelease = pinchEngage + 0.17;

    const profile: HandCalibrationProfile = {
      isCalibrated: true,
      extendedRatio: Number(extRatio.toFixed(2)),
      curledRatio: Number(curlRatio.toFixed(2)),
      spidermanInwardDist: Number(spInward.toFixed(2)),
      spidermanOutwardDist: Number(spOutward.toFixed(2)),
      pinchEngageDist: Number(pinchEngage.toFixed(2)),
      pinchReleaseDist: Number(pinchRelease.toFixed(2)),
      calibratedAt: Date.now()
    };

    saveCalibrationProfile(profile);
    return profile;
  }
}

export const globalCalibrationSession = new CalibrationSession();
