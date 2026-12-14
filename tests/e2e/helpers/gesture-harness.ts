import { appStore, DeckId } from '../../../src/app/store.ts';
import { GestureController, gestureController, HandGestureVisualState } from '../../../src/gesture/controller.ts';
import { CalibrationModal } from '../../../src/ui/calibration-modal.ts';
import {
  CalibrationSession,
  CalibrationStepConfig,
  HandCalibrationProfile,
  DEFAULT_CALIBRATION_PROFILE,
  resetCalibrationProfile
} from '../../../src/vision/calibration.ts';
import { assignDeck, calculatePalmCenter, NormalizedLandmark } from '../../../src/vision/landmarks.ts';
import { OneEuroPoint2D } from '../../../src/vision/one-euro.ts';
import { TrackedHand, trackerClient } from '../../../src/vision/tracker-client.ts';
import { VISION_CONFIG } from '../../../src/config.ts';

// Compile-safe contract bridges for M1–M3 additions defined in PROJECT.md § Interface Contracts
export interface CalibrationProfileAdditions {
  thumbsUpElevationRatio: number;
  thumbsUpExtensionRatio: number;
  spidermanInwardLat: number;
  spidermanOutwardLat: number;
  pinchEngageByFinger: {
    index: number;
    middle: number;
    ring: number;
    pinky: number;
  };
}

export type CalibrationProfileCompat = HandCalibrationProfile & Partial<CalibrationProfileAdditions>;

export interface CalibrationTelemetryCompat {
  scale: number;
  fingerRatios: { index: number; middle: number; ring: number; pinky: number };
  pinchDistances: { index: number; middle: number; ring: number; pinky: number };
  thumbElevationRatio: number;
  thumbExtensionRatio: number;
  thumbLateral: number;
  thumbMidBaseDist: number;
  palmAngleDeg: number;
}

export type CalibrationFrameResultCompat = ReturnType<CalibrationSession['processFrame']> & {
  telemetry?: CalibrationTelemetryCompat | null;
  stepId?: string;
};

export type HandGestureVisualStateCompat = HandGestureVisualState & {
  activeParameterLabel?: string;
  triggerState?: 'idle' | 'holding' | 'fired' | 'latched' | 'guarded';
  isGrabActive?: boolean;
};

export type CalibrationModalCompat = CalibrationModal & {
  attachMediaStream?: (stream: MediaStream | null) => void;
};

export function getStepIds(steps: CalibrationStepConfig[]): string[] {
  return steps.map((s) => s.id as string);
}

export function processCalibrationFrame(
  session: CalibrationSession,
  landmarks: NormalizedLandmark[],
  now: number,
  videoWidth = VISION_CONFIG.IDEAL_WIDTH,
  videoHeight = VISION_CONFIG.IDEAL_HEIGHT
): CalibrationFrameResultCompat {
  return session.processFrame(landmarks, now, videoWidth, videoHeight) as CalibrationFrameResultCompat;
}

export function makeCalibratedProfile(
  overrides: Partial<CalibrationProfileCompat> = {}
): CalibrationProfileCompat {
  return {
    ...DEFAULT_CALIBRATION_PROFILE,
    isCalibrated: true,
    ...overrides
  };
}

export type SyntheticPoseKind =
  | 'open'
  | 'fist'
  | 'thumbs_up'
  | 'spiderman_inward'
  | 'spiderman_outward'
  | 'shaka'
  | 'pinch_index'
  | 'pinch_middle'
  | 'pinch_ring'
  | 'pinch_pinky'
  | 'point'
  | 'peace'
  | 'rotate_left'
  | 'rotate_right'
  | 'relaxed'
  | 'clumped_pinch_index'
  | 'semi_curled_pinch_index'
  | 'ambiguous_pinch'
  | 'ambiguous_spiderman'
  | 'low_thumbs_up'
  | 'sideways_thumbs_up'
  | 'too_small'
  | 'nan_coords'
  | 'short_array';

export interface PoseFixtureOptions {
  palmX?: number;
  palmY?: number;
  scalePx?: number;
  videoWidth?: number;
  videoHeight?: number;
  handedness?: 'right' | 'left';
  angleDeg?: number;
  fingerRatio?: number;
  pinchDist?: number;
  thumbElevFactor?: number;
  thumbLateralOffset?: number;
}

interface Pt {
  x: number;
  y: number;
}

function buildFingerChain(base: Pt, tip: Pt, isCurled: boolean): [Pt, Pt, Pt, Pt] {
  if (isCurled) {
    const pip = { x: base.x * 1.15, y: base.y * 1.15 };
    const dip = { x: base.x * 1.0, y: base.y * 1.0 };
    return [base, pip, dip, tip];
  }
  const pip = {
    x: base.x + (tip.x - base.x) * 0.36,
    y: base.y + (tip.y - base.y) * 0.36
  };
  const dip = {
    x: base.x + (tip.x - base.x) * 0.70,
    y: base.y + (tip.y - base.y) * 0.70
  };
  return [base, pip, dip, tip];
}

function rotatePoint(p: Pt, angleDeg: number): Pt {
  if (angleDeg === 0) return { x: p.x, y: p.y };
  const rad = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return {
    x: p.x * cos - p.y * sin,
    y: p.x * sin + p.y * cos
  };
}

export function makeHandPose(
  pose: SyntheticPoseKind,
  opts: PoseFixtureOptions = {}
): NormalizedLandmark[] {
  if (pose === 'short_array') {
    return Array.from({ length: 10 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
  }

  const videoWidth = opts.videoWidth ?? VISION_CONFIG.IDEAL_WIDTH;
  const videoHeight = opts.videoHeight ?? VISION_CONFIG.IDEAL_HEIGHT;
  const palmX = opts.palmX ?? 0.25;
  const palmY = opts.palmY ?? 0.45;
  const s = pose === 'too_small' ? 8 : (opts.scalePx ?? 108);
  const handedness = opts.handedness ?? 'right';

  if (pose === 'nan_coords') {
    const valid = makeHandPose('open', { ...opts, scalePx: 108 });
    valid[8] = { x: Number.NaN, y: 0.4, z: 0 };
    valid[9] = { x: 0.5, y: Number.POSITIVE_INFINITY, z: 0 };
    return valid;
  }

  const wrist: Pt = { x: 0, y: 0 };
  const base5: Pt = { x: 0.30 * s, y: -0.94 * s };
  const base9: Pt = { x: 0, y: -1.00 * s };
  const base13: Pt = { x: -0.28 * s, y: -0.94 * s };
  const base17: Pt = { x: -0.55 * s, y: -0.84 * s };

  const extR = opts.fingerRatio ?? 2.05;
  const curlR = opts.fingerRatio !== undefined && pose === 'fist' ? opts.fingerRatio : 0.88;

  let indexR = extR;
  let middleR = extR;
  let ringR = extR;
  let pinkyR = extR;

  let indexTipOverride: Pt | null = null;
  let middleTipOverride: Pt | null = null;
  let ringTipOverride: Pt | null = null;
  let pinkyTipOverride: Pt | null = null;

  let thumb1: Pt = { x: 0.35 * s, y: -0.25 * s };
  let thumb2: Pt = { x: 0.58 * s, y: -0.55 * s };
  let thumb3: Pt = { x: 0.85 * s, y: -0.85 * s };
  let thumb4: Pt = { x: 1.12 * s, y: -1.15 * s };

  const pinchDist = opts.pinchDist ?? 0.04;

  switch (pose) {
    case 'open':
    case 'too_small':
      break;

    case 'fist':
      indexR = curlR;
      middleR = curlR;
      ringR = curlR;
      pinkyR = curlR;
      thumb1 = { x: 0.32 * s, y: -0.25 * s };
      thumb2 = { x: 0.50 * s, y: -0.55 * s };
      thumb3 = { x: 0.32 * s, y: -0.58 * s };
      thumb4 = { x: 0.15 * s, y: -0.60 * s };
      break;

    case 'thumbs_up': {
      indexR = 0.88;
      middleR = 0.88;
      ringR = 0.88;
      pinkyR = 0.88;
      const elev = opts.thumbElevFactor ?? 1.0;
      thumb1 = { x: 0.35 * s, y: -0.35 * s };
      thumb2 = { x: 0.35 * s, y: -0.75 * s };
      thumb3 = { x: 0.35 * s, y: (-0.75 - 0.5 * elev) * s };
      thumb4 = { x: 0.35 * s, y: (-0.75 - 1.0 * elev) * s };
      break;
    }

    case 'low_thumbs_up':
      indexR = 0.88;
      middleR = 0.88;
      ringR = 0.88;
      pinkyR = 0.88;
      thumb1 = { x: 0.35 * s, y: -0.35 * s };
      thumb2 = { x: 0.35 * s, y: -0.65 * s };
      thumb3 = { x: 0.35 * s, y: -0.75 * s };
      thumb4 = { x: 0.35 * s, y: -0.83 * s }; // only 0.18*s above joint 2 (< 0.3*s)
      break;

    case 'sideways_thumbs_up':
      indexR = 0.88;
      middleR = 0.88;
      ringR = 0.88;
      pinkyR = 0.88;
      thumb1 = { x: 0.35 * s, y: -0.35 * s };
      thumb2 = { x: 0.55 * s, y: -0.75 * s };
      thumb3 = { x: 0.85 * s, y: -0.75 * s };
      thumb4 = { x: 1.15 * s, y: -0.75 * s }; // sideways: 0 vertical elevation
      break;

    case 'spiderman_inward':
      indexR = extR;
      middleR = 0.90;
      ringR = 0.90;
      pinkyR = extR;
      thumb1 = { x: 0.30 * s, y: -0.30 * s };
      thumb2 = { x: 0.28 * s, y: -0.60 * s };
      thumb3 = { x: 0.12 * s, y: -0.82 * s };
      thumb4 = { x: (-0.05 + (opts.thumbLateralOffset ?? 0)) * s, y: -0.95 * s };
      break;

    case 'spiderman_outward':
      indexR = extR;
      middleR = 0.90;
      ringR = 0.90;
      pinkyR = extR;
      thumb1 = { x: 0.42 * s, y: -0.35 * s };
      thumb2 = { x: 0.68 * s, y: -0.62 * s };
      thumb3 = { x: 0.95 * s, y: -0.86 * s };
      thumb4 = { x: (1.20 + (opts.thumbLateralOffset ?? 0)) * s, y: -1.05 * s };
      break;

    case 'ambiguous_spiderman':
      indexR = extR;
      middleR = 0.90;
      ringR = 0.90;
      pinkyR = extR;
      thumb1 = { x: 0.34 * s, y: -0.32 * s };
      thumb2 = { x: 0.40 * s, y: -0.52 * s };
      thumb3 = { x: 0.44 * s, y: -0.56 * s };
      thumb4 = { x: 0.47 * s, y: -0.58 * s }; // thumbLateral ≈ 0.127 (between 0.08 and 0.18), dist ≈ 0.63 (between 0.58 and 0.70)
      break;

    case 'pinch_index': {
      indexR = 1.75;
      indexTipOverride = { x: base5.x * 1.75, y: base5.y * 1.75 };
      thumb1 = { x: 0.38 * s, y: -0.45 * s };
      thumb2 = { x: 0.45 * s, y: -0.85 * s };
      thumb3 = { x: indexTipOverride.x, y: indexTipOverride.y + (pinchDist + 0.25) * s };
      thumb4 = { x: indexTipOverride.x, y: indexTipOverride.y + pinchDist * s };
      break;
    }

    case 'pinch_middle': {
      middleR = 1.75;
      middleTipOverride = { x: base9.x * 1.75, y: base9.y * 1.75 };
      thumb1 = { x: 0.25 * s, y: -0.45 * s };
      thumb2 = { x: 0.15 * s, y: -0.90 * s };
      thumb3 = { x: middleTipOverride.x, y: middleTipOverride.y + (pinchDist + 0.25) * s };
      thumb4 = { x: middleTipOverride.x, y: middleTipOverride.y + pinchDist * s };
      break;
    }

    case 'pinch_ring': {
      ringR = 1.75;
      ringTipOverride = { x: base13.x * 1.75, y: base13.y * 1.75 };
      thumb1 = { x: 0.10 * s, y: -0.45 * s };
      thumb2 = { x: -0.15 * s, y: -0.85 * s };
      thumb3 = { x: ringTipOverride.x, y: ringTipOverride.y + (pinchDist + 0.25) * s };
      thumb4 = { x: ringTipOverride.x, y: ringTipOverride.y + pinchDist * s };
      break;
    }

    case 'pinch_pinky': {
      pinkyR = 1.75;
      pinkyTipOverride = { x: base17.x * 1.75, y: base17.y * 1.75 };
      thumb1 = { x: 0.05 * s, y: -0.45 * s };
      thumb2 = { x: -0.35 * s, y: -0.80 * s };
      thumb3 = { x: pinkyTipOverride.x, y: pinkyTipOverride.y + (pinchDist + 0.25) * s };
      thumb4 = { x: pinkyTipOverride.x, y: pinkyTipOverride.y + pinchDist * s };
      break;
    }

    case 'shaka':
      indexR = 0.88;
      middleR = 0.88;
      ringR = 0.88;
      pinkyR = extR;
      thumb1 = { x: 0.32 * s, y: -0.25 * s };
      thumb2 = { x: 0.56 * s, y: -0.50 * s };
      thumb3 = { x: 0.78 * s, y: -0.72 * s };
      thumb4 = { x: 0.96 * s, y: -0.88 * s };
      break;

    case 'clumped_pinch_index':
      indexR = 0.90;
      middleR = 0.90;
      ringR = 0.90;
      pinkyR = 0.90;
      indexTipOverride = { x: base5.x * 0.90, y: base5.y * 0.90 };
      thumb1 = { x: 0.30 * s, y: -0.25 * s };
      thumb2 = { x: 0.32 * s, y: -0.55 * s };
      thumb3 = { x: 0.30 * s, y: -0.75 * s };
      thumb4 = { x: indexTipOverride.x, y: indexTipOverride.y + 0.04 * s };
      break;

    case 'semi_curled_pinch_index':
      indexR = 1.45;
      middleR = 0.90;
      ringR = 0.90;
      pinkyR = 0.90;
      indexTipOverride = { x: base5.x * 1.45, y: base5.y * 1.45 };
      thumb1 = { x: 0.35 * s, y: -0.35 * s };
      thumb2 = { x: 0.42 * s, y: -0.72 * s };
      thumb3 = { x: indexTipOverride.x, y: indexTipOverride.y + 0.25 * s };
      thumb4 = { x: indexTipOverride.x, y: indexTipOverride.y + 0.04 * s };
      break;

    case 'ambiguous_pinch':
      indexTipOverride = { x: 0.22 * s, y: -1.65 * s };
      middleTipOverride = { x: -0.20 * s, y: -1.65 * s };
      thumb1 = { x: 0.20 * s, y: -0.45 * s };
      thumb2 = { x: 0.10 * s, y: -0.90 * s };
      thumb3 = { x: 0.05 * s, y: -1.30 * s };
      thumb4 = { x: 0.02 * s, y: -1.65 * s }; // d.index=0.20, d.middle=0.22 (margin=0.02 < 0.15)
      break;

    case 'point':
      indexR = extR;
      middleR = 0.88;
      ringR = 0.88;
      pinkyR = 0.88;
      thumb1 = { x: 0.25 * s, y: -0.25 * s };
      thumb2 = { x: 0.20 * s, y: -0.50 * s };
      thumb3 = { x: 0.05 * s, y: -0.60 * s };
      thumb4 = { x: -0.08 * s, y: -0.68 * s };
      break;

    case 'peace':
      indexR = extR;
      middleR = extR;
      ringR = 0.88;
      pinkyR = 0.88;
      thumb1 = { x: 0.25 * s, y: -0.25 * s };
      thumb2 = { x: 0.20 * s, y: -0.50 * s };
      thumb3 = { x: -0.05 * s, y: -0.65 * s };
      thumb4 = { x: -0.20 * s, y: -0.72 * s };
      break;

    case 'rotate_left':
    case 'rotate_right':
      break;

    case 'relaxed': {
      const rel = opts.fingerRatio ?? 1.45;
      indexR = rel;
      middleR = rel;
      ringR = rel;
      pinkyR = rel;
      thumb1 = { x: 0.30 * s, y: -0.25 * s };
      thumb2 = { x: 0.45 * s, y: -0.50 * s };
      thumb3 = { x: 0.55 * s, y: -0.72 * s };
      thumb4 = { x: 0.65 * s, y: -0.90 * s };
      break;
    }
  }

  const indexTip = indexTipOverride ?? { x: base5.x * indexR, y: base5.y * indexR };
  const middleTip = middleTipOverride ?? { x: base9.x * middleR, y: base9.y * middleR };
  const ringTip = ringTipOverride ?? { x: base13.x * ringR, y: base13.y * ringR };
  const pinkyTip = pinkyTipOverride ?? { x: base17.x * pinkyR, y: base17.y * pinkyR };

  const idxChain = buildFingerChain(base5, indexTip, indexR < 1.3);
  const midChain = buildFingerChain(base9, middleTip, middleR < 1.3);
  const ringChain = buildFingerChain(base13, ringTip, ringR < 1.3);
  const pinkyChain = buildFingerChain(base17, pinkyTip, pinkyR < 1.3);

  let localPts: Pt[] = [
    wrist,
    thumb1,
    thumb2,
    thumb3,
    thumb4,
    ...idxChain,
    ...midChain,
    ...ringChain,
    ...pinkyChain
  ];

  if (handedness === 'left') {
    localPts = localPts.map((p) => ({ x: -p.x, y: p.y }));
  }

  const angleDeg =
    opts.angleDeg ?? (pose === 'rotate_left' ? -70 : pose === 'rotate_right' ? 70 : 0);

  if (angleDeg !== 0) {
    localPts = localPts.map((p) => rotatePoint(p, angleDeg));
  }

  // Align palm center ([0, 5, 9, 13, 17]) to exact (palmX, palmY) in mirrored frame coords
  const palmIndices = [0, 5, 9, 13, 17];
  let sumX = 0;
  let sumY = 0;
  for (const idx of palmIndices) {
    sumX += localPts[idx].x;
    sumY += localPts[idx].y;
  }
  const cxLocal = sumX / palmIndices.length;
  const cyLocal = sumY / palmIndices.length;

  const targetCx = palmX * videoWidth;
  const targetCy = palmY * videoHeight;
  const dx = targetCx - cxLocal;
  const dy = targetCy - cyLocal;

  return localPts.map((p) => ({
    x: 1 - (p.x + dx) / videoWidth,
    y: (p.y + dy) / videoHeight,
    z: 0
  }));
}

export interface TrackedHandOptions {
  palmX?: number;
  palmY?: number;
  deckId?: DeckId;
  lastSeenTime?: number;
  restZoneHeight?: number;
  isInRestZone?: boolean;
}

export function makeTrackedHand(
  id: number,
  landmarks: NormalizedLandmark[],
  opts: TrackedHandOptions = {}
): TrackedHand {
  const computedPalm = landmarks.length >= 21 ? calculatePalmCenter(landmarks) : { x: 0.25, y: 0.45 };
  const palmX = opts.palmX ?? computedPalm.x;
  const palmY = opts.palmY ?? computedPalm.y;
  const restH = opts.restZoneHeight ?? appStore.getState().tuning.restZoneHeight;
  const isInRestZone = opts.isInRestZone ?? palmY >= 1 - restH;
  const deckId = opts.deckId ?? assignDeck(palmX, null);

  return {
    id,
    rawLandmarks: landmarks,
    smoothedLandmarks: landmarks,
    rawPalmCenter: { x: palmX, y: palmY },
    smoothedPalmCenter: { x: palmX, y: palmY },
    lastSeenTime: opts.lastSeenTime ?? 1000,
    deckId,
    isInRestZone,
    filter: new OneEuroPoint2D()
  };
}

export async function flushMicrotasks(ticks = 8): Promise<void> {
  for (let i = 0; i < ticks; i++) {
    await Promise.resolve();
  }
}

export function resetGestureTestState(): GestureController {
  trackerClient.stop();
  trackerClient.setActiveDeckQuery(() => null);
  appStore.updateTuning({ postGrabGuardMs: 0 });
  gestureController.processFrame([], Date.now() + 100_000);
  gestureController.processFrame([], Date.now() + 200_000);
  resetCalibrationProfile();
  appStore.resetTuning();
  appStore.setScreen('landing');
  appStore.setGuideStep(0);
  appStore.setSystemMessage(null);
  appStore.setMute(false);
  appStore.setGesturesOverlay(false);
  appStore.setTuningPanel(false);
  appStore.setCameraPermission('prompt');
  appStore.setCameraStreamActive(false);
  appStore.setTrackingMetrics(0, 0, 'starting');
  appStore.setCrossfader(0.5);
  appStore.setActiveCrossfader(false);

  for (const deckId of ['A', 'B'] as const) {
    appStore.setTransportPlaying(deckId, false);
    appStore.setDeckPosition(deckId, 0);
    appStore.setHotCuePosition(deckId, null);
    appStore.setActiveControl(deckId, null);
    appStore.setDeckControl(deckId, 'volume', 0.75);
    appStore.setDeckControl(deckId, 'bass', 0.5);
    appStore.setDeckControl(deckId, 'mid', 0.5);
    appStore.setDeckControl(deckId, 'treble', 0.5);
    appStore.setDeckControl(deckId, 'tempo', 0.5);
    appStore.setDeckFile(deckId, null);
    appStore.setDeckBpm(deckId, null, 0);
    appStore.setNudge(deckId, 'slower', false);
    appStore.setNudge(deckId, 'faster', false);
  }

  return new GestureController();
}

export function createFakeAudioFile(name: string, sizeBytes = 1024, type = 'audio/mpeg'): File {
  return {
    name,
    size: sizeBytes,
    type,
    lastModified: 1700000000000,
    async arrayBuffer(): Promise<ArrayBuffer> {
      return new ArrayBuffer(Math.min(sizeBytes, 64));
    }
  } as unknown as File;
}

export interface NodeFsSubset {
  readFileSync: (filePath: string, encoding: 'utf8') => string;
  existsSync: (filePath: string) => boolean;
  readdirSync: (
    dirPath: string,
    opts: { withFileTypes: true }
  ) => Array<{ name: string; isDirectory: () => boolean }>;
}

export interface NodePathSubset {
  join: (...segments: string[]) => string;
  resolve: (...segments: string[]) => string;
}

export interface NodeChildProcessSubset {
  execSync: (command: string, opts: { cwd: string; encoding: 'utf8' }) => string;
}

export function getWorkspaceRoot(): string {
  const raw = decodeURIComponent(new URL('../../../', import.meta.url).pathname);
  return raw.endsWith('/') && raw.length > 1 ? raw.slice(0, -1) : raw;
}

export async function loadNodeHelpers(): Promise<{
  fs: NodeFsSubset;
  path: NodePathSubset;
  execSync: NodeChildProcessSubset['execSync'];
}> {
  const fsSpec = 'node:fs';
  const pathSpec = 'node:path';
  const cpSpec = 'node:child_process';
  const fsMod = (await import(/* @vite-ignore */ fsSpec)) as NodeFsSubset;
  const pathMod = (await import(/* @vite-ignore */ pathSpec)) as NodePathSubset;
  const cpMod = (await import(/* @vite-ignore */ cpSpec)) as NodeChildProcessSubset;
  return {
    fs: fsMod,
    path: pathMod,
    execSync: cpMod.execSync
  };
}
