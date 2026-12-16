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

  // Full-band RMS & 150 Hz low-pass RMS ("dum dum dum dum" kick/bass detector)
  const rms = new Float32Array(blockCount);
  const lowRms = new Float32Array(blockCount);
  const rc = 1 / (2 * Math.PI * 150);
  const dt = 1 / sr;
  const lpAlpha = dt / (rc + dt);
  let lpState = 0;

  let peakRms = 0;
  let peakLowRms = 0;
  for (let b = 0; b < blockCount; b++) {
    let sumSq = 0;
    let sumLowSq = 0;
    const base = b * stepSamples;
    for (let i = 0; i < stepSamples; i++) {
      const v = ch[base + i];
      lpState += lpAlpha * (v - lpState);
      if ((i & 1) === 0) {
        sumSq += v * v;
        sumLowSq += lpState * lpState;
      }
    }
    const n = Math.ceil(stepSamples / 2);
    const val = Math.sqrt(sumSq / n);
    const lowVal = Math.sqrt(sumLowSq / n);
    rms[b] = val;
    lowRms[b] = lowVal;
    if (val > peakRms) peakRms = val;
    if (lowVal > peakLowRms) peakLowRms = lowVal;
  }

  if (peakRms <= 1e-4) return Math.max(0, initialOffsetSec);

  // Stage 1: Skip leading flat/silent gap before the first real musical audio
  const onsetThresh = Math.max(0.015, peakRms * 0.12);
  let firstAudioBlock = 0;
  for (let b = 0; b < blockCount; b++) {
    if (rms[b] >= onsetThresh) {
      firstAudioBlock = b;
      break;
    }
  }
  const firstAudioSec = (firstAudioBlock * stepSamples) / sr;

  // Stage 2: Score repeating low-end kick transients ("dum dum dum dum") if track has bass energy
  const numCandidates = 48;
  let bestPhase = ((initialOffsetSec % beatLen) + beatLen) % beatLen;
  let usedKickPattern = false;

  if (peakLowRms > peakRms * 0.18) {
    // Find where the rhythmic kick body actually starts (can be after a quiet intro)
    const kickBodyThresh = peakLowRms * 0.35;
    let kickStartBlock = firstAudioBlock;
    for (let b = firstAudioBlock; b < blockCount; b++) {
      if (lowRms[b] >= kickBodyThresh) {
        kickStartBlock = b;
        break;
      }
    }
    const kickStartSec = (kickStartBlock * stepSamples) / sr;

    const scores = new Float64Array(numCandidates);
    let maxScore = -1;
    let sumScores = 0;
    let maxIdx = 0;

    for (let c = 0; c < numCandidates; c++) {
      const phase = (c / numCandidates) * beatLen;
      let t = kickStartSec - (kickStartSec % beatLen) + phase;
      while (t < kickStartSec - 0.02) t += beatLen;

      let score = 0;
      for (let k = 0; k < 48 && t < buffer.duration - 0.03; k++, t += beatLen) {
        const bIdx = Math.floor((t * sr) / stepSamples);
        if (bIdx >= 3 && bIdx + 2 < blockCount) {
          const pre = (lowRms[bIdx - 3] + lowRms[bIdx - 2] + lowRms[bIdx - 1]) / 3;
          const hit = Math.max(lowRms[bIdx], lowRms[bIdx + 1]);
          score += Math.max(0, hit - pre * 0.85) + hit * 0.30;
        }
      }
      scores[c] = score;
      sumScores += score;
      if (score > maxScore) {
        maxScore = score;
        maxIdx = c;
      }
    }

    const avgScore = sumScores / numCandidates;
    if (avgScore > 0 && maxScore > avgScore * 1.25) {
      bestPhase = (maxIdx / numCandidates) * beatLen;
      usedKickPattern = true;
    }
  }

  // Stage 3: Fallback to full-band RMS transient onset scoring if no clear kick pattern
  if (!usedKickPattern) {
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
