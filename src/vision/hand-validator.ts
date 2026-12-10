import { VISION_CONFIG } from '../config.ts';
import { NormalizedLandmark } from './landmarks.ts';

const FINGER_CHAINS: ReadonlyArray<readonly [number, number, number, number]> = [
  [5, 6, 7, 8],   // Index
  [9, 10, 11, 12], // Middle
  [13, 14, 15, 16], // Ring
  [17, 18, 19, 20]  // Pinky
];

function dist2D(a: NormalizedLandmark, b: NormalizedLandmark): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export interface HandValidationOptions {
  /** MediaPipe handedness classification score [0, 1], if available. */
  handednessScore?: number;
  /** Whether this detection matches an already-active tracked hand. */
  isTracked?: boolean;
}

/**
 * Validates that a 21-landmark detection represents a plausible human hand
 * rather than a face/nose/background false positive.
 */
export function isPlausibleHand(
  landmarks: NormalizedLandmark[],
  options: HandValidationOptions = {}
): boolean {
  const cfg = VISION_CONFIG.HAND_VALIDATION;

  if (!Array.isArray(landmarks) || landmarks.length !== 21) {
    return false;
  }

  // 1. Handedness confidence gate (stricter for brand-new detections)
  if (typeof options.handednessScore === 'number') {
    const minScore = options.isTracked
      ? cfg.MIN_HANDEDNESS_TRACKED
      : cfg.MIN_HANDEDNESS_NEW;
    if (!Number.isFinite(options.handednessScore) || options.handednessScore < minScore) {
      return false;
    }
  }

  // 2. Coordinate sanity & bounding box span
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (const lm of landmarks) {
    if (
      !lm ||
      !Number.isFinite(lm.x) ||
      !Number.isFinite(lm.y) ||
      lm.x < -0.25 ||
      lm.x > 1.25 ||
      lm.y < -0.25 ||
      lm.y > 1.25
    ) {
      return false;
    }
    if (lm.x < minX) minX = lm.x;
    if (lm.x > maxX) maxX = lm.x;
    if (lm.y < minY) minY = lm.y;
    if (lm.y > maxY) maxY = lm.y;
  }

  if (maxX - minX < cfg.MIN_BBOX_SPAN || maxY - minY < cfg.MIN_BBOX_SPAN) {
    return false;
  }

  // 3. Palm scale (wrist 0 -> middle MCP 9)
  const wrist = landmarks[0];
  const middleMcp = landmarks[9];
  const palmLen = dist2D(wrist, middleMcp);

  if (palmLen < cfg.MIN_PALM_LENGTH || palmLen > cfg.MAX_PALM_LENGTH) {
    return false;
  }

  // 4. Knuckle span (index MCP 5 -> pinky MCP 17) relative to palm length
  const knuckleSpan = dist2D(landmarks[5], landmarks[17]);
  const knuckleRatio = knuckleSpan / palmLen;
  if (knuckleRatio < cfg.MIN_KNUCKLE_RATIO || knuckleRatio > cfg.MAX_KNUCKLE_RATIO) {
    return false;
  }

  // 5. Finger bone-path plausibility: at least 3 of 4 fingers must have
  //    anatomically plausible total segment length relative to palmLen.
  let plausibleFingers = 0;
  for (const [mcp, pip, dip, tip] of FINGER_CHAINS) {
    const boneLen =
      dist2D(landmarks[mcp], landmarks[pip]) +
      dist2D(landmarks[pip], landmarks[dip]) +
      dist2D(landmarks[dip], landmarks[tip]);
    const ratio = boneLen / palmLen;
    if (ratio >= cfg.MIN_FINGER_PALM_RATIO && ratio <= cfg.MAX_FINGER_PALM_RATIO) {
      plausibleFingers++;
    }
  }

  return plausibleFingers >= 3;
}
