import { BeatGridLine } from './beatgrid.ts';

export interface WaveformPeaks {
  mins: Float32Array;
  maxs: Float32Array;
  length: number;
}

export function computeWaveformPeaks(buffer: AudioBuffer, targetBuckets: number): WaveformPeaks {
  const buckets = Math.max(10, Math.floor(targetBuckets));
  const mins = new Float32Array(buckets);
  const maxs = new Float32Array(buckets);

  const numChannels = buffer.numberOfChannels;
  const channelData: Float32Array[] = [];
  for (let c = 0; c < numChannels; c++) {
    channelData.push(buffer.getChannelData(c));
  }

  const totalSamples = buffer.length;
  const samplesPerBucket = totalSamples / buckets;

  for (let i = 0; i < buckets; i++) {
    const startSample = Math.floor(i * samplesPerBucket);
    const endSample = Math.min(totalSamples, Math.floor((i + 1) * samplesPerBucket));

    let min = 1.0;
    let max = -1.0;

    for (let c = 0; c < numChannels; c++) {
      const data = channelData[c];
      // Sample a subset if bucket is large for performance
      const step = Math.max(1, Math.floor((endSample - startSample) / 200));
      for (let s = startSample; s < endSample; s += step) {
        const val = data[s];
        if (val < min) min = val;
        if (val > max) max = val;
      }
    }

    if (min > max) {
      min = 0;
      max = 0;
    }

    mins[i] = min;
    maxs[i] = max;
  }

  return { mins, maxs, length: buckets };
}

export function drawOverviewWaveform(
  canvas: HTMLCanvasElement,
  peaks: WaveformPeaks | null,
  progress: number, // 0 to 1
  deckColor: string,
  hotCueProgress?: number | null,
  loopProgress?: { inP: number; outP: number; active: boolean } | null
) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  if (!peaks || peaks.length === 0) {
    // Blank state with subtle line
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.07)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, h / 2);
    ctx.lineTo(w, h / 2);
    ctx.stroke();
    return;
  }

  const playheadX = Math.max(0, Math.min(w, progress * w));
  const midY = h / 2;
  const halfH = (h / 2) * 0.95;

  // 0. Loop Region Highlight (solid tint behind waveform)
  if (loopProgress && loopProgress.inP >= 0 && loopProgress.inP <= 1) {
    const startP = Math.max(0, Math.min(1, loopProgress.inP));
    const endP = Math.max(startP, Math.min(1, loopProgress.outP));
    const lx = Math.floor(startP * w);
    const rx = Math.floor(endP * w);
    const lw = Math.max(2, rx - lx);
    ctx.fillStyle = loopProgress.active ? 'rgba(16, 185, 129, 0.24)' : 'rgba(16, 185, 129, 0.15)';
    ctx.fillRect(lx, 0, lw, h);
    ctx.fillStyle = '#10B981';
    ctx.fillRect(lx, 0, 2, h);
    if (loopProgress.active || rx > lx + 2) {
      ctx.fillRect(Math.max(lx + 2, rx - 1), 0, 2, h);
    }
  }

  const bucketScale = peaks.length / w;

  // 1. Draw played portion (solid deckColor)
  ctx.fillStyle = deckColor;
  ctx.beginPath();
  for (let x = 0; x < playheadX; x++) {
    const bucketIdx = Math.floor(x * bucketScale);
    const min = peaks.mins[bucketIdx];
    const max = peaks.maxs[bucketIdx];
    const top = midY - max * halfH;
    const bottom = midY - min * halfH;
    ctx.fillRect(x, top, 1, Math.max(1, bottom - top));
  }

  // 2. Draw unplayed portion (35% opacity)
  ctx.save();
  ctx.globalAlpha = 0.35;
  ctx.fillStyle = deckColor;
  for (let x = Math.floor(playheadX); x < w; x++) {
    const bucketIdx = Math.floor(x * bucketScale);
    const min = peaks.mins[bucketIdx];
    const max = peaks.maxs[bucketIdx];
    const top = midY - max * halfH;
    const bottom = midY - min * halfH;
    ctx.fillRect(x, top, 1, Math.max(1, bottom - top));
  }
  ctx.restore();

  // 3. Playhead (2px in text color #ECE9E4)
  ctx.fillStyle = '#ECE9E4';
  ctx.fillRect(Math.floor(playheadX) - 1, 0, 2, h);

  // 4. Hot Cue Marker (bright cyan flag with '1')
  if (hotCueProgress !== undefined && hotCueProgress !== null && hotCueProgress >= 0 && hotCueProgress <= 1) {
    const cueX = Math.floor(hotCueProgress * w);
    ctx.fillStyle = '#00E5FF';
    ctx.fillRect(cueX - 1, 0, 2, h);
    ctx.beginPath();
    ctx.moveTo(cueX, 0);
    ctx.lineTo(cueX + 8, 0);
    ctx.lineTo(cueX, 8);
    ctx.fill();
    ctx.fillStyle = '#000000';
    ctx.font = 'bold 8px monospace';
    ctx.fillText('1', cueX + 1, 7);
  }
}

export interface CrossDeckBeatGuide {
  color: string;
  realWindowSec: number;
  beats: Array<{ realOffsetSec: number; isDownbeat: boolean }>;
}

function drawInvertedTriangle(
  ctx: CanvasRenderingContext2D,
  x: number,
  isDownbeat: boolean,
  color: string,
  filled: boolean
) {
  const halfW = isDownbeat ? 5 : 3.5;
  const height = isDownbeat ? 7 : 5;
  const topY = 1;
  ctx.beginPath();
  ctx.moveTo(x - halfW, topY);
  ctx.lineTo(x + halfW, topY);
  ctx.lineTo(x, topY + height);
  ctx.closePath();
  if (filled) {
    ctx.fillStyle = color;
    ctx.fill();
  } else {
    ctx.strokeStyle = color;
    ctx.lineWidth = isDownbeat ? 1.8 : 1.4;
    ctx.stroke();
  }
}

export function drawBeatViewWaveform(
  canvas: HTMLCanvasElement,
  buffer: AudioBuffer | null,
  currentPositionSec: number,
  windowDurationSec: number, // track-time window (~8s * playbackRate)
  beatLines: BeatGridLine[],
  deckColor: string,
  hotCueSec?: number | null,
  loopRegion?: { inSec: number; outSec: number; active: boolean } | null,
  crossDeckGuide?: CrossDeckBeatGuide | null
) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  const midY = h / 2;
  const halfH = (h / 2) * 0.90;
  const centerX = w / 2;

  if (!buffer) {
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.07)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, midY);
    ctx.lineTo(w, midY);
    ctx.stroke();

    // Center playhead
    ctx.fillStyle = '#ECE9E4';
    ctx.fillRect(centerX - 1, 0, 2, h);
    return;
  }

  const startTime = currentPositionSec - windowDurationSec / 2;
  const sampleRate = buffer.sampleRate;
  const totalSamples = buffer.length;
  const chData = buffer.getChannelData(0);

  // Draw waveform bars across window
  ctx.fillStyle = deckColor;
  const samplesPerPixel = (windowDurationSec * sampleRate) / w;

  for (let x = 0; x < w; x += 2) {
    const pixelTime = startTime + (x / w) * windowDurationSec;
    const sampleIdx = Math.floor(pixelTime * sampleRate);

    if (sampleIdx >= 0 && sampleIdx < totalSamples) {
      let min = 1.0;
      let max = -1.0;
      const count = Math.max(1, Math.floor(samplesPerPixel));
      const step = Math.max(1, Math.floor(count / 20));

      for (let s = 0; s < count; s += step) {
        const idx = sampleIdx + s;
        if (idx < totalSamples) {
          const val = chData[idx];
          if (val < min) min = val;
          if (val > max) max = val;
        }
      }

      if (min <= max) {
        const top = midY - max * halfH;
        const bottom = midY - min * halfH;
        ctx.fillRect(x, top, 2, Math.max(1, bottom - top));
      }
    }
  }

  // Draw beat grid lines + solid inverted triangles for this deck
  for (const line of beatLines) {
    const lineX = ((line.trackTimeSec - startTime) / windowDurationSec) * w;
    if (lineX >= 0 && lineX <= w) {
      if (line.isDownbeat) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.5)';
        ctx.fillRect(Math.floor(lineX) - 1, 8, 2, h - 8);
      } else {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.18)';
        ctx.fillRect(Math.floor(lineX), 6, 1, h - 6);
      }
      drawInvertedTriangle(ctx, lineX, line.isDownbeat, deckColor, true);
    }
  }

  // Draw other deck's hollow/outline inverted triangles (overlaps solid triangle when beat-matched)
  if (crossDeckGuide && crossDeckGuide.realWindowSec > 0) {
    for (const b of crossDeckGuide.beats) {
      const bx = centerX + (b.realOffsetSec / crossDeckGuide.realWindowSec) * w;
      if (bx >= 0 && bx <= w) {
        drawInvertedTriangle(ctx, bx, b.isDownbeat, crossDeckGuide.color, false);
      }
    }
  }

  // Fixed center playhead (2px in text color #ECE9E4)
  ctx.fillStyle = '#ECE9E4';
  ctx.fillRect(centerX - 1, 0, 2, h);

  // Hot Cue Marker on scrolling view
  if (hotCueSec !== undefined && hotCueSec !== null) {
    const cueX = ((hotCueSec - startTime) / windowDurationSec) * w;
    if (cueX >= 0 && cueX <= w) {
      ctx.fillStyle = '#00E5FF';
      ctx.fillRect(Math.floor(cueX) - 1, 0, 2, h);
      ctx.beginPath();
      ctx.moveTo(cueX, 0);
      ctx.lineTo(cueX + 10, 0);
      ctx.lineTo(cueX, 10);
      ctx.fill();
      ctx.fillStyle = '#000000';
      ctx.font = 'bold 9px monospace';
      ctx.fillText('1', cueX + 1, 8);
    }
  }

  // Loop Region Highlight on scrolling view
  if (loopRegion) {
    const startSec = loopRegion.inSec;
    const endSec = Math.max(startSec, loopRegion.outSec);
    const inX = ((startSec - startTime) / windowDurationSec) * w;
    const outX = ((endSec - startTime) / windowDurationSec) * w;
    const visStart = Math.max(0, inX);
    const visEnd = Math.min(w, outX);
    if (visEnd > visStart) {
      ctx.fillStyle = loopRegion.active ? 'rgba(16, 185, 129, 0.22)' : 'rgba(16, 185, 129, 0.14)';
      ctx.fillRect(visStart, 0, visEnd - visStart, h);
    }
    if (inX >= 0 && inX <= w) {
      ctx.fillStyle = '#10B981';
      ctx.fillRect(Math.floor(inX) - 1, 0, 2, h);
      ctx.font = 'bold 8px monospace';
      ctx.fillText('IN', Math.floor(inX) + 3, 9);
    }
    if ((loopRegion.active || endSec > startSec + 0.05) && outX >= 0 && outX <= w) {
      ctx.fillStyle = '#10B981';
      ctx.fillRect(Math.floor(outX) - 1, 0, 2, h);
      if (loopRegion.active) {
        ctx.font = 'bold 8px monospace';
        ctx.fillText('OUT', Math.max(2, Math.floor(outX) - 20), 9);
      }
    }
  }
}
