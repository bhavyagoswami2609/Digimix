import { describe, it, expect } from 'vitest';
import { TriggerDetector } from '../src/gesture/triggers.ts';

describe('Trigger Detector', () => {
  it('fires trigger only after holding for full duration', () => {
    const detector = new TriggerDetector();
    let t = 1000;
    const action = { type: 'play_pause' as const, deckId: 'A' as const };

    // Start hold at t = 1000
    detector.update(true, action, t, 500);

    // Update at 200ms
    const r1 = detector.update(true, action, t + 200, 500);
    expect(r1.hasFired).toBe(false);
    expect(r1.progress).toBeCloseTo(0.4);

    // Update at 400ms
    const r2 = detector.update(true, action, t + 400, 500);
    expect(r2.hasFired).toBe(false);
    expect(r2.progress).toBeCloseTo(0.8);

    // Update at 500ms -> fires!
    const r3 = detector.update(true, action, t + 500, 500);
    expect(r3.hasFired).toBe(true);
    expect(r3.action?.type).toBe('play_pause');
    expect(r3.progress).toBe(1.0);
  });

  it('enforces 800 ms cooldown after firing and requires release', () => {
    const detector = new TriggerDetector();
    let t = 1000;
    const action = { type: 'cue' as const, deckId: 'B' as const };

    // Fire at 1500
    detector.update(true, action, t + 500, 500);

    // Immediate next frame at 1550 still holding -> should not re-fire
    const held = detector.update(true, action, t + 550, 500);
    expect(held.hasFired).toBe(false);

    // Release at 1600
    detector.update(false, action, t + 600, 500);

    // Re-engage at 2000 (only 500ms after firing, cooldown is 800ms) -> should be blocked
    const inCooldown = detector.update(true, action, t + 1000, 500);
    expect(inCooldown.hasFired).toBe(false);
    expect(inCooldown.progress).toBe(0);

    // Re-engage at 2400 (900ms after firing, cooldown expired) -> can start holding again
    const startAgain = detector.update(true, action, t + 1400, 500);
    expect(startAgain.progress).toBeGreaterThanOrEqual(0);
  });

  it('fires instantaneous triggers on the very first frame without delay', () => {
    const detector = new TriggerDetector();
    const t0 = 1000;
    const hotCueAction = { type: 'set_hotcue' as const, deckId: 'A' as const };

    // Should fire on frame 1 at t0
    const res = detector.update(true, hotCueAction, t0, 0);
    expect(res.hasFired).toBe(true);
    expect(res.action?.type).toBe('set_hotcue');
    expect(res.progress).toBe(1.0);

    // Frame 2 at t0 + 16ms still holding -> does not re-fire
    const res2 = detector.update(true, hotCueAction, t0 + 16, 0);
    expect(res2.hasFired).toBe(false);

    // Frame 3 at t0 + 50ms: tracking flickers for 1 frame (isPoseActive = false)
    detector.update(false, hotCueAction, t0 + 50, 0);

    // Frame 4 at t0 + 66ms: tracking resumes (isPoseActive = true) -> MUST NOT re-fire!
    const res4 = detector.update(true, hotCueAction, t0 + 66, 0);
    expect(res4.hasFired).toBe(false);

    // Clean release for >= 350ms
    detector.update(false, hotCueAction, t0 + 100, 0);
    detector.update(false, hotCueAction, t0 + 500, 0);

    // Now re-triggering at t0 + 600ms -> fires cleanly!
    const res5 = detector.update(true, hotCueAction, t0 + 600, 0);
    expect(res5.hasFired).toBe(true);
  });

  it('immediately fires when switching action types (e.g. play_pause to restart) without delay', () => {
    const detector = new TriggerDetector();
    let t = 1000;
    const playAction = { type: 'play_pause' as const, deckId: 'A' as const };
    const restartAction = { type: 'restart' as const, deckId: 'A' as const };

    // Fire play/pause at t=1000
    const playRes = detector.update(true, playAction, t, 0);
    expect(playRes.hasFired).toBe(true);
    expect(playRes.action?.type).toBe('play_pause');

    // Still holding thumbs_up at t=1016 -> does not re-fire
    const playHeld = detector.update(true, playAction, t + 16, 0);
    expect(playHeld.hasFired).toBe(false);

    // Switch directly to rotate_left (restart) at t=1050
    const restartRes = detector.update(true, restartAction, t + 50, 0);
    expect(restartRes.hasFired).toBe(true);
    expect(restartRes.action?.type).toBe('restart');

    // Holding restart at t=1066 -> does not re-fire
    const restartHeld = detector.update(true, restartAction, t + 66, 0);
    expect(restartHeld.hasFired).toBe(false);
  });

  it('prevents single continuous thumbs_up pose from firing on Deck B during crossover', () => {
    const detector = new TriggerDetector();
    let t = 1000;
    const playA = { type: 'play_pause' as const, deckId: 'A' as const };
    const playB = { type: 'play_pause' as const, deckId: 'B' as const };

    // Fire play on Deck A
    const resA = detector.update(true, playA, t, 0);
    expect(resA.hasFired).toBe(true);
    if (resA.action && 'deckId' in resA.action) {
      expect(resA.action.deckId).toBe('A');
    }

    // Hand holds thumbs_up while moving across center to Deck B at t=1200
    const resCross = detector.update(true, playB, t + 200, 0);
    expect(resCross.hasFired).toBe(false);

    // Hand holds thumbs_up on Deck B at t=1500 (even after cooldown time)
    const resBStillHeld = detector.update(true, playB, t + 500, 0);
    expect(resBStillHeld.hasFired).toBe(false);

    // User closes/releases hand on Deck B for >= 350ms
    detector.update(false, playB, t + 550, 0);
    detector.update(false, playB, t + 900, 0);

    // User shows thumbs_up on Deck B -> now fires Deck B cleanly!
    const resBFresh = detector.update(true, playB, t + 950, 0);
    expect(resBFresh.hasFired).toBe(true);
    if (resBFresh.action && 'deckId' in resBFresh.action) {
      expect(resBFresh.action.deckId).toBe('B');
    }
  });

  it('never double-triggers thumbs_up even if held continuously or wavering, until rest zone visit', () => {
    const detector = new TriggerDetector();
    let t = 1000;
    const playA = { type: 'play_pause' as const, deckId: 'A' as const };

    // Frame 1: User shows thumbs_up -> fires play!
    const r1 = detector.update(true, playA, t, 0);
    expect(r1.hasFired).toBe(true);
    expect(r1.isLatched).toBe(true);

    // Hand remains thumbs_up for 2 full seconds (2000ms): must NEVER fire again!
    for (let offset = 50; offset <= 2000; offset += 50) {
      const resHeld = detector.update(true, playA, t + offset, 0);
      expect(resHeld.hasFired).toBe(false);
      expect(resHeld.isLatched).toBe(true);
    }

    // Hand wavers or twitches (briefly dips to false for 150ms):
    detector.update(false, playA, t + 2100, 0);
    detector.update(false, playA, t + 2200, 0);

    // Returns to thumbs_up at t+2250 (less than restResetMs in the air):
    const resWaver = detector.update(true, playA, t + 2250, 0);
    expect(resWaver.hasFired).toBe(false);
    expect(resWaver.isLatched).toBe(true);

    // Now hand enters the rest zone (user rests their hand down):
    detector.update(false, playA, t + 2300, 0, true);

    // Hand raises back up with thumbs_up at t+2400: fires cleanly!
    const resAfterRest = detector.update(true, playA, t + 2400, 0, false);
    expect(resAfterRest.hasFired).toBe(true);
  });

  it('handles now === 0 timestamp cleanly when unlatching after restResetMs', () => {
    const detector = new TriggerDetector();
    const playA = { type: 'play_pause' as const, deckId: 'A' as const };

    expect(detector.update(true, playA, 0, 0).hasFired).toBe(true);
    // Absent starting at t = 0
    expect(detector.update(false, playA, 0, 0).isLatched).toBe(true);
    // At t = 350ms, restResetMs has elapsed so latch clears cleanly
    expect(detector.update(false, playA, 350, 0).isLatched).toBe(false);
    expect(detector.update(true, playA, 366, 0).hasFired).toBe(true);
  });

  it('evaluates 10,000 trigger updates with negligible per-frame latency', () => {
    const detector = new TriggerDetector();
    const action = { type: 'play_pause' as const, deckId: 'A' as const };
    const start = performance.now();
    for (let i = 0; i < 10000; i++) {
      detector.update(i % 30 === 0, action, 1000 + i * 16, 0, false);
    }
    const elapsedMs = performance.now() - start;
    expect(elapsedMs / 10000).toBeLessThan(0.1);
  });
});
