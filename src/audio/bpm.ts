import { guess } from 'web-audio-beat-detector';

export interface BpmGuessResult {
  baseBpm: number;
  firstBeatOffsetSec: number;
}

function refineFirstBeatOffset(
  buffer: AudioBuffer,
  bpm: number,
  initialOffsetSec: number
): number {
  const beatLen = 60 / bpm;
  if (!Number.isFinite(beatLen) || beatLen <= 0 || buffer.duration <= 0) {
    return Math.max(0, initialOffsetSec);
  }

  const ch = buffer.getChannelData(0);
  const sr = buffer.sampleRate;
  const stepSamples = Math.max(1, Math.floor(sr * 0.005)); // 5 ms blocks
  const blockCount = Math.floor(ch.length / stepSamples);
  if (blockCount < 10) return Math.max(0, initialOffsetSec);

  const rms = new Float32Array(blockCount);
  let peakRms = 0;
  for (let b = 0; b < blockCount; b++) {
    let sumSq = 0;
    const base = b * stepSamples;
    for (let i = 0; i < stepSamples; i += 2) {
      const v = ch[base + i];
      sumSq += v * v;
    }
    const val = Math.sqrt(sumSq / Math.ceil(stepSamples / 2));
    rms[b] = val;
    if (val > peakRms) peakRms = val;
  }

  if (peakRms <= 1e-4) return Math.max(0, initialOffsetSec);

  // Skip leading silence / low-level intro gaps before first real musical transient
  const onsetThresh = Math.max(0.015, peakRms * 0.14);
  let firstAudioBlock = 0;
  for (let b = 0; b < blockCount; b++) {
    if (rms[b] >= onsetThresh) {
      firstAudioBlock = b;
      break;
    }
  }
  const firstAudioSec = (firstAudioBlock * stepSamples) / sr;

  // Test candidate phases in [0, beatLen) anchored near initialOffsetSec and score onset energy
  const basePhase = ((initialOffsetSec % beatLen) + beatLen) % beatLen;
  const numCandidates = 24;
  let bestPhase = basePhase;
  let bestScore = -1;

  for (let c = 0; c < numCandidates; c++) {
    const phase = (c / numCandidates) * beatLen;
    let t = firstAudioSec - (firstAudioSec % beatLen) + phase;
    while (t < firstAudioSec - 0.02) t += beatLen;

    let score = 0;
    for (let k = 0; k < 24 && t < buffer.duration - 0.03; k++, t += beatLen) {
      const bIdx = Math.floor((t * sr) / stepSamples);
      if (bIdx >= 2 && bIdx + 2 < blockCount) {
        const pre = (rms[bIdx - 2] + rms[bIdx - 1]) * 0.5;
        const hit = Math.max(rms[bIdx], rms[bIdx + 1]);
        score += Math.max(0, hit - pre * 0.85) + hit * 0.35;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestPhase = phase;
    }
  }

  let firstBeat = firstAudioSec - (firstAudioSec % beatLen) + bestPhase;
  while (firstBeat < Math.max(0, firstAudioSec - 0.03)) {
    firstBeat += beatLen;
  }
  return Math.max(0, firstBeat);
}

export async function detectBpmAndOffset(buffer: AudioBuffer): Promise<BpmGuessResult> {
  try {
    const result = await guess(buffer);
    // Use unrounded tempo if available, otherwise bpm
    const rawBpm = (result as { tempo?: number; bpm?: number }).tempo ?? result.bpm;
    const offset = result.offset ?? 0;

    if (!rawBpm || isNaN(rawBpm) || rawBpm <= 0) {
      throw new Error('Invalid BPM result');
    }

    const refinedOffset = refineFirstBeatOffset(buffer, rawBpm, offset);

    return {
      baseBpm: rawBpm,
      firstBeatOffsetSec: refinedOffset
    };
  } catch (err) {
    console.warn('BPM detection failed:', err);
    throw err;
  }
}
