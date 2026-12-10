import { describe, it, expect } from 'vitest';
import { GrabController } from '../src/gesture/grab.ts';

describe('Grab Controller', () => {
  it('engages immediately at 0 ms arming period and outputs value change on first update', () => {
    const controller = new GrabController();
    const t0 = 1000;
    controller.startGrab({ type: 'deck', deckId: 'A', control: 'volume' }, 0.75, 0.5, 0.5, t0);

    // At dt = 0 ms, already armed and computes value immediately
    const updateDt0 = controller.updateGrab(0.5, 0.45, t0);
    expect(updateDt0).not.toBeNull();
    expect(updateDt0?.hasValueChange).toBe(true);
    expect(updateDt0?.newU).toBeGreaterThan(0.75);

    // At dt = 16 ms, hand moves further up
    const updateDt16 = controller.updateGrab(0.5, 0.40, t0 + 16);
    expect(updateDt16).not.toBeNull();
    expect(updateDt16?.hasValueChange).toBe(true);
    expect(updateDt16?.newU).toBeGreaterThan(updateDt0!.newU);
  });

  it('calculates relative movement clamped to [0, 1] without priming delay', () => {
    const controller = new GrabController();
    const t0 = 1000;
    // Volume starts at 0.5, travel is 0.35
    controller.startGrab({ type: 'deck', deckId: 'A', control: 'volume' }, 0.5, 0.5, 0.5, t0);

    // Move up by 0.175 (half of 0.35 travel) on first update at +16ms => +0.5 to u => u = 1.0
    const update1 = controller.updateGrab(0.5, 0.5 - 0.175, t0 + 16);
    expect(update1?.newU).toBeCloseTo(1.0);

    // Move further up by 0.30 => clamped to 1.0
    const updateClamped = controller.updateGrab(0.5, 0.5 - 0.30, t0 + 32);
    expect(updateClamped?.newU).toBe(1.0);

    // Move down past 0 => clamped to 0.0
    const updateMin = controller.updateGrab(0.5, 0.5 + 0.30, t0 + 48);
    expect(updateMin?.newU).toBe(0.0);
  });

  it('snaps to default when within 0.02 detent', () => {
    const controller = new GrabController();
    const t0 = 1000;
    // Bass default is 0.50
    controller.startGrab({ type: 'deck', deckId: 'A', control: 'bass' }, 0.40, 0.5, 0.5, t0);

    // Move immediately on frame 1 so calculated u is 0.51 (within 0.02 of 0.50)
    // delta = 0.11 * 0.35 = 0.0385
    const updateDetent = controller.updateGrab(0.5, 0.5 - 0.0385, t0 + 16);
    expect(updateDetent?.newU).toBe(0.50);
  });

  it('detects tap and double-tap reset', () => {
    const controller = new GrabController();
    let t = 1000;

    // First tap: lasts 100ms with movement 0.01 (< 0.03)
    controller.startGrab({ type: 'deck', deckId: 'A', control: 'volume' }, 0.8, 0.5, 0.5, t);
    controller.updateGrab(0.5, 0.505, t + 50);
    const end1 = grabEndHelper(controller, t + 100);
    expect(end1?.isReset).toBe(false);

    // Second tap starts 200ms later (within 600ms gap)
    t = 1300;
    controller.startGrab({ type: 'deck', deckId: 'A', control: 'volume' }, 0.8, 0.5, 0.5, t);
    controller.updateGrab(0.5, 0.505, t + 50);
    const end2 = grabEndHelper(controller, t + 100);
    expect(end2?.isReset).toBe(true);
  });

  it('snaps tempo to match with gentle resistance, then breaks free smoothly when pushed past exit distance', () => {
    const controller = new GrabController();
    const t0 = 1000;
    // Deck B base 120 BPM, target Deck A displayed 124 BPM (+3.333% -> u = 0.5 + 3.333/32 = 0.604167)
    controller.startGrab({ type: 'deck', deckId: 'B', control: 'tempo' }, 0.5, 0.75, 0.6, t0);

    // Move up so calculated u enters snap window around 0.604 (deltaY = 0.145 -> u = 0.60357 -> 123.97 BPM)
    const snapRes = controller.updateGrab(0.75, 0.6 - 0.145, t0 + 16, 1.0, 124, 120, false);
    expect(snapRes?.chipLabel).toBe('Matched');
    const snappedU = snapRes!.newU;

    // Slight movement (+0.03) stays within gentle resistance (0.045)
    const heldRes = controller.updateGrab(0.75, 0.6 - 0.145 - 0.03, t0 + 32, 1.0, 124, 120, false);
    expect(heldRes?.chipLabel).toBe('Matched');
    expect(heldRes?.newU).toBeCloseTo(snappedU, 5);

    // Push past exit distance (> 0.045) -> breaks free and continues increasing
    const breakRes = controller.updateGrab(0.75, 0.6 - 0.145 - 0.055, t0 + 48, 1.0, 124, 120, false);
    expect(breakRes?.chipLabel).toBeNull();
    expect(breakRes!.newU).toBeGreaterThan(snappedU);

    // Continuing upward after break increases tempo smoothly
    const nextRes = controller.updateGrab(0.75, 0.6 - 0.145 - 0.08, t0 + 64, 1.0, 124, 120, false);
    expect(nextRes!.newU).toBeGreaterThan(snappedU);
  });

  it('uses wider snap window when both hands adjust tempo simultaneously (isDualTempo)', () => {
    const controller = new GrabController();
    const t0 = 1000;
    controller.startGrab({ type: 'deck', deckId: 'B', control: 'tempo' }, 0.5, 0.75, 0.6, t0);

    // 123.5 BPM vs 124 BPM (diff 0.50 BPM): within dual-hand window (0.65 BPM)
    // p = (123.5/120 - 1)*100 = 2.9167%, u = 0.5 + 2.9167/32 = 0.59115 -> deltaY = 0.09115 * 1.4 = 0.1276
    const dualSnap = controller.updateGrab(0.75, 0.6 - 0.1276, t0 + 16, 1.0, 124, 120, true);
    expect(dualSnap?.chipLabel).toBe('Matched');
  });

  it('evaluates 10,000 GrabController start/update/end cycles with minimal latency', () => {
    const controller = new GrabController();
    const start = performance.now();
    for (let i = 0; i < 10000; i++) {
      const t = 1000 + i * 16;
      controller.startGrab({ type: 'deck', deckId: 'A', control: 'bass' }, 0.5, 0.25, 0.5, t);
      controller.updateGrab(0.25, 0.45, t + 8);
      controller.endGrab(t + 16);
    }
    const elapsedMs = performance.now() - start;
    expect(elapsedMs / 10000).toBeLessThan(0.1);
  });
});

function grabEndHelper(controller: GrabController, now: number) {
  return controller.endGrab(now);
}
