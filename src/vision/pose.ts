import { POSE_CONFIG } from '../config.ts';
import { NormalizedLandmark } from './landmarks.ts';
import { getActiveCalibrationProfile } from './calibration.ts';

export type DetectedPoseName =
  | 'thumbs_up'
  | 'fist'
  | 'spiderman_inward'
  | 'spiderman_outward'
  | 'shaka'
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

export type PinchPoseName = 'pinch_index' | 'pinch_middle' | 'pinch_ring' | 'pinch_pinky';

export interface FingerMetrics {
  r: { index: number; middle: number; ring: number; pinky: number };
  d: { index: number; middle: number; ring: number; pinky: number };
  extended: { index: boolean; middle: boolean; ring: boolean; pinky: boolean };
  curled: { index: boolean; middle: boolean; ring: boolean; pinky: boolean };
  relaxed: { index: boolean; middle: boolean; ring: boolean; pinky: boolean };
}

// Reusable scratch coordinate buffers to avoid per-frame array/object allocations in hot paths.
// Safe because computeFingerMetrics and classifyInstantPose are synchronous and non-reentrant.
const ptX = new Float64Array(21);
const ptY = new Float64Array(21);

function fillPixelCoords(
  landmarks: NormalizedLandmark[],
  videoWidth: number,
  videoHeight: number
): number {
  if (
    !landmarks ||
    landmarks.length < 21 ||
    !Number.isFinite(videoWidth) ||
    !Number.isFinite(videoHeight) ||
    videoWidth <= 0 ||
    videoHeight <= 0
  ) {
    return 0;
  }
  for (let i = 0; i < 21; i++) {
    const lm = landmarks[i];
    if (!lm || !Number.isFinite(lm.x) || !Number.isFinite(lm.y)) {
      return 0;
    }
    ptX[i] = (1 - lm.x) * videoWidth;
    ptY[i] = lm.y * videoHeight;
  }
  const s = Math.hypot(ptX[0] - ptX[9], ptY[0] - ptY[9]);
  return Number.isFinite(s) && s > 0 ? s : 0;
}

function fingerRatioAt(baseIdx: number, tipIdx: number): number {
  const wx = ptX[0];
  const wy = ptY[0];
  const distBase = Math.hypot(wx - ptX[baseIdx], wy - ptY[baseIdx]);
  if (distBase <= 0) return 0;
  const distTip = Math.hypot(wx - ptX[tipIdx], wy - ptY[tipIdx]);
  return distTip / distBase;
}

/**
 * Computes r and d metrics for hand landmarks in pixel units,
 * taking into account user calibration profile when available.
 */
export function computeFingerMetrics(
  landmarks: NormalizedLandmark[],
  videoWidth = 640,
  videoHeight = 360
): FingerMetrics | null {
  const s = fillPixelCoords(landmarks, videoWidth, videoHeight);
  if (s <= 0) return null;

  const thumbX = ptX[4];
  const thumbY = ptY[4];
  const profile = getActiveCalibrationProfile();
  const extThreshold = profile.extendedRatio;
  const curlThreshold = profile.curledRatio;

  const rIndex = fingerRatioAt(5, 8);
  const rMiddle = fingerRatioAt(9, 12);
  const rRing = fingerRatioAt(13, 16);
  const rPinky = fingerRatioAt(17, 20);

  const dIndex = Math.hypot(thumbX - ptX[8], thumbY - ptY[8]) / s;
  const dMiddle = Math.hypot(thumbX - ptX[12], thumbY - ptY[12]) / s;
  const dRing = Math.hypot(thumbX - ptX[16], thumbY - ptY[16]) / s;
  const dPinky = Math.hypot(thumbX - ptX[20], thumbY - ptY[20]) / s;

  const extIndex = rIndex > extThreshold;
  const extMiddle = rMiddle > extThreshold;
  const extRing = rRing > extThreshold;
  const extPinky = rPinky > extThreshold;

  const curlIndex = rIndex < curlThreshold;
  const curlMiddle = rMiddle < curlThreshold;
  const curlRing = rRing < curlThreshold;
  const curlPinky = rPinky < curlThreshold;

  return {
    r: { index: rIndex, middle: rMiddle, ring: rRing, pinky: rPinky },
    d: { index: dIndex, middle: dMiddle, ring: dRing, pinky: dPinky },
    extended: { index: extIndex, middle: extMiddle, ring: extRing, pinky: extPinky },
    curled: { index: curlIndex, middle: curlMiddle, ring: curlRing, pinky: curlPinky },
    relaxed: {
      index: !extIndex && !curlIndex,
      middle: !extMiddle && !curlMiddle,
      ring: !extRing && !curlRing,
      pinky: !extPinky && !curlPinky
    }
  };
}

/**
 * Classifies a single frame pose with strict holistic hand shape validation,
 * preventing false positives on closed/clumped hands, resting/relaxed fingers,
 * and cleanly separating Spider-Man Inward vs Outward with a deadband.
 */
export function classifyInstantPose(
  landmarks: NormalizedLandmark[],
  currentEngagedPinch: PinchPoseName | null = null,
  videoWidth = 640,
  videoHeight = 360
): DetectedPoseName {
  const s = fillPixelCoords(landmarks, videoWidth, videoHeight);
  if (s <= 0) return 'none';

  const profile = getActiveCalibrationProfile();
  const extThreshold = profile.extendedRatio;
  const curlThreshold = profile.curledRatio;

  const wristX = ptX[0];
  const wristY = ptY[0];
  const midBaseX = ptX[9];
  const midBaseY = ptY[9];
  const thumbTipX = ptX[4];
  const thumbTipY = ptY[4];
  const thumbJoint2X = ptX[2];
  const thumbJoint2Y = ptY[2];

  const rIndex = fingerRatioAt(5, 8);
  const rMiddle = fingerRatioAt(9, 12);
  const rRing = fingerRatioAt(13, 16);
  const rPinky = fingerRatioAt(17, 20);

  const dIndex = Math.hypot(thumbTipX - ptX[8], thumbTipY - ptY[8]) / s;
  const dMiddle = Math.hypot(thumbTipX - ptX[12], thumbTipY - ptY[12]) / s;
  const dRing = Math.hypot(thumbTipX - ptX[16], thumbTipY - ptY[16]) / s;
  const dPinky = Math.hypot(thumbTipX - ptX[20], thumbTipY - ptY[20]) / s;

  const extIndex = rIndex > extThreshold;
  const extMiddle = rMiddle > extThreshold;
  const extRing = rRing > extThreshold;
  const extPinky = rPinky > extThreshold;

  const curlIndex = rIndex < curlThreshold;
  const curlMiddle = rMiddle < curlThreshold;
  const curlRing = rRing < curlThreshold;
  const curlPinky = rPinky < curlThreshold;

  const allFourCurled = curlIndex && curlMiddle && curlRing && curlPinky;
  const allFourExtended = extIndex && extMiddle && extRing && extPinky;

  // 1. Thumbs up:
  // All four fingers strictly curled, thumb extended & pointing decisively upward, separated from palm
  const thumbExt = Math.hypot(thumbTipX - thumbJoint2X, thumbTipY - thumbJoint2Y) / s;
  const thumbElev = (thumbJoint2Y - thumbTipY) / s;
  const thumbFromMidBase = Math.hypot(thumbTipX - midBaseX, thumbTipY - midBaseY) / s;
  const elevThresh = profile.thumbsUpElevationRatio ?? POSE_CONFIG.THUMBS_UP_ELEVATION_RATIO;
  const extThresh = profile.thumbsUpExtensionRatio ?? POSE_CONFIG.THUMBS_UP_EXTENSION_RATIO;

  if (
    allFourCurled &&
    thumbExt >= extThresh &&
    thumbElev >= elevThresh &&
    thumbExt > 0 &&
    thumbElev / thumbExt >= 0.65 &&
    thumbFromMidBase >= 0.45
  ) {
    return 'thumbs_up';
  }

  // 2. Fist:
  // All four fingers strictly curled and not thumbs up
  if (allFourCurled) {
    return 'fist';
  }

  // 3. Spider-Man signs (Hot Cue):
  // Index and pinky strictly extended, middle and ring strictly curled.
  if (extIndex && extPinky && curlMiddle && curlRing) {
    const distThumbToMidBase = Math.hypot(thumbTipX - midBaseX, thumbTipY - midBaseY) / s;

    const indexKnuckleX = ptX[5];
    const indexKnuckleY = ptY[5];
    const kx = indexKnuckleX - ptX[17];
    const ky = indexKnuckleY - ptY[17];
    const kLen = Math.hypot(kx, ky);

    const hasKnuckleAxis = kLen > 10;
    const thumbLateral = hasKnuckleAxis
      ? ((thumbTipX - indexKnuckleX) * (kx / kLen) + (thumbTipY - indexKnuckleY) * (ky / kLen)) / s
      : 0;

    const inwardLat = profile.spidermanInwardLat ?? POSE_CONFIG.SPIDERMAN_INWARD_LAT;
    const outwardLat = profile.spidermanOutwardLat ?? POSE_CONFIG.SPIDERMAN_OUTWARD_LAT;
    const inwardDist = profile.spidermanInwardDist;
    const outwardDist = profile.spidermanOutwardDist;

    const thumbIsFoldedAcross = hasKnuckleAxis
      ? thumbLateral <= inwardLat && distThumbToMidBase <= inwardDist
      : distThumbToMidBase <= inwardDist;

    const thumbIsSpreadOut = hasKnuckleAxis
      ? thumbLateral >= outwardLat && distThumbToMidBase >= outwardDist
      : distThumbToMidBase >= outwardDist;

    if (thumbIsFoldedAcross && !thumbIsSpreadOut) {
      return 'spiderman_inward';
    }

    if (thumbIsSpreadOut && !thumbIsFoldedAcross) {
      return 'spiderman_outward';
    }

    // Deadband zone between inward and outward
    return 'none';
  }

  const releaseThreshold = profile.pinchReleaseDist || POSE_CONFIG.PINCH_RELEASE_DISTANCE;
  const shakaThumbThresh = profile.shakaThumbDist ?? POSE_CONFIG.SHAKA_THUMB_DIST;

  // 3b. Shaka (Loop):
  // Index, middle, ring curled; pinky clearly extended (tolerant to hand tilt/left-right foreshortening);
  // thumb extended out from palm & away from pinky tip.
  const shakaPinkyExtended = rPinky >= Math.max(curlThreshold + 0.10, extThreshold * 0.88);
  const shakaThumbOut = thumbFromMidBase >= Math.min(shakaThumbThresh, 0.44) || thumbExt >= 0.36;
  if (
    curlIndex &&
    curlMiddle &&
    curlRing &&
    shakaPinkyExtended &&
    dPinky > releaseThreshold &&
    shakaThumbOut
  ) {
    return 'shaka';
  }

  // 4. Point:
  // Index extended, middle, ring and pinky strictly curled, and d(index) above calibrated pinch release.
  if (extIndex && curlMiddle && curlRing && curlPinky && dIndex > releaseThreshold) {
    return 'point';
  }

  // 5. Peace:
  // Index and middle strictly extended, ring and pinky strictly curled.
  if (extIndex && extMiddle && curlRing && curlPinky) {
    return 'peace';
  }

  // 6. Pinch (index, middle, ring, or pinky):
  // Active pinch retention with hysteresis up to releaseThreshold
  if (currentEngagedPinch) {
    const engagedD =
      currentEngagedPinch === 'pinch_index'
        ? dIndex
        : currentEngagedPinch === 'pinch_middle'
        ? dMiddle
        : currentEngagedPinch === 'pinch_ring'
        ? dRing
        : dPinky;

    if (engagedD <= releaseThreshold) {
      return currentEngagedPinch;
    }
  }

  // Holistic new-pinch validation (zero-allocation):
  let nearestIdx = 0;
  let nearestD = dIndex;
  let secondNearestD = dMiddle;
  if (dMiddle < nearestD) {
    secondNearestD = nearestD;
    nearestD = dMiddle;
    nearestIdx = 1;
  }
  if (dRing < nearestD) {
    secondNearestD = nearestD;
    nearestD = dRing;
    nearestIdx = 2;
  } else if (dRing < secondNearestD) {
    secondNearestD = dRing;
  }
  if (dPinky < nearestD) {
    secondNearestD = nearestD;
    nearestD = dPinky;
    nearestIdx = 3;
  } else if (dPinky < secondNearestD) {
    secondNearestD = dPinky;
  }

  const defaultEngage = profile.pinchEngageDist || POSE_CONFIG.PINCH_ENGAGE_DISTANCE;
  const fingerEngage =
    nearestIdx === 0
      ? (profile.pinchEngageByFinger?.index ?? defaultEngage)
      : nearestIdx === 1
      ? (profile.pinchEngageByFinger?.middle ?? defaultEngage)
      : nearestIdx === 2
      ? (profile.pinchEngageByFinger?.ring ?? defaultEngage)
      : (profile.pinchEngageByFinger?.pinky ?? defaultEngage);

  const satisfiesDistance = nearestD <= fingerEngage;
  const satisfiesMargin = secondNearestD - nearestD >= POSE_CONFIG.PINCH_MARGIN;
  const minNonTargetDist = Math.max(POSE_CONFIG.PINCH_NON_TARGET_MIN_DIST, fingerEngage + 0.08);

  if (satisfiesDistance && satisfiesMargin) {
    let nonCurledOtherCount = 0;
    let strictlyExtendedOtherCount = 0;
    let otherTipsFarEnough = true;

    if (nearestIdx !== 0) {
      if (!curlIndex) nonCurledOtherCount++;
      if (extIndex) strictlyExtendedOtherCount++;
      if (dIndex <= minNonTargetDist) otherTipsFarEnough = false;
    }
    if (nearestIdx !== 1) {
      if (!curlMiddle) nonCurledOtherCount++;
      if (extMiddle) strictlyExtendedOtherCount++;
      if (dMiddle <= minNonTargetDist) otherTipsFarEnough = false;
    }
    if (nearestIdx !== 2) {
      if (!curlRing) nonCurledOtherCount++;
      if (extRing) strictlyExtendedOtherCount++;
      if (dRing <= minNonTargetDist) otherTipsFarEnough = false;
    }
    if (nearestIdx !== 3) {
      if (!curlPinky) nonCurledOtherCount++;
      if (extPinky) strictlyExtendedOtherCount++;
      if (dPinky <= minNonTargetDist) otherTipsFarEnough = false;
    }

    if (nonCurledOtherCount >= 2 && strictlyExtendedOtherCount >= 2 && otherTipsFarEnough) {
      return nearestIdx === 0
        ? 'pinch_index'
        : nearestIdx === 1
        ? 'pinch_middle'
        : nearestIdx === 2
        ? 'pinch_ring'
        : 'pinch_pinky';
    }
  }

  // 7. Rotate left & Rotate right (deliberate wrist tilt, non-curled, non-pinch-releasing)
  const palmDx = midBaseX - wristX;
  const palmDy = midBaseY - wristY;
  const palmAngleDeg = Math.atan2(palmDx, -palmDy) * (180 / Math.PI);

  const canRotate =
    !currentEngagedPinch &&
    (allFourExtended || (extIndex && rMiddle >= 1.50)) &&
    nearestD > Math.max(releaseThreshold, 0.52);

  if (canRotate) {
    const isRotatedLeft =
      palmAngleDeg <= -POSE_CONFIG.ROTATE_THRESHOLD_DEG &&
      palmAngleDeg >= -POSE_CONFIG.ROTATE_MAX_DEG &&
      (wristX - ptX[12] > 0.25 * s || wristX - ptX[8] > 0.25 * s || wristX - midBaseX > 0.35 * s);

    if (isRotatedLeft) {
      return 'rotate_left';
    }

    const isRotatedRight =
      palmAngleDeg >= POSE_CONFIG.ROTATE_THRESHOLD_DEG &&
      palmAngleDeg <= POSE_CONFIG.ROTATE_MAX_DEG &&
      (ptX[12] - wristX > 0.25 * s || ptX[8] - wristX > 0.25 * s || midBaseX - wristX > 0.35 * s);

    if (isRotatedRight) {
      return 'rotate_right';
    }
  }

  // 8. Open hand:
  // All four fingers strictly extended and thumb not ambiguously pinching any fingertip
  const idxEngage = profile.pinchEngageByFinger?.index ?? defaultEngage;
  const midEngage = profile.pinchEngageByFinger?.middle ?? defaultEngage;
  const ringEngage = profile.pinchEngageByFinger?.ring ?? defaultEngage;
  const pkyEngage = profile.pinchEngageByFinger?.pinky ?? defaultEngage;
  const noFingerPinching =
    nearestD > Math.max(defaultEngage, fingerEngage) &&
    dIndex > idxEngage &&
    dMiddle > midEngage &&
    dRing > ringEngage &&
    dPinky > pkyEngage;

  if (allFourExtended && noFingerPinching) {
    return 'open';
  }

  // 9. Relaxed / Neutral hand
  return 'none';
}

/**
 * Debounces pose detection over consecutive frames:
 * Zero-latency confirmation (1 frame) for thumbs_up, pinches, and instant triggers;
 * multi-frame confirmation for point and peace.
 */
export class DebouncedPoseDetector {
  private activePose: DetectedPoseName = 'none';
  private candidatePose: DetectedPoseName = 'none';
  private candidateCount = 0;
  private absentCount = 0;

  update(
    landmarks: NormalizedLandmark[],
    currentPinch: PinchPoseName | null = null,
    videoWidth = 640,
    videoHeight = 360
  ): DetectedPoseName {
    const raw = classifyInstantPose(landmarks, currentPinch, videoWidth, videoHeight);

    if (raw === this.activePose) {
      this.absentCount = 0;
      this.candidateCount = 0;
      return this.activePose;
    }

    if (this.activePose !== 'none') {
      this.absentCount++;
      if (this.absentCount >= POSE_CONFIG.POSE_END_FRAMES) {
        this.activePose = 'none';
        this.absentCount = 0;
      }
    }

    const isInstantTrigger =
      raw === 'thumbs_up' ||
      raw === 'pinch_index' ||
      raw === 'pinch_middle' ||
      raw === 'pinch_ring' ||
      raw === 'pinch_pinky' ||
      raw === 'open' ||
      raw === 'fist' ||
      raw === 'rotate_left' ||
      raw === 'rotate_right' ||
      raw === 'spiderman_inward' ||
      raw === 'spiderman_outward' ||
      raw === 'shaka';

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

  reset(): void {
    this.activePose = 'none';
    this.candidatePose = 'none';
    this.candidateCount = 0;
    this.absentCount = 0;
  }
}
