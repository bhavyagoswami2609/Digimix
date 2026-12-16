import { guess } from 'web-audio-beat-detector';

export interface BpmGuessResult {
  baseBpm: number;
  firstBeatOffsetSec: number;
}

export function refineFirstBeatOffset(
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

  // 1. Scan from t=0 to skip any flat silence/gap and find the first instance of audio output
  const onsetThresh = Math.max(0.015, peakRms * 0.10);
  let firstAudioBlock = 0;
  for (let b = 0; b < blockCount; b++) {
    if (rms[b] >= onsetThresh) {
      firstAudioBlock = b;
      break;
    }
  }

  // Find the attack peak within the first 50 ms of audio onset so soft fade-ins land on the transient
  const searchEndBlock = Math.min(blockCount - 1, firstAudioBlock + 10);
  let peakBlock = firstAudioBlock;
  for (let b = firstAudioBlock + 1; b <= searchEndBlock; b++) {
    if (rms[b] > rms[peakBlock]) {
      peakBlock = b;
    }
  }
  const anchorSec = (peakBlock * stepSamples) / sr;

  // 2. Micro-align within +/- 40 ms of anchorSec using repeating beat energy so intervals stay locked
  // without ever jumping off by a full beat.
  let bestOffset = anchorSec;
  let bestScore = -1;
  for (let deltaMs = -40; deltaMs <= 40; deltaMs += 5) {
    const candidate = anchorSec + deltaMs / 1000;
    if (candidate < 0) continue;

    let score = 0;
    for (let k = 0; k < 32; k++) {
      const t = candidate + k * beatLen;
      if (t >= buffer.duration - 0.02) break;
      const bIdx = Math.floor((t * sr) / stepSamples);
      if (bIdx >= 2 && bIdx + 1 < blockCount) {
        const pre = (rms[bIdx - 2] + rms[bIdx - 1]) * 0.5;
        const hit = Math.max(rms[bIdx], rms[bIdx + 1]);
        score += Math.max(0, hit - pre * 0.85) + hit * 0.25;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestOffset = candidate;
    }
  }

  return Math.max(0, bestOffset);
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
