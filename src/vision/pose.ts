import { POSE_CONFIG } from '../config.ts';
import { NormalizedLandmark } from './landmarks.ts';
import { getActiveCalibrationProfile } from './calibration.ts';

export type DetectedPoseName =
  | 'thumbs_up'
  | 'fist'
  | 'spiderman_inward'
  | 'spiderman_outward'
  | 'rotate_left'
  | 'rotate_right'
  | 'point'
  | 'peace'
  | 'pinch_index'
  | 'pinch_middle'
  | 'pinch_ring'
  | 'pinch_pinky'
  | 'open'
  | 'none';

export interface FingerMetrics {
  r: { index: number; middle: number; ring: number; pinky: number };
  d: { index: number; middle: number; ring: number; pinky: number };
  extended: { index: boolean; middle: boolean; ring: boolean; pinky: boolean };
  curled: { index: boolean; middle: boolean; ring: boolean; pinky: boolean };
  relaxed: { index: boolean; middle: boolean; ring: boolean; pinky: boolean };
}

/**
 * Computes r and d metrics for hand landmarks in pixel units according to Section 6,
 * taking into account user calibration profile when available.
 */
export function computeFingerMetrics(
  landmarks: NormalizedLandmark[],
  videoWidth = 640,
  videoHeight = 360
): FingerMetrics | null {
  if (!landmarks || landmarks.length < 21) return null;

  // Convert to pixel units (mirrored X)
  const pts = landmarks.map((lm) => ({
    x: (1 - lm.x) * videoWidth,
    y: lm.y * videoHeight
  }));

  const wrist = pts[0];
  const midBase = pts[9];
  const s = Math.hypot(wrist.x - midBase.x, wrist.y - midBase.y);
  if (s <= 0) return null;

  const thumbTip = pts[4];
  const profile = getActiveCalibrationProfile();
  const extThreshold = profile.extendedRatio;
  const curlThreshold = profile.curledRatio;

  const fingers = [
    { key: 'index', base: pts[5], tip: pts[8] },
    { key: 'middle', base: pts[9], tip: pts[12] },
    { key: 'ring', base: pts[13], tip: pts[16] },
    { key: 'pinky', base: pts[17], tip: pts[20] }
  ] as const;

  const rObj: Record<string, number> = {};
  const dObj: Record<string, number> = {};
  const extObj: Record<string, boolean> = {};
  const curlObj: Record<string, boolean> = {};
  const relObj: Record<string, boolean> = {};

  for (const f of fingers) {
    const distTip = Math.hypot(wrist.x - f.tip.x, wrist.y - f.tip.y);
    const distBase = Math.hypot(wrist.x - f.base.x, wrist.y - f.base.y);
    const r = distBase > 0 ? distTip / distBase : 0;
    const d = Math.hypot(thumbTip.x - f.tip.x, thumbTip.y - f.tip.y) / s;

    rObj[f.key] = r;
    dObj[f.key] = d;
    const isExt = r > extThreshold;
    const isCurl = r < curlThreshold;
    extObj[f.key] = isExt;
    curlObj[f.key] = isCurl;
    relObj[f.key] = !isExt && !isCurl;
  }

  return {
    r: rObj as FingerMetrics['r'],
    d: dObj as FingerMetrics['d'],
    extended: extObj as FingerMetrics['extended'],
    curled: curlObj as FingerMetrics['curled'],
    relaxed: relObj as FingerMetrics['relaxed']
  };
}

/**
 * Classifies a single frame pose with strict holistic hand shape validation,
 * preventing false positives on closed/clumped hands, resting/relaxed fingers,
 * and cleanly separating Spider-Man Inward vs Outward with a deadband.
 */
export function classifyInstantPose(
  landmarks: NormalizedLandmark[],
  currentEngagedPinch: 'pinch_index' | 'pinch_middle' | 'pinch_ring' | 'pinch_pinky' | null = null,
  videoWidth = 640,
  videoHeight = 360
): DetectedPoseName {
  const metrics = computeFingerMetrics(landmarks, videoWidth, videoHeight);
  if (!metrics) return 'none';

  const { extended, curled, d } = metrics;
  const profile = getActiveCalibrationProfile();

  // Convert landmarks to pixel coords for geometric calculations
  const pts = landmarks.map((lm) => ({
    x: (1 - lm.x) * videoWidth,
    y: lm.y * videoHeight
  }));
  const wrist = pts[0];
  const midBase = pts[9];
  const s = Math.hypot(wrist.x - midBase.x, wrist.y - midBase.y);

  const allFourCurled = curled.index && curled.middle && curled.ring && curled.pinky;
  const allFourExtended = extended.index && extended.middle && extended.ring && extended.pinky;

  // 1. Thumbs up:
  // All four fingers strictly curled, and thumb tip is elevated above landmark 2 by > 0.3 * s
  const thumbTip = pts[4];
  const thumbJoint2 = pts[2];
  const thumbIsAbove = thumbJoint2.y - thumbTip.y > 0.3 * s;

  if (allFourCurled && thumbIsAbove) {
    return 'thumbs_up';
  }

  // 2. Fist:
  // All four fingers strictly curled and not thumbs up
  if (allFourCurled) {
    return 'fist';
  }

  // 3. Spider-Man signs (Hot Cue):
  // Index and pinky strictly extended, middle and ring strictly curled.
  // Neither middle nor ring may be in a relaxed/half-bent state!
  if (extended.index && extended.pinky && curled.middle && curled.ring) {
    // Distance from thumb tip to middle MCP (9) in hand scale units
    const distThumbToMidBase = Math.hypot(thumbTip.x - midBase.x, thumbTip.y - midBase.y) / s;

    // Vector along knuckle line from pinky knuckle (17) to index knuckle (5).
    // Points toward thumb-side of hand regardless of left/right hand or 2D tilt.
    const indexKnuckle = pts[5];
    const pinkyKnuckle = pts[17];
    const kx = indexKnuckle.x - pinkyKnuckle.x;
    const ky = indexKnuckle.y - pinkyKnuckle.y;
    const kLen = Math.hypot(kx, ky);

    let hasKnuckleAxis = false;
    let thumbLateral = 0;
    if (kLen > 10) {
      const uKx = kx / kLen;
      const uKy = ky / kLen;
      const thumbDx = thumbTip.x - indexKnuckle.x;
      const thumbDy = thumbTip.y - indexKnuckle.y;
      thumbLateral = (thumbDx * uKx + thumbDy * uKy) / s;
      hasKnuckleAxis = true;
    }

    // Strict threshold checks using lateral thumb extension + calibrated distance
    // Inward: thumb folded across curled fingers (Rock On sign 🤘 -> Set Hot Cue)
    const thumbIsFoldedAcross = hasKnuckleAxis
      ? (thumbLateral <= 0.08 && distThumbToMidBase <= profile.spidermanInwardDist)
      : (distThumbToMidBase <= profile.spidermanInwardDist);

    // Outward: thumb extended outward to the side (Spider-Man web shooter / ILY sign 🤟 -> Jump Hot Cue)
    const thumbIsSpreadOut = hasKnuckleAxis
      ? (thumbLateral >= 0.18 && distThumbToMidBase >= profile.spidermanOutwardDist)
      : (distThumbToMidBase >= profile.spidermanOutwardDist);

    if (thumbIsFoldedAcross && !thumbIsSpreadOut) {
      return 'spiderman_inward';
    }

    if (thumbIsSpreadOut && !thumbIsFoldedAcross) {
      return 'spiderman_outward';
    }

    // If thumb is in the ambiguous transition zone between inward and outward (deadband),
    // do NOT guess! Return 'none' to avoid misfiring.
    return 'none';
  }

  // 4. Point:
  // Index extended, middle, ring and pinky strictly curled, and d(index) above pinch release.
  if (
    extended.index &&
    curled.middle &&
    curled.ring &&
    curled.pinky &&
    d.index > POSE_CONFIG.PINCH_RELEASE_DISTANCE
  ) {
    return 'point';
  }

  // 5. Peace:
  // Index and middle strictly extended, ring and pinky strictly curled.
  if (extended.index && extended.middle && curled.ring && curled.pinky) {
    return 'peace';
  }

  // 6. Pinch (index, middle, ring, or pinky):
  // Check active pinch retention first
  const engageThreshold = profile.pinchEngageDist || POSE_CONFIG.PINCH_ENGAGE_DISTANCE;
  const releaseThreshold = profile.pinchReleaseDist || POSE_CONFIG.PINCH_RELEASE_DISTANCE;

  if (currentEngagedPinch) {
    const engagedKey = currentEngagedPinch.replace('pinch_', '') as 'index' | 'middle' | 'ring' | 'pinky';
    if (d[engagedKey] <= releaseThreshold) {
      return currentEngagedPinch;
    }
  }

  // Holistic pinch validation:
  // A pinch is formed when the thumb meets ONE fingertip while the hand is OPEN / EXTENDED.
  // If the hand is closed into a fist or semi-closed clump, it must NEVER be classified as a pinch.
  const pinchCandidates = [
    { name: 'pinch_index' as const, key: 'index' as const, d: d.index },
    { name: 'pinch_middle' as const, key: 'middle' as const, d: d.middle },
    { name: 'pinch_ring' as const, key: 'ring' as const, d: d.ring },
    { name: 'pinch_pinky' as const, key: 'pinky' as const, d: d.pinky }
  ];

  pinchCandidates.sort((a, b) => a.d - b.d);
  const nearest = pinchCandidates[0];
  const secondNearest = pinchCandidates[1];

  const satisfiesDistance = nearest.d <= engageThreshold;
  const satisfiesMargin = secondNearest.d - nearest.d >= POSE_CONFIG.PINCH_MARGIN;

  // Holistic hand check for pinch:
  // 1. Hand cannot be a fist or clumped hand (at least 2 fingers must have r > 1.35)
  const nonCurledFingers = pinchCandidates.filter((c) => c.key !== nearest.key && !curled[c.key]);
  const strictlyExtendedOtherFingers = pinchCandidates.filter(
    (c) => c.key !== nearest.key && extended[c.key]
  );

  // In a true pinch, the non-pinched fingers are open/extended (at least 2 not curled, and at least 1 or 2 extended)
  // and the other fingertips must NOT be clustered close to the thumb.
  const otherTipsFarEnough = pinchCandidates
    .filter((c) => c.key !== nearest.key)
    .every((c) => c.d > 0.25);

  const isValidPinch =
    satisfiesDistance &&
    satisfiesMargin &&
    nonCurledFingers.length >= 2 &&
    (strictlyExtendedOtherFingers.length >= 1 || nonCurledFingers.length === 3) &&
    otherTipsFarEnough;

  if (isValidPinch) {
    return nearest.name;
  }

  // 7. Rotate left & Rotate right (only active while paused, transport control)
  // Requires hand to be rotated by at least POSE_CONFIG.ROTATE_THRESHOLD_DEG (e.g. >= 50 deg from vertical)
  // so that an upright or slightly angled palm (0 deg to 45 deg) NEVER triggers track restart or cue jump.
  const palmDx = midBase.x - wrist.x;
  const palmDy = midBase.y - wrist.y;
  // In video coordinate space (-y is upward):
  const palmAngleDeg = Math.atan2(palmDx, -palmDy) * (180 / Math.PI);

  const isRotatedLeft =
    palmAngleDeg <= -POSE_CONFIG.ROTATE_THRESHOLD_DEG &&
    palmAngleDeg >= -135 &&
    (wrist.x - pts[12].x > 0.25 * s || wrist.x - pts[8].x > 0.25 * s || wrist.x - midBase.x > 0.35 * s);

  if (
    isRotatedLeft &&
    !currentEngagedPinch &&
    (!curled.middle || !curled.index || allFourExtended || extended.index)
  ) {
    return 'rotate_left';
  }

  const isRotatedRight =
    palmAngleDeg >= POSE_CONFIG.ROTATE_THRESHOLD_DEG &&
    palmAngleDeg <= 135 &&
    (pts[12].x - wrist.x > 0.25 * s || pts[8].x - wrist.x > 0.25 * s || midBase.x - wrist.x > 0.35 * s);

  if (
    isRotatedRight &&
    !currentEngagedPinch &&
    (!curled.middle || !curled.index || allFourExtended || extended.index)
  ) {
    return 'rotate_right';
  }

  // 8. Open hand:
  // All four fingers strictly extended (no relaxed half-bent fingers)
  if (allFourExtended) {
    return 'open';
  }

  // 9. Relaxed / Neutral hand taking a break:
  // If fingers are bent or in an uncommitted / resting state, return 'none'
  return 'none';
}

/**
 * Debounces pose detection over consecutive frames:
 * Instant triggers confirm cleanly without single-frame glitches.
 */
export class DebouncedPoseDetector {
  private activePose: DetectedPoseName = 'none';
  private candidatePose: DetectedPoseName = 'none';
  private candidateCount = 0;
  private absentCount = 0;

  update(
    landmarks: NormalizedLandmark[],
    currentPinch: 'pinch_index' | 'pinch_middle' | 'pinch_ring' | 'pinch_pinky' | null = null,
    videoWidth = 640,
    videoHeight = 360
  ): DetectedPoseName {
    const raw = classifyInstantPose(landmarks, currentPinch, videoWidth, videoHeight);

    if (raw === this.activePose) {
      this.absentCount = 0;
      this.candidateCount = 0;
      return this.activePose;
    }

    // Hand pose is absent/different from activePose
    if (this.activePose !== 'none') {
      this.absentCount++;
      if (this.absentCount >= POSE_CONFIG.POSE_END_FRAMES) {
        this.activePose = 'none';
        this.absentCount = 0;
      }
    }

    const isInstantTrigger = (
      raw === 'open' ||
      raw === 'rotate_left' ||
      raw === 'rotate_right' ||
      raw === 'spiderman_inward' ||
      raw === 'spiderman_outward' ||
      raw === 'fist' ||
      raw === 'thumbs_up'
    );
    const requiredFrames = isInstantTrigger ? 1 : POSE_CONFIG.POSE_CONFIRM_FRAMES;

    if (raw === this.candidatePose) {
      this.candidateCount++;
      if (this.candidateCount >= requiredFrames) {
        this.activePose = raw;
        this.candidateCount = 0;
        this.absentCount = 0;
      }
    } else {
      this.candidatePose = raw;
      this.candidateCount = 1;
      if (requiredFrames === 1) {
        this.activePose = raw;
        this.candidateCount = 0;
        this.absentCount = 0;
      }
    }

    return this.activePose;
  }

  getActivePose(): DetectedPoseName {
    return this.activePose;
  }

  reset() {
    this.activePose = 'none';
    this.candidatePose = 'none';
    this.candidateCount = 0;
    this.absentCount = 0;
  }
}
