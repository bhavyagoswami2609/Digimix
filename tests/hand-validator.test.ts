import { describe, expect, it, beforeEach } from 'vitest';
import { isPlausibleHand } from '../src/vision/hand-validator.ts';
import { NormalizedLandmark } from '../src/vision/landmarks.ts';
import { TrackerClient } from '../src/vision/tracker-client.ts';
import { makeHandPose } from './e2e/helpers/gesture-harness.ts';

function makeCollapsedBlob(cx = 0.5, cy = 0.35, radius = 0.008): NormalizedLandmark[] {
  return Array.from({ length: 21 }, (_, i) => ({
    x: cx + Math.cos(i) * radius,
    y: cy + Math.sin(i) * radius,
    z: 0
  }));
}

describe('isPlausibleHand', () => {
  it('accepts all standard real hand poses', () => {
    const poses = [
      'open',
      'pinch_index',
      'pinch_middle',
      'pinch_ring',
      'pinch_pinky',
      'thumbs_up',
      'point',
      'spiderman_inward',
      'spiderman_outward',
      'rotate_left',
      'rotate_right'
    ] as const;

    for (const pose of poses) {
      const lms = makeHandPose(pose, { palmX: 0.35, palmY: 0.5 });
      expect(isPlausibleHand(lms, { handednessScore: 0.9, isTracked: false }), pose).toBe(true);
    }
  });

  it('rejects collapsed nose/face blobs', () => {
    const blob = makeCollapsedBlob(0.5, 0.35, 0.008);
    expect(isPlausibleHand(blob, { handednessScore: 0.95, isTracked: false })).toBe(false);
  });

  it('rejects impossibly large face-spanning detections', () => {
    const base = makeHandPose('open', { palmX: 0.5, palmY: 0.5 });
    const huge = base.map((lm) => ({
      x: 0.5 + (lm.x - 0.5) * 8,
      y: 0.5 + (lm.y - 0.5) * 8,
      z: lm.z
    }));
    expect(isPlausibleHand(huge, { handednessScore: 0.95, isTracked: false })).toBe(false);
  });

  it('rejects distorted knuckle-to-palm proportions', () => {
    const distorted = makeHandPose('open', { palmX: 0.5, palmY: 0.5 });
    // Stretch index MCP (5) and pinky MCP (17) across the whole frame
    distorted[5] = { x: 0.1, y: distorted[5].y, z: 0 };
    distorted[17] = { x: 0.9, y: distorted[17].y, z: 0 };
    expect(isPlausibleHand(distorted, { handednessScore: 0.95, isTracked: false })).toBe(false);
  });

  it('rejects detections with collapsed finger segments', () => {
    const collapsedFingers = makeHandPose('open', { palmX: 0.5, palmY: 0.5 });
    // Collapse all finger joints onto their MCPs
    for (const [mcp, pip, dip, tip] of [
      [5, 6, 7, 8],
      [9, 10, 11, 12],
      [13, 14, 15, 16],
      [17, 18, 19, 20]
    ]) {
      collapsedFingers[pip] = { ...collapsedFingers[mcp] };
      collapsedFingers[dip] = { ...collapsedFingers[mcp] };
      collapsedFingers[tip] = { ...collapsedFingers[mcp] };
    }
    expect(isPlausibleHand(collapsedFingers, { handednessScore: 0.95, isTracked: false })).toBe(false);
  });

  it('enforces stricter handedness confidence for new hands vs tracked hands', () => {
    const lms = makeHandPose('open', { palmX: 0.35, palmY: 0.5 });
    // 0.65 is below MIN_HANDEDNESS_NEW (0.72), but above MIN_HANDEDNESS_TRACKED (0.58)
    expect(isPlausibleHand(lms, { handednessScore: 0.65, isTracked: false })).toBe(false);
    expect(isPlausibleHand(lms, { handednessScore: 0.65, isTracked: true })).toBe(true);
    // 0.45 fails both
    expect(isPlausibleHand(lms, { handednessScore: 0.45, isTracked: true })).toBe(false);
  });
});

describe('TrackerClient false-positive filtering', () => {
  let client: TrackerClient;

  beforeEach(() => {
    client = new TrackerClient();
  });

  it('admits high-confidence valid hands immediately (0 ms delay)', () => {
    const lms = makeHandPose('thumbs_up', { palmX: 0.25, palmY: 0.5 });
    const hands = client.processDetections([lms], 1000, [0.92]);
    expect(hands).toHaveLength(1);
    expect(hands[0].deckId).toBe('A');
  });

  it('ignores 1-frame borderline blips and admits after 2 consecutive frames', () => {
    const lms = makeHandPose('open', { palmX: 0.75, palmY: 0.5 });

    // Frame 1 at borderline confidence (0.76 < 0.85): held back
    const frame1 = client.processDetections([lms], 1000, [0.76]);
    expect(frame1).toHaveLength(0);

    // Frame 2 at same location: admitted
    const frame2 = client.processDetections([lms], 1016, [0.76]);
    expect(frame2).toHaveLength(1);
    expect(frame2[0].deckId).toBe('B');
  });

  it('never admits face/nose blobs or low-confidence detections', () => {
    const blob = makeCollapsedBlob(0.5, 0.35, 0.008);
    const validButLowConf = makeHandPose('open', { palmX: 0.5, palmY: 0.35 });

    const frame1 = client.processDetections([blob, validButLowConf], 1000, [0.95, 0.60]);
    expect(frame1).toHaveLength(0);

    const frame2 = client.processDetections([blob, validButLowConf], 1016, [0.95, 0.60]);
    expect(frame2).toHaveLength(0);
  });
});
