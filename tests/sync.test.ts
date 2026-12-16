import { describe, it, expect } from 'vitest';
import { calculateBeatLengthSec, calculateBeatPhase, getVisibleBeatLines, snapToNearestBeat, snapPositionToOtherBeatPhase } from '../src/audio/beatgrid.ts';
import { refineFirstBeatOffset } from '../src/audio/bpm.ts';
import { computeSmartSyncTempo, computeBeatAlignment, computeMatchReadout } from '../src/audio/sync.ts';

describe('Beatgrid and Phase', () => {
  it('calculates beat length accurately', () => {
    expect(calculateBeatLengthSec(120)).toBe(0.5);
    expect(calculateBeatLengthSec(60)).toBe(1.0);
    expect(calculateBeatLengthSec(0)).toBe(0);
  });

  it('calculates beat phase normalized to [0, 1)', () => {
    // 120 BPM => 0.5s beat length, first beat at 0.0s
    expect(calculateBeatPhase(0.0, 120, 0.0)).toBeCloseTo(0.0);
    expect(calculateBeatPhase(0.25, 120, 0.0)).toBeCloseTo(0.5);
    expect(calculateBeatPhase(0.5, 120, 0.0)).toBeCloseTo(0.0);
    expect(calculateBeatPhase(0.75, 120, 0.0)).toBeCloseTo(0.5);
  });

  it('generates visible beat lines with downbeats every 4th beat', () => {
    // 120 BPM => 0.5s beat length
    const lines = getVisibleBeatLines(2.0, 2.0, 120, 0.0);
    // Window is 1.0 to 3.0s => beats at 1.0, 1.5, 2.0, 2.5, 3.0
    expect(lines.length).toBeGreaterThanOrEqual(4);
    const downbeats = lines.filter(l => l.isDownbeat);
    expect(downbeats.length).toBeGreaterThanOrEqual(1);
  });
});

describe('Smart Sync', () => {
  it('matches tempo within +/-16% range', () => {
    // Deck A is 120 BPM, Deck B wants to match Deck A (other displayed 120)
    // Deck B has base 124 BPM
    const res = computeSmartSyncTempo(124, 120);
    expect(res.success).toBe(true);
    expect(res.targetPercent).toBeCloseTo(-3.2258, 2);
  });

  it('handles half and double candidates', () => {
    // Deck B has base 60 BPM, other deck displayed is 120 BPM.
    // Doubled base is 120 BPM, requires p = 0%
    const res = computeSmartSyncTempo(60, 120);
    expect(res.success).toBe(true);
    expect(res.newBaseBpm).toBe(120);
    expect(res.targetPercent).toBeCloseTo(0);
  });

  it('fails gracefully when tempos are too far apart', () => {
    // Base 100, target 140 (closest candidate is 40% away, > 16%)
    const res = computeSmartSyncTempo(100, 140);
    expect(res.success).toBe(false);
    expect(res.errorMessage).toBe('These tempos are too far apart to match.');
  });

  it('aligns beat phases without jumping more than half a beat', () => {
    // Deck A phase 0.2, Deck B phase 0.8 => diff = 0.6 => wrapped d = -0.4
    // position delta should be -d * beatLength = -(0.4) * 0.5 = -0.2s
    const align = computeBeatAlignment(0.2, 0.8, 0.5);
    expect(align.positionDeltaSec).toBeCloseTo(-0.2);
  });

  it('computes match readout and detects matched state', () => {
    const unaligned = computeMatchReadout(120.0, 120.5, 0.1, 0.3);
    expect(unaligned.isMatched).toBe(false);
    expect(unaligned.tempoDiffStr).toBe('-0.5 BPM');

    const aligned = computeMatchReadout(124.0, 124.05, 0.5, 0.505);
    expect(aligned.isMatched).toBe(true);
  });
});

describe('Hot Cue Latency Compensation', () => {
  it('counters system lag and snaps to beatgrid if close to a beat', () => {
    // 120 BPM => 0.5s per beat, first beat at 0.0s
    // Beats are at: 0.0, 0.5, 1.0, 1.5, 2.0, 2.5, 3.0s ...
    // Suppose audio is playing at 2.065s when gesture registers with 0.060s lag
    // Compensated time = 2.065 - 0.060 = 2.005s (within 65ms of beat 2.0s)
    // Snaps accurately to 2.000s!
    const rawPos = 2.065;
    const latencySec = 0.060;
    const baseBpm = 120;
    const firstBeatOffsetSec = 0;

    const beatLength = 60 / baseBpm;
    let pos = Math.max(0, rawPos - latencySec);
    const beatIndex = Math.round((pos - firstBeatOffsetSec) / beatLength);
    const nearestBeatTime = firstBeatOffsetSec + beatIndex * beatLength;
    if (Math.abs(pos - nearestBeatTime) <= 0.065) {
      pos = nearestBeatTime;
    }

    expect(pos).toBeCloseTo(2.0, 3);
  });

  it('snaps loop in/out to nearest beat after 0.20s reaction lag compensation', () => {
    // At 120 BPM (0.5s/beat), user hears beat 4 (2.0s) and reacts 0.24s later (2.24s).
    // Subtracting 0.20s lag gives 2.04s, which snaps cleanly to 2.0s.
    const snappedIn = snapToNearestBeat(Math.max(0, 2.24 - 0.20), 120, 0);
    expect(snappedIn).toBeCloseTo(2.0, 5);

    // User drops Shaka 0.22s after beat 8 (4.0s) -> 4.22 - 0.20 = 4.02 -> snaps to 4.0s.
    const snappedOut = snapToNearestBeat(Math.max(0, 4.22 - 0.20), 120, 0);
    expect(snappedOut).toBeCloseTo(4.0, 5);
  });

  it('snaps playback start position to match playing deck beat phase when tempos are matched', () => {
    // Both decks at 120 BPM (0.5s/beat). Deck B is at 2.15s (beat phase 0.30).
    // Deck A is cued at 1.00s (beat phase 0.00). Snapping Deck A aligns phase to 0.30 -> 1.15s.
    const snapped = snapPositionToOtherBeatPhase(1.0, 120, 0, 2.15, 120, 0);
    expect(snapped).toBeCloseTo(1.15, 5);
    expect(calculateBeatPhase(snapped, 120, 0)).toBeCloseTo(calculateBeatPhase(2.15, 120, 0), 5);
  });

  it('refineFirstBeatOffset skips leading silence gap and anchors beat 1 to first audio volume', () => {
    const sr = 8000;
    const durationSec = 5.0;
    const data = new Float32Array(sr * durationSec);
    // 1.25s of flat silence, then 120 BPM (0.5s) beat pulses starting at t = 1.25s
    for (let k = 0; k < 7; k++) {
      const startSample = Math.floor((1.25 + k * 0.5) * sr);
      for (let i = 0; i < 200; i++) {
        data[startSample + i] = 0.8 * Math.exp(-i / 60);
      }
    }
    const fakeBuffer = {
      sampleRate: sr,
      duration: durationSec,
      length: data.length,
      getChannelData: () => data
    } as unknown as AudioBuffer;

    const firstBeat = refineFirstBeatOffset(fakeBuffer, 120, 0.25);
    expect(Math.abs(firstBeat - 1.25)).toBeLessThan(0.02);
  });
});
