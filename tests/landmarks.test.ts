import { describe, it, expect } from 'vitest';
import {
  HAND_CONNECTIONS,
  assignDeck,
  assignTwoDecks,
  calculatePalmCenter,
  videoToScreen
} from '../src/vision/landmarks.ts';

describe('Landmarks and Coordinate Mapping', () => {
  it('correctly maps normalized video coordinates to screen with cover crop and mirroring', () => {
    // 16:9 video in 16:9 screen (no crop)
    const pt = videoToScreen(0.2, 0.5, 1280, 720, 1280, 720);
    // normX=0.2 mirrored is 0.8 => 0.8 * 1280 = 1024
    expect(pt.x).toBeCloseTo(1024);
    expect(pt.y).toBeCloseTo(360);
  });

  it('handles cover crop for wider stages (top/bottom crop), taller stages (left/right crop), and invalid dimensions', () => {
    // 1. Wider stage than video: 16:9 video (1280x720) in ultrawide stage (2560x720)
    // renderedWidth = 2560, renderedHeight = 1440, offsetY = (720 - 1440)/2 = -360
    const wideCenter = videoToScreen(0.5, 0.5, 1280, 720, 2560, 720);
    expect(wideCenter.x).toBeCloseTo(1280);
    expect(wideCenter.y).toBeCloseTo(360);

    const wideCorner = videoToScreen(0.0, 0.0, 1280, 720, 2560, 720);
    expect(wideCorner.x).toBeCloseTo(2560);
    expect(wideCorner.y).toBeCloseTo(-360);

    // 2. Taller stage than video: 16:9 video (1280x720) in narrower stage (640x720)
    // renderedHeight = 720, renderedWidth = 1280, offsetX = (640 - 1280)/2 = -320
    const tallCenter = videoToScreen(0.5, 0.5, 1280, 720, 640, 720);
    expect(tallCenter.x).toBeCloseTo(320);
    expect(tallCenter.y).toBeCloseTo(360);

    const tallOffset = videoToScreen(0.25, 0.25, 1280, 720, 640, 720);
    // mirroredX = 0.75 => 0.75 * 1280 - 320 = 640; y = 0.25 * 720 = 180
    expect(tallOffset.x).toBeCloseTo(640);
    expect(tallOffset.y).toBeCloseTo(180);

    // 3. Zero and negative dimensions return { x: 0, y: 0 } safely
    expect(videoToScreen(0.5, 0.5, 0, 720, 1280, 720)).toEqual({ x: 0, y: 0 });
    expect(videoToScreen(0.5, 0.5, 1280, -1, 1280, 720)).toEqual({ x: 0, y: 0 });
    expect(videoToScreen(0.5, 0.5, 1280, 720, 0, 720)).toEqual({ x: 0, y: 0 });
    expect(videoToScreen(0.5, 0.5, 1280, 720, 1280, -10)).toEqual({ x: 0, y: 0 });
  });

  it('calculates mirrored palm center from landmarks 0, 5, 9, 13, 17', () => {
    const mockLandmarks = Array.from({ length: 21 }, () => ({ x: 0.3, y: 0.4 }));
    const palm = calculatePalmCenter(mockLandmarks);
    // raw x = 0.3 => mirrored x = 0.7
    expect(palm.x).toBeCloseTo(0.7);
    expect(palm.y).toBeCloseTo(0.4);
  });

  it('assigns deck A and B with exact deadband boundaries [0.47, 0.53]', () => {
    // Clear left & right
    expect(assignDeck(0.3, null)).toBe('A');
    expect(assignDeck(0.7, null)).toBe('B');

    // Exact outer boundaries
    expect(assignDeck(0.4699, 'B')).toBe('A');
    expect(assignDeck(0.5301, 'A')).toBe('B');

    // Exact inclusive deadband edges [0.47, 0.53] preserve prior assignment
    expect(assignDeck(0.47, 'B')).toBe('B');
    expect(assignDeck(0.47, 'A')).toBe('A');
    expect(assignDeck(0.47, null)).toBe('A');

    expect(assignDeck(0.53, 'A')).toBe('A');
    expect(assignDeck(0.53, 'B')).toBe('B');
    expect(assignDeck(0.53, null)).toBe('B');

    // Inside dead band: 0.50
    expect(assignDeck(0.50, 'A')).toBe('A');
    expect(assignDeck(0.50, 'B')).toBe('B');
    expect(assignDeck(0.48, null)).toBe('A');
    expect(assignDeck(0.52, null)).toBe('B');
  });

  it('assigns decks for two hands adhering strictly to screen regions without cross-track misassignment', () => {
    const leftSide = assignTwoDecks(0.25, 0.42);
    expect(leftSide.deck1).toBe('A');
    expect(leftSide.deck2).toBe('A');

    const rightSide = assignTwoDecks(0.58, 0.75);
    expect(rightSide.deck1).toBe('B');
    expect(rightSide.deck2).toBe('B');

    const split = assignTwoDecks(0.30, 0.70);
    expect(split.deck1).toBe('A');
    expect(split.deck2).toBe('B');

    const reversed = assignTwoDecks(0.70, 0.30);
    expect(reversed.deck1).toBe('B');
    expect(reversed.deck2).toBe('A');

    const deadbandHysteresis = assignTwoDecks(0.50, 0.50, 'A', 'B');
    expect(deadbandHysteresis.deck1).toBe('A');
    expect(deadbandHysteresis.deck2).toBe('B');
  });

  it('strictly isolates left and right screen regions so right-side positions never map to Deck A', () => {
    expect(assignDeck(0.65, null)).toBe('B');
    expect(assignDeck(0.85, null)).toBe('B');

    expect(assignDeck(0.20, null)).toBe('A');
    expect(assignDeck(0.35, null)).toBe('A');
  });

  it('defines valid MediaPipe HAND_CONNECTIONS topology across 21 landmarks', () => {
    expect(HAND_CONNECTIONS).toHaveLength(23);
    for (const [a, b] of HAND_CONNECTIONS) {
      expect(Number.isInteger(a)).toBe(true);
      expect(Number.isInteger(b)).toBe(true);
      expect(a).toBeGreaterThanOrEqual(0);
      expect(a).toBeLessThanOrEqual(20);
      expect(b).toBeGreaterThanOrEqual(0);
      expect(b).toBeLessThanOrEqual(20);
      expect(a).not.toBe(b);
    }
  });
});
