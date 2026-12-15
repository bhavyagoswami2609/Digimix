import { POSE_CONFIG } from '../config.ts';
import { NormalizedLandmark } from './landmarks.ts';

export type PinchFingerKey = 'index' | 'middle' | 'ring' | 'pinky';

export interface HandCalibrationProfile {
  isCalibrated: boolean;
  extendedRatio: number;
  curledRatio: number;
  thumbsUpElevationRatio: number;
  thumbsUpExtensionRatio: number;
  spidermanInwardDist: number;
  spidermanOutwardDist: number;
  spidermanInwardLat: number;
  spidermanOutwardLat: number;
  pinchEngageDist: number;
  pinchReleaseDist: number;
  pinchEngageByFinger?: {
    index: number;
    middle: number;
    ring: number;
    pinky: number;
  };
  shakaThumbDist?: number;
  calibratedAt?: number;
}

export const DEFAULT_CALIBRATION_PROFILE: HandCalibrationProfile = {
  isCalibrated: false,
  extendedRatio: POSE_CONFIG.FINGER_EXTENDED_RATIO, // 1.6
  curledRatio: POSE_CONFIG.FINGER_CURLED_RATIO,     // 1.3
  thumbsUpElevationRatio: POSE_CONFIG.THUMBS_UP_ELEVATION_RATIO, // 0.55
  thumbsUpExtensionRatio: POSE_CONFIG.THUMBS_UP_EXTENSION_RATIO, // 0.65
  spidermanInwardDist: POSE_CONFIG.SPIDERMAN_INWARD_DIST,       // 0.58
  spidermanOutwardDist: POSE_CONFIG.SPIDERMAN_OUTWARD_DIST,     // 0.70
  spidermanInwardLat: POSE_CONFIG.SPIDERMAN_INWARD_LAT,         // 0.06
  spidermanOutwardLat: POSE_CONFIG.SPIDERMAN_OUTWARD_LAT,       // 0.22
  pinchEngageDist: POSE_CONFIG.PINCH_ENGAGE_DISTANCE,           // 0.25
  pinchReleaseDist: POSE_CONFIG.PINCH_RELEASE_DISTANCE,         // 0.45
  pinchEngageByFinger: {
    index: POSE_CONFIG.PINCH_ENGAGE_DISTANCE,
    middle: POSE_CONFIG.PINCH_ENGAGE_DISTANCE,
    ring: POSE_CONFIG.PINCH_ENGAGE_DISTANCE,
    pinky: POSE_CONFIG.PINCH_ENGAGE_DISTANCE
  },
  shakaThumbDist: POSE_CONFIG.SHAKA_THUMB_DIST
};

const STORAGE_KEY = 'deckhand_hand_calibration_v1';

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function finiteNumber(val: unknown, fallback: number): number {
  return typeof val === 'number' && Number.isFinite(val) ? val : fallback;
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

/**
 * Safely merges partial or v1 calibration data over DEFAULT_CALIBRATION_PROFILE,
 * rejecting invalid values and enforcing geometric deadband invariants.
 */
export function sanitizeCalibrationProfile(
  raw: unknown,
  forceCalibrated = false
): HandCalibrationProfile {
  if (!isPlainObject(raw)) {
    return {
      ...DEFAULT_CALIBRATION_PROFILE,
      pinchEngageByFinger: { ...DEFAULT_CALIBRATION_PROFILE.pinchEngageByFinger! },
      isCalibrated: false
    };
  }

  let extendedRatio = clamp(
    finiteNumber(raw.extendedRatio, DEFAULT_CALIBRATION_PROFILE.extendedRatio),
    1.30,
    2.20
  );
  let curledRatio = clamp(
    finiteNumber(raw.curledRatio, DEFAULT_CALIBRATION_PROFILE.curledRatio),
    0.85,
    1.60
  );
  if (curledRatio > extendedRatio - 0.15) {
    curledRatio = Number((extendedRatio - 0.15).toFixed(2));
  }

  const thumbsUpElevationRatio = clamp(
    finiteNumber(raw.thumbsUpElevationRatio, DEFAULT_CALIBRATION_PROFILE.thumbsUpElevationRatio),
    0.25,
    0.90
  );
  const thumbsUpExtensionRatio = clamp(
    finiteNumber(raw.thumbsUpExtensionRatio, DEFAULT_CALIBRATION_PROFILE.thumbsUpExtensionRatio),
    0.30,
    1.10
  );

  const spidermanInwardDist = clamp(
    finiteNumber(raw.spidermanInwardDist, DEFAULT_CALIBRATION_PROFILE.spidermanInwardDist),
    0.30,
    0.75
  );
  let spidermanOutwardDist = clamp(
    finiteNumber(raw.spidermanOutwardDist, DEFAULT_CALIBRATION_PROFILE.spidermanOutwardDist),
    0.45,
    1.10
  );
  if (spidermanOutwardDist < spidermanInwardDist + 0.10) {
    spidermanOutwardDist = Number((spidermanInwardDist + 0.10).toFixed(2));
  }

  const spidermanInwardLat = clamp(
    finiteNumber(raw.spidermanInwardLat, DEFAULT_CALIBRATION_PROFILE.spidermanInwardLat),
    -0.20,
    0.20
  );
  let spidermanOutwardLat = clamp(
    finiteNumber(raw.spidermanOutwardLat, DEFAULT_CALIBRATION_PROFILE.spidermanOutwardLat),
    0.05,
    0.60
  );
  if (spidermanOutwardLat < spidermanInwardLat + 0.08) {
    spidermanOutwardLat = Number((spidermanInwardLat + 0.08).toFixed(2));
  }

  const pinchEngageDist = clamp(
    finiteNumber(raw.pinchEngageDist, DEFAULT_CALIBRATION_PROFILE.pinchEngageDist),
    0.15,
    0.40
  );

  const rawByFinger = isPlainObject(raw.pinchEngageByFinger) ? raw.pinchEngageByFinger : null;
  const pinchEngageByFinger = {
    index: clamp(finiteNumber(rawByFinger?.index, pinchEngageDist), 0.15, 0.40),
    middle: clamp(finiteNumber(rawByFinger?.middle, pinchEngageDist), 0.15, 0.40),
    ring: clamp(finiteNumber(rawByFinger?.ring, pinchEngageDist), 0.15, 0.40),
    pinky: clamp(finiteNumber(rawByFinger?.pinky, pinchEngageDist), 0.15, 0.40)
  };

  const maxFingerEngage = Math.max(
    pinchEngageDist,
    pinchEngageByFinger.index,
    pinchEngageByFinger.middle,
    pinchEngageByFinger.ring,
    pinchEngageByFinger.pinky
  );
  const pinchReleaseDist = clamp(
    finiteNumber(raw.pinchReleaseDist, DEFAULT_CALIBRATION_PROFILE.pinchReleaseDist),
    Math.max(0.30, maxFingerEngage + 0.14),
    0.65
  );

  const shakaThumbDist = clamp(
    finiteNumber(raw.shakaThumbDist, DEFAULT_CALIBRATION_PROFILE.shakaThumbDist ?? POSE_CONFIG.SHAKA_THUMB_DIST),
    0.40,
    0.85
  );

  const hasKnownNumeric =
    typeof raw.extendedRatio === 'number' ||
    typeof raw.curledRatio === 'number' ||
    typeof raw.thumbsUpElevationRatio === 'number' ||
    typeof raw.spidermanInwardDist === 'number' ||
    typeof raw.spidermanOutwardDist === 'number' ||
    typeof raw.pinchEngageDist === 'number';

  const isCalibrated = forceCalibrated
    ? true
    : raw.isCalibrated === true || (raw.isCalibrated !== false && hasKnownNumeric);

  const calibratedAt =
    typeof raw.calibratedAt === 'number' && Number.isFinite(raw.calibratedAt)
      ? raw.calibratedAt
      : undefined;

  return {
    isCalibrated,
    extendedRatio,
    curledRatio,
    thumbsUpElevationRatio,
    thumbsUpExtensionRatio,
    spidermanInwardDist,
    spidermanOutwardDist,
    spidermanInwardLat,
    spidermanOutwardLat,
    pinchEngageDist,
    pinchReleaseDist,
    pinchEngageByFinger,
    shakaThumbDist,
    ...(calibratedAt !== undefined ? { calibratedAt } : {})
  };
}

let activeProfile: HandCalibrationProfile = {
  ...DEFAULT_CALIBRATION_PROFILE,
  pinchEngageByFinger: { ...DEFAULT_CALIBRATION_PROFILE.pinchEngageByFinger! }
};

export function loadCalibrationProfile(): HandCalibrationProfile {
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed: unknown = JSON.parse(raw);
        if (isPlainObject(parsed)) {
          const sanitized = sanitizeCalibrationProfile(parsed, false);
          if (sanitized.isCalibrated) {
            activeProfile = sanitized;
            return activeProfile;
          }
        }
      }
    }
  } catch {
    // Ignore storage/parse errors and fall back cleanly
  }
  activeProfile = {
    ...DEFAULT_CALIBRATION_PROFILE,
    pinchEngageByFinger: { ...DEFAULT_CALIBRATION_PROFILE.pinchEngageByFinger! },
    isCalibrated: false
  };
  return activeProfile;
}

export function saveCalibrationProfile(profile: Partial<HandCalibrationProfile>): void {
  const sanitized = sanitizeCalibrationProfile(profile, true);
  activeProfile = {
    ...sanitized,
    isCalibrated: true,
    calibratedAt: Date.now()
  };
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(activeProfile));
    }
  } catch {
    // Ignore storage errors
  }
}

export function resetCalibrationProfile(): void {
  activeProfile = {
    ...DEFAULT_CALIBRATION_PROFILE,
    pinchEngageByFinger: { ...DEFAULT_CALIBRATION_PROFILE.pinchEngageByFinger! },
    isCalibrated: false
  };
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
  if (
    !wrist ||
    !midMcp ||
    !Number.isFinite(wrist.x) ||
    !Number.isFinite(wrist.y) ||
    !Number.isFinite(midMcp.x) ||
    !Number.isFinite(midMcp.y)
  ) {
    return null;
  }

  const dx = midMcp.x - wrist.x;
  const dy = midMcp.y - wrist.y;
  const s = Math.hypot(dx, dy);
  if (!Number.isFinite(s) || s <= 0.001) return null;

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
  | 'thumbs_up'
  | 'spiderman_inward'
  | 'spiderman_outward'
  | 'pinch_index'
  | 'pinch_middle'
  | 'pinch_ring'
  | 'pinch_pinky'
  | 'shaka'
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
    instruction: 'Make a natural closed fist with thumb tucked down.',
    hint: 'Locks in your curled finger ratio so relaxed hands are never misread.',
    icon: '✊'
  },
  {
    id: 'thumbs_up',
    title: 'Thumbs Up',
    instruction: 'Curl all four fingers and point your thumb straight up.',
    hint: 'Calibrates zero-latency Play / Pause detection.',
    icon: '👍'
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
    hint: 'Calibrates Volume / Crossfader pinch distance.',
    icon: ''
  },
  {
    id: 'pinch_middle',
    title: 'Middle Pinch',
    instruction: 'Touch your thumb tip to your middle fingertip with others open.',
    hint: 'Calibrates Bass EQ pinch distance.',
    icon: ''
  },
  {
    id: 'pinch_ring',
    title: 'Ring Pinch',
    instruction: 'Touch your thumb tip to your ring fingertip with others open.',
    hint: 'Calibrates Mid EQ pinch distance.',
    icon: ''
  },
  {
    id: 'pinch_pinky',
    title: 'Pinky Pinch',
    instruction: 'Touch your thumb tip to your pinky fingertip with others open.',
    hint: 'Calibrates Treble EQ pinch distance.',
    icon: ''
  },
  {
    id: 'shaka',
    title: 'Shaka (Loop)',
    instruction: 'Make a fist with your thumb and pinky extended wide.',
    hint: 'Calibrates Loop In / Out / Hold Exit.',
    icon: '🤙'
  }
];

export interface CalibrationTelemetry {
  scale: number;
  fingerRatios: { index: number; middle: number; ring: number; pinky: number };
  pinchDistances: { index: number; middle: number; ring: number; pinky: number };
  thumbElevationRatio: number;
  thumbExtensionRatio: number;
  thumbLateral: number;
  thumbMidBaseDist: number;
  palmAngleDeg: number;
}

export interface CalibrationFrameResult {
  progress: number;
  isStepComplete: boolean;
  isAllDone: boolean;
  feedback: string;
  telemetry: CalibrationTelemetry | null;
  stepId: CalibrationStepId;
}

export interface CalibrationSample {
  openRatios?: number[];
  fistRatios?: number[];
  thumbsUp?: { elevation: number; extension: number };
  spidermanInward?: { dist: number; lat: number };
  spidermanOutward?: { dist: number; lat: number };
  pinchDist?: number;
}

function computeTelemetryWithMeta(
  landmarks: NormalizedLandmark[],
  videoWidth = 640,
  videoHeight = 360
): { telemetry: CalibrationTelemetry; kLen: number } | null {
  if (
    !landmarks ||
    landmarks.length < 21 ||
    !Number.isFinite(videoWidth) ||
    !Number.isFinite(videoHeight) ||
    videoWidth <= 0 ||
    videoHeight <= 0
  ) {
    return null;
  }

  for (let i = 0; i < 21; i++) {
    const lm = landmarks[i];
    if (!lm || !Number.isFinite(lm.x) || !Number.isFinite(lm.y)) {
      return null;
    }
  }

  const wx = (1 - landmarks[0].x) * videoWidth;
  const wy = landmarks[0].y * videoHeight;
  const mx = (1 - landmarks[9].x) * videoWidth;
  const my = landmarks[9].y * videoHeight;

  const s = Math.hypot(wx - mx, wy - my);
  if (!Number.isFinite(s) || s <= 10) {
    return null;
  }

  const ratioFor = (baseIdx: number, tipIdx: number): number => {
    const bx = (1 - landmarks[baseIdx].x) * videoWidth;
    const by = landmarks[baseIdx].y * videoHeight;
    const tx = (1 - landmarks[tipIdx].x) * videoWidth;
    const ty = landmarks[tipIdx].y * videoHeight;
    const dBase = Math.hypot(wx - bx, wy - by);
    const dTip = Math.hypot(wx - tx, wy - ty);
    return dBase > 0 ? dTip / dBase : 0;
  };

  const tTipX = (1 - landmarks[4].x) * videoWidth;
  const tTipY = landmarks[4].y * videoHeight;
  const tMcpX = (1 - landmarks[2].x) * videoWidth;
  const tMcpY = landmarks[2].y * videoHeight;

  const distThumbTo = (tipIdx: number): number => {
    const tx = (1 - landmarks[tipIdx].x) * videoWidth;
    const ty = landmarks[tipIdx].y * videoHeight;
    return Math.hypot(tTipX - tx, tTipY - ty) / s;
  };

  const idxBaseX = (1 - landmarks[5].x) * videoWidth;
  const idxBaseY = landmarks[5].y * videoHeight;
  const pkyBaseX = (1 - landmarks[17].x) * videoWidth;
  const pkyBaseY = landmarks[17].y * videoHeight;

  const kx = idxBaseX - pkyBaseX;
  const ky = idxBaseY - pkyBaseY;
  const kLen = Math.hypot(kx, ky);
  if (!Number.isFinite(kLen)) {
    return null;
  }
  const thumbLateral =
    kLen > 10
      ? ((tTipX - idxBaseX) * (kx / kLen) + (tTipY - idxBaseY) * (ky / kLen)) / s
      : 0;

  const thumbElevationRatio = (tMcpY - tTipY) / s;
  const thumbExtensionRatio = Math.hypot(tTipX - tMcpX, tTipY - tMcpY) / s;
  const thumbMidBaseDist = Math.hypot(tTipX - mx, tTipY - my) / s;
  const palmAngleDeg = Math.atan2(mx - wx, -(my - wy)) * (180 / Math.PI);

  return {
    kLen,
    telemetry: {
      scale: s,
      fingerRatios: {
        index: ratioFor(5, 8),
        middle: ratioFor(9, 12),
        ring: ratioFor(13, 16),
        pinky: ratioFor(17, 20)
      },
      pinchDistances: {
        index: distThumbTo(8),
        middle: distThumbTo(12),
        ring: distThumbTo(16),
        pinky: distThumbTo(20)
      },
      thumbElevationRatio,
      thumbExtensionRatio,
      thumbLateral,
      thumbMidBaseDist,
      palmAngleDeg
    }
  };
}

/**
 * Pure helper computing scale-normalized geometric telemetry for calibration UI & gating.
 */
export function computeCalibrationTelemetry(
  landmarks: NormalizedLandmark[],
  videoWidth = 640,
  videoHeight = 360
): CalibrationTelemetry | null {
  const res = computeTelemetryWithMeta(landmarks, videoWidth, videoHeight);
  return res ? res.telemetry : null;
}

const FINGER_KEYS: PinchFingerKey[] = ['index', 'middle', 'ring', 'pinky'];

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
    thumbsUp: Array<{ elevation: number; extension: number }>;
    spidermanInward: Array<{ dist: number; lat: number }>;
    spidermanOutward: Array<{ dist: number; lat: number }>;
    pinchByFinger: Record<PinchFingerKey, number[]>;
    shaka: number[];
  } = {
    openR: [],
    fistR: [],
    thumbsUp: [],
    spidermanInward: [],
    spidermanOutward: [],
    pinchByFinger: {
      index: [],
      middle: [],
      ring: [],
      pinky: []
    },
    shaka: []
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
      thumbsUp: [],
      spidermanInward: [],
      spidermanOutward: [],
      pinchByFinger: {
        index: [],
        middle: [],
        ring: [],
        pinky: []
      },
      shaka: []
    };
  }

  /**
   * Process a frame during calibration.
   * Returns current progress (0..1), telemetry, stepId, and actionable coaching feedback.
   */
  processFrame(
    landmarks: NormalizedLandmark[],
    now: number,
    videoWidth = 640,
    videoHeight = 360
  ): CalibrationFrameResult {
    const currentStep = this.getCurrentStep();
    if (!currentStep) {
      return {
        progress: 1.0,
        isStepComplete: true,
        isAllDone: true,
        feedback: 'Calibration complete!',
        telemetry: computeCalibrationTelemetry(landmarks, videoWidth, videoHeight),
        stepId: 'done'
      };
    }

    if (now < this.stepCooldownUntil) {
      return {
        progress: 1.0,
        isStepComplete: true,
        isAllDone: false,
        feedback: 'Next sign...',
        telemetry: computeCalibrationTelemetry(landmarks, videoWidth, videoHeight),
        stepId: currentStep.id
      };
    }

    if (!landmarks || landmarks.length < 21) {
      return {
        progress: Math.min(1.0, this.sampleCount / this.requiredSamples),
        isStepComplete: false,
        isAllDone: false,
        feedback: 'Show hand to camera',
        telemetry: null,
        stepId: currentStep.id
      };
    }

    const meta = computeTelemetryWithMeta(landmarks, videoWidth, videoHeight);
    if (!meta) {
      return {
        progress: Math.min(1.0, this.sampleCount / this.requiredSamples),
        isStepComplete: false,
        isAllDone: false,
        feedback: 'Move hand closer',
        telemetry: null,
        stepId: currentStep.id
      };
    }

    const { telemetry, kLen } = meta;
    const { fingerRatios, pinchDistances, thumbElevationRatio, thumbExtensionRatio, thumbLateral, thumbMidBaseDist } = telemetry;

    let accepted = false;
    let coaching = '';

    switch (currentStep.id) {
      case 'open': {
        const ratios = [fingerRatios.index, fingerRatios.middle, fingerRatios.ring, fingerRatios.pinky];
        const minPinch = Math.min(
          pinchDistances.index,
          pinchDistances.middle,
          pinchDistances.ring,
          pinchDistances.pinky
        );
        if (ratios.some((r) => r <= 1.38)) {
          coaching = 'Spread and extend all four fingers wide';
        } else if (minPinch < 0.35) {
          coaching = 'Open your thumb away from your fingertips';
        } else {
          this.collectedSamples.openR.push(ratios);
          accepted = true;
        }
        break;
      }
      case 'fist': {
        const ratios = [fingerRatios.index, fingerRatios.middle, fingerRatios.ring, fingerRatios.pinky];
        if (ratios.some((r) => r >= 1.38)) {
          coaching = 'Curl all four fingers into a closed fist';
        } else if (thumbElevationRatio >= 0.30) {
          coaching = 'Tuck your thumb down across your fist';
        } else {
          this.collectedSamples.fistR.push(ratios);
          accepted = true;
        }
        break;
      }
      case 'thumbs_up': {
        const ratios = [fingerRatios.index, fingerRatios.middle, fingerRatios.ring, fingerRatios.pinky];
        if (ratios.some((r) => r >= 1.38)) {
          coaching = 'Curl all four fingers tightly into a fist';
        } else if (thumbExtensionRatio <= 0.45) {
          coaching = 'Extend your thumb clearly outward';
        } else if (
          thumbElevationRatio <= 0.40 ||
          thumbElevationRatio / thumbExtensionRatio < 0.60 ||
          thumbMidBaseDist < 0.40
        ) {
          coaching = 'Point your thumb straight up';
        } else {
          this.collectedSamples.thumbsUp.push({
            elevation: thumbElevationRatio,
            extension: thumbExtensionRatio
          });
          accepted = true;
        }
        break;
      }
      case 'spiderman_inward': {
        if (fingerRatios.index <= 1.38 || fingerRatios.pinky <= 1.38) {
          coaching = 'Extend your index and pinky fingers';
        } else if (fingerRatios.middle >= 1.38 || fingerRatios.ring >= 1.38) {
          coaching = 'Curl your middle and ring fingers down';
        } else if (thumbMidBaseDist >= 0.68 || (kLen > 10 && thumbLateral > 0.12)) {
          coaching = 'Fold your thumb inward across your palm';
        } else {
          this.collectedSamples.spidermanInward.push({
            dist: thumbMidBaseDist,
            lat: kLen > 10 ? thumbLateral : DEFAULT_CALIBRATION_PROFILE.spidermanInwardLat
          });
          accepted = true;
        }
        break;
      }
      case 'spiderman_outward': {
        if (fingerRatios.index <= 1.38 || fingerRatios.pinky <= 1.38) {
          coaching = 'Extend your index and pinky fingers';
        } else if (fingerRatios.middle >= 1.38 || fingerRatios.ring >= 1.38) {
          coaching = 'Curl your middle and ring fingers down';
        } else if (thumbMidBaseDist <= 0.55 || (kLen > 10 && thumbLateral < 0.14)) {
          coaching = 'Stick your thumb straight out to the side';
        } else {
          this.collectedSamples.spidermanOutward.push({
            dist: thumbMidBaseDist,
            lat: kLen > 10 ? thumbLateral : DEFAULT_CALIBRATION_PROFILE.spidermanOutwardLat
          });
          accepted = true;
        }
        break;
      }
      case 'pinch_index':
      case 'pinch_middle':
      case 'pinch_ring':
      case 'pinch_pinky': {
        const target = currentStep.id.replace('pinch_', '') as PinchFingerKey;
        const others = FINGER_KEYS.filter((k) => k !== target);
        const nonCurledOthers = others.filter((f) => fingerRatios[f] >= 1.35).length;
        const extendedOthers = others.filter((f) => fingerRatios[f] >= 1.48).length;
        const minOtherD = Math.min(...others.map((f) => pinchDistances[f]));
        const targetD = pinchDistances[target];

        if (nonCurledOthers < 2 || extendedOthers < 2) {
          coaching = 'Keep your non-pinched fingers open and extended';
        } else if (minOtherD - targetD < 0.12 || minOtherD <= 0.28) {
          coaching = `Touch your thumb only to your ${target} fingertip`;
        } else if (targetD >= 0.36) {
          coaching = `Bring your thumb and ${target} fingertip closer`;
        } else {
          this.collectedSamples.pinchByFinger[target].push(targetD);
          accepted = true;
        }
        break;
      }
      case 'shaka': {
        if (fingerRatios.pinky <= 1.34) {
          coaching = 'Extend your pinky finger straight out';
        } else if (
          fingerRatios.index >= 1.38 ||
          fingerRatios.middle >= 1.38 ||
          fingerRatios.ring >= 1.38
        ) {
          coaching = 'Curl index, middle, and ring fingers into your palm';
        } else if (thumbMidBaseDist < 0.38 && thumbExtensionRatio < 0.36) {
          coaching = 'Extend your thumb wide away from your palm';
        } else {
          this.collectedSamples.shaka.push(Math.max(thumbMidBaseDist, thumbExtensionRatio));
          accepted = true;
        }
        break;
      }
    }

    if (accepted) {
      this.sampleCount++;
    }

    const progress = Math.min(1.0, this.sampleCount / this.requiredSamples);

    if (this.sampleCount >= this.requiredSamples) {
      this.sampleCount = 0;
      this.stepIndex++;
      this.stepCooldownUntil = now + 400; // 400ms pause before next step

      const nextStepId = this.getCurrentStep()?.id ?? 'done';
      if (this.isComplete()) {
        this.computeAndApplyProfile();
        return {
          progress: 1.0,
          isStepComplete: true,
          isAllDone: true,
          feedback: 'Ratios locked in!',
          telemetry,
          stepId: nextStepId
        };
      }

      return {
        progress: 1.0,
        isStepComplete: true,
        isAllDone: false,
        feedback: 'Great! Next step...',
        telemetry,
        stepId: nextStepId
      };
    }

    return {
      progress,
      isStepComplete: false,
      isAllDone: false,
      feedback: accepted ? `Hold steady: ${Math.round(progress * 100)}%` : coaching,
      telemetry,
      stepId: currentStep.id
    };
  }

  private computeAndApplyProfile(): HandCalibrationProfile {
    // 1. Extended & Curled ratios
    let extRatio = DEFAULT_CALIBRATION_PROFILE.extendedRatio;
    if (this.collectedSamples.openR.length > 0) {
      const allR = this.collectedSamples.openR.flat();
      const avg = allR.reduce((a, b) => a + b, 0) / allR.length;
      extRatio = clamp(avg * 0.86, 1.42, 1.72);
    }

    let curlRatio = DEFAULT_CALIBRATION_PROFILE.curledRatio;
    if (this.collectedSamples.fistR.length > 0) {
      const allR = this.collectedSamples.fistR.flat();
      const avg = allR.reduce((a, b) => a + b, 0) / allR.length;
      curlRatio = clamp(avg * 1.14, 1.12, 1.38);
    }
    if (curlRatio > extRatio - 0.15) {
      curlRatio = extRatio - 0.20;
    }

    // 2. Thumbs Up elevation & extension ratios
    let thumbsUpElev = DEFAULT_CALIBRATION_PROFILE.thumbsUpElevationRatio;
    let thumbsUpExt = DEFAULT_CALIBRATION_PROFILE.thumbsUpExtensionRatio;
    if (this.collectedSamples.thumbsUp.length > 0) {
      const n = this.collectedSamples.thumbsUp.length;
      const meanElev = this.collectedSamples.thumbsUp.reduce((a, b) => a + b.elevation, 0) / n;
      const meanExt = this.collectedSamples.thumbsUp.reduce((a, b) => a + b.extension, 0) / n;
      thumbsUpElev = clamp(meanElev * 0.65, 0.32, 0.58);
      thumbsUpExt = clamp(meanExt * 0.65, 0.38, 0.68);
    }

    // 3. Spider-Man inward vs outward (distance & lateral projection)
    let spInwardDist = DEFAULT_CALIBRATION_PROFILE.spidermanInwardDist;
    let spInwardLat = DEFAULT_CALIBRATION_PROFILE.spidermanInwardLat;
    if (this.collectedSamples.spidermanInward.length > 0) {
      const n = this.collectedSamples.spidermanInward.length;
      const avgDist = this.collectedSamples.spidermanInward.reduce((a, b) => a + b.dist, 0) / n;
      const avgLat = this.collectedSamples.spidermanInward.reduce((a, b) => a + b.lat, 0) / n;
      spInwardDist = clamp(avgDist + 0.05, 0.45, 0.64);
      spInwardLat = clamp(avgLat + 0.08, 0.02, 0.12);
    }

    let spOutwardDist = DEFAULT_CALIBRATION_PROFILE.spidermanOutwardDist;
    let spOutwardLat = DEFAULT_CALIBRATION_PROFILE.spidermanOutwardLat;
    if (this.collectedSamples.spidermanOutward.length > 0) {
      const n = this.collectedSamples.spidermanOutward.length;
      const avgDist = this.collectedSamples.spidermanOutward.reduce((a, b) => a + b.dist, 0) / n;
      const avgLat = this.collectedSamples.spidermanOutward.reduce((a, b) => a + b.lat, 0) / n;
      spOutwardDist = clamp(avgDist - 0.05, 0.62, 0.85);
      spOutwardLat = clamp(avgLat - 0.06, 0.15, 0.35);
    }

    if (spOutwardDist < spInwardDist + 0.10) {
      spOutwardDist = spInwardDist + 0.12;
    }
    if (spOutwardLat < spInwardLat + 0.08) {
      spOutwardLat = spInwardLat + 0.10;
    }

    // 4. Per-finger pinch engage & release distances
    const pinchEngageByFinger: Record<PinchFingerKey, number> = {
      index: DEFAULT_CALIBRATION_PROFILE.pinchEngageDist,
      middle: DEFAULT_CALIBRATION_PROFILE.pinchEngageDist,
      ring: DEFAULT_CALIBRATION_PROFILE.pinchEngageDist,
      pinky: DEFAULT_CALIBRATION_PROFILE.pinchEngageDist
    };

    const calibratedEngages: number[] = [];
    for (const f of FINGER_KEYS) {
      const samples = this.collectedSamples.pinchByFinger[f];
      if (samples.length > 0) {
        const avg = samples.reduce((a, b) => a + b, 0) / samples.length;
        const val = Number(clamp(avg + 0.08, 0.20, 0.36).toFixed(2));
        pinchEngageByFinger[f] = val;
        calibratedEngages.push(val);
      }
    }

    const pinchEngage =
      calibratedEngages.length > 0
        ? calibratedEngages.reduce((a, b) => a + b, 0) / calibratedEngages.length
        : DEFAULT_CALIBRATION_PROFILE.pinchEngageDist;
    const maxFingerEngage = Math.max(pinchEngage, ...Object.values(pinchEngageByFinger));
    const pinchRelease = Math.max(pinchEngage + 0.17, maxFingerEngage + 0.14);

    let shakaThumbDist = DEFAULT_CALIBRATION_PROFILE.shakaThumbDist ?? POSE_CONFIG.SHAKA_THUMB_DIST;
    if (this.collectedSamples.shaka.length > 0) {
      const avg = this.collectedSamples.shaka.reduce((a, b) => a + b, 0) / this.collectedSamples.shaka.length;
      shakaThumbDist = clamp(avg * 0.72, 0.44, 0.78);
    }

    const profile: HandCalibrationProfile = {
      isCalibrated: true,
      extendedRatio: Number(extRatio.toFixed(2)),
      curledRatio: Number(curlRatio.toFixed(2)),
      thumbsUpElevationRatio: Number(thumbsUpElev.toFixed(2)),
      thumbsUpExtensionRatio: Number(thumbsUpExt.toFixed(2)),
      spidermanInwardDist: Number(spInwardDist.toFixed(2)),
      spidermanOutwardDist: Number(spOutwardDist.toFixed(2)),
      spidermanInwardLat: Number(spInwardLat.toFixed(2)),
      spidermanOutwardLat: Number(spOutwardLat.toFixed(2)),
      pinchEngageDist: Number(pinchEngage.toFixed(2)),
      pinchReleaseDist: Number(pinchRelease.toFixed(2)),
      pinchEngageByFinger,
      shakaThumbDist: Number(shakaThumbDist.toFixed(2)),
      calibratedAt: Date.now()
    };

    saveCalibrationProfile(profile);
    return getActiveCalibrationProfile();
  }
}

export const globalCalibrationSession = new CalibrationSession();
