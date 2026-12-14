import { appStore, AppState, DeckId, DeckState } from '../app/store.ts';
import type { AudioEngine } from './engine.ts';

export type DeckFileInfo = NonNullable<DeckState['file']>;

export interface TutorialTrackSpec {
  id: 'A' | 'B';
  name: string;
  baseBpm: number;
  firstBeatOffsetSec: number;
  durationSec: number;
  key: string;
}

const BEATS_PER_LOOP = 16; // 4 bars of 4/4

export const TUTORIAL_TRACK_SPECS: { A: TutorialTrackSpec; B: TutorialTrackSpec } = {
  A: {
    id: 'A',
    name: 'Tutorial — Warm House (Am)',
    baseBpm: 124,
    firstBeatOffsetSec: 0,
    durationSec: (BEATS_PER_LOOP * 60) / 124,
    key: 'Am'
  },
  B: {
    id: 'B',
    name: 'Tutorial — Melodic Arp (Am)',
    baseBpm: 120,
    firstBeatOffsetSec: 0,
    durationSec: (BEATS_PER_LOOP * 60) / 120,
    key: 'Am'
  }
};

export interface DeckSnapshot {
  deckId: DeckId;
  file: DeckFileInfo | null;
  baseBpm: number | null;
  firstBeatOffsetSec: number;
  bpmDetectionFailed: boolean;
  hotCueSec: number | null;
  currentPositionSec: number;
  volume: number;
  bass: number;
  mid: number;
  treble: number;
  tempo: number;
  isMuted: boolean;
}

export interface MixerSnapshot {
  decks: {
    A: DeckSnapshot;
    B: DeckSnapshot;
  };
  crossfader: number;
}

export interface SynthesizedTrackResult {
  buffer: AudioBuffer;
  name: string;
  baseBpm: number;
  firstBeatOffsetSec: number;
}

const MIN_EXP_VALUE = 0.0001;

function createMulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createNoiseBuffer(offlineCtx: OfflineAudioContext, seed: number): AudioBuffer | null {
  if (typeof offlineCtx.createBuffer !== 'function' || typeof offlineCtx.createBufferSource !== 'function') {
    return null;
  }
  const sr = offlineCtx.sampleRate || 44100;
  const length = Math.max(1, Math.floor(sr));
  const noiseBuf = offlineCtx.createBuffer(1, length, sr);
  const data = noiseBuf.getChannelData(0);
  const rand = createMulberry32(seed);
  for (let i = 0; i < length; i++) {
    data[i] = rand() * 2 - 1;
  }
  return noiseBuf;
}

function createMasterLoopGain(offlineCtx: OfflineAudioContext, totalDuration: number): GainNode {
  const master = offlineCtx.createGain();
  const fadeInEnd = Math.min(0.002, totalDuration * 0.1);
  const fadeOutStart = Math.max(fadeInEnd, totalDuration - 0.008);

  master.gain.setValueAtTime(0, 0);
  master.gain.linearRampToValueAtTime(0.85, fadeInEnd);
  master.gain.setValueAtTime(0.85, fadeOutStart);
  master.gain.linearRampToValueAtTime(0, totalDuration);
  master.connect(offlineCtx.destination);
  return master;
}

function scheduleKick(
  offlineCtx: OfflineAudioContext,
  dest: AudioNode,
  startSec: number,
  totalDuration: number,
  peakGain = 0.45
): void {
  const safeEnd = totalDuration - 0.012;
  if (startSec < 0 || startSec >= safeEnd - 0.03) return;
  const endSec = Math.min(safeEnd, startSec + 0.28);

  const osc = offlineCtx.createOscillator();
  const gain = offlineCtx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(135, startSec);
  osc.frequency.exponentialRampToValueAtTime(48, Math.min(endSec, startSec + 0.085));

  gain.gain.setValueAtTime(MIN_EXP_VALUE, startSec);
  gain.gain.linearRampToValueAtTime(peakGain, Math.min(endSec, startSec + 0.004));
  gain.gain.exponentialRampToValueAtTime(MIN_EXP_VALUE, Math.max(startSec + 0.02, endSec - 0.01));
  gain.gain.linearRampToValueAtTime(0, endSec);

  osc.connect(gain);
  gain.connect(dest);
  osc.start(startSec);
  osc.stop(endSec);
}

function scheduleBassNote(
  offlineCtx: OfflineAudioContext,
  dest: AudioNode,
  freqHz: number,
  startSec: number,
  durationSec: number,
  totalDuration: number,
  peakGain = 0.24
): void {
  const safeEnd = totalDuration - 0.012;
  if (startSec < 0 || startSec >= safeEnd - 0.02) return;
  const endSec = Math.min(safeEnd, startSec + durationSec);

  const osc = offlineCtx.createOscillator();
  const filter = offlineCtx.createBiquadFilter();
  const gain = offlineCtx.createGain();

  osc.type = 'triangle';
  osc.frequency.setValueAtTime(freqHz, startSec);

  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(520, startSec);
  filter.Q.setValueAtTime(1.2, startSec);

  const attackEnd = Math.min(endSec, startSec + 0.01);
  const releaseStart = Math.max(attackEnd, endSec - 0.03);
  gain.gain.setValueAtTime(0, startSec);
  gain.gain.linearRampToValueAtTime(peakGain, attackEnd);
  gain.gain.setValueAtTime(peakGain * 0.85, releaseStart);
  gain.gain.linearRampToValueAtTime(0, endSec);

  osc.connect(filter);
  filter.connect(gain);
  gain.connect(dest);
  osc.start(startSec);
  osc.stop(endSec);
}

function scheduleChordStab(
  offlineCtx: OfflineAudioContext,
  dest: AudioNode,
  freqs: number[],
  startSec: number,
  durationSec: number,
  totalDuration: number,
  peakPerVoice = 0.06
): void {
  const safeEnd = totalDuration - 0.012;
  if (startSec < 0 || startSec >= safeEnd - 0.02) return;
  const endSec = Math.min(safeEnd, startSec + durationSec);

  const filter = offlineCtx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(2100, startSec);
  filter.frequency.exponentialRampToValueAtTime(750, endSec);

  const gain = offlineCtx.createGain();
  const attackEnd = Math.min(endSec, startSec + 0.008);
  const decayEnd = Math.max(attackEnd + 0.01, endSec - 0.01);
  gain.gain.setValueAtTime(MIN_EXP_VALUE, startSec);
  gain.gain.linearRampToValueAtTime(peakPerVoice, attackEnd);
  gain.gain.exponentialRampToValueAtTime(MIN_EXP_VALUE, decayEnd);
  gain.gain.linearRampToValueAtTime(0, endSec);

  filter.connect(gain);
  gain.connect(dest);

  for (const f of freqs) {
    const osc = offlineCtx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(f, startSec);
    osc.connect(filter);
    osc.start(startSec);
    osc.stop(endSec);
  }
}

function scheduleArpPluck(
  offlineCtx: OfflineAudioContext,
  dest: AudioNode,
  freqHz: number,
  startSec: number,
  durationSec: number,
  totalDuration: number,
  peakGain = 0.14
): void {
  const safeEnd = totalDuration - 0.012;
  if (startSec < 0 || startSec >= safeEnd - 0.02) return;
  const endSec = Math.min(safeEnd, startSec + durationSec);

  const osc = offlineCtx.createOscillator();
  const filter = offlineCtx.createBiquadFilter();
  const gain = offlineCtx.createGain();

  osc.type = 'triangle';
  osc.frequency.setValueAtTime(freqHz, startSec);

  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(3000, startSec);
  filter.frequency.exponentialRampToValueAtTime(950, endSec);

  const attackEnd = Math.min(endSec, startSec + 0.005);
  const decayEnd = Math.max(attackEnd + 0.01, endSec - 0.01);
  gain.gain.setValueAtTime(MIN_EXP_VALUE, startSec);
  gain.gain.linearRampToValueAtTime(peakGain, attackEnd);
  gain.gain.exponentialRampToValueAtTime(MIN_EXP_VALUE, decayEnd);
  gain.gain.linearRampToValueAtTime(0, endSec);

  osc.connect(filter);
  filter.connect(gain);
  gain.connect(dest);
  osc.start(startSec);
  osc.stop(endSec);
}

function schedulePercussion(
  offlineCtx: OfflineAudioContext,
  dest: AudioNode,
  noiseBuffer: AudioBuffer | null,
  startSec: number,
  durationSec: number,
  totalDuration: number,
  filterType: BiquadFilterType,
  cutoffHz: number,
  peakGain: number
): void {
  const safeEnd = totalDuration - 0.012;
  if (startSec < 0 || startSec >= safeEnd - 0.015) return;
  const endSec = Math.min(safeEnd, startSec + durationSec);

  const filter = offlineCtx.createBiquadFilter();
  filter.type = filterType;
  filter.frequency.setValueAtTime(cutoffHz, startSec);
  filter.Q.setValueAtTime(0.9, startSec);

  const gain = offlineCtx.createGain();
  const attackEnd = Math.min(endSec, startSec + 0.003);
  const decayEnd = Math.max(attackEnd + 0.005, endSec - 0.005);
  gain.gain.setValueAtTime(MIN_EXP_VALUE, startSec);
  gain.gain.linearRampToValueAtTime(peakGain, attackEnd);
  gain.gain.exponentialRampToValueAtTime(MIN_EXP_VALUE, decayEnd);
  gain.gain.linearRampToValueAtTime(0, endSec);

  filter.connect(gain);
  gain.connect(dest);

  if (noiseBuffer && typeof offlineCtx.createBufferSource === 'function') {
    const src = offlineCtx.createBufferSource();
    src.buffer = noiseBuffer;
    src.connect(filter);
    src.start(startSec);
    src.stop(endSec);
  } else {
    const osc = offlineCtx.createOscillator();
    osc.type = 'square';
    osc.frequency.setValueAtTime(cutoffHz, startSec);
    osc.connect(filter);
    osc.start(startSec);
    osc.stop(endSec);
  }
}

function renderDeckATrack(offlineCtx: OfflineAudioContext, spec: TutorialTrackSpec, length: number): void {
  const sampleRate = offlineCtx.sampleRate || 44100;
  const totalDuration = length / sampleRate;
  const beatSec = 60 / spec.baseBpm;
  const master = createMasterLoopGain(offlineCtx, totalDuration);
  const noiseBuffer = createNoiseBuffer(offlineCtx, 0xa124001);

  // 4-on-the-floor kick + offbeat hi-hat + subtle 16th ghost hat
  for (let beat = 0; beat < BEATS_PER_LOOP; beat++) {
    const beatTime = beat * beatSec;
    scheduleKick(offlineCtx, master, beatTime, totalDuration, 0.45);
    schedulePercussion(offlineCtx, master, noiseBuffer, beatTime + beatSec * 0.5, 0.075, totalDuration, 'highpass', 6000, 0.12);
    schedulePercussion(offlineCtx, master, noiseBuffer, beatTime + beatSec * 0.75, 0.035, totalDuration, 'highpass', 7200, 0.045);
  }

  // Warm A-minor offbeat/syncopated house bassline
  const bassNotesHz = [110.0, 110.0, 98.0, 130.81, 110.0, 87.31, 98.0, 82.41]; // A2, A2, G2, C3, A2, F2, G2, E2
  for (let bar = 0; bar < 4; bar++) {
    const barStart = bar * 4 * beatSec;
    const f1 = bassNotesHz[(bar * 2) % bassNotesHz.length];
    const f2 = bassNotesHz[(bar * 2 + 1) % bassNotesHz.length];
    scheduleBassNote(offlineCtx, master, f1, barStart + beatSec * 0.5, beatSec * 0.45, totalDuration, 0.25);
    scheduleBassNote(offlineCtx, master, f1, barStart + beatSec * 1.5, beatSec * 0.45, totalDuration, 0.24);
    scheduleBassNote(offlineCtx, master, f2, barStart + beatSec * 2.5, beatSec * 0.45, totalDuration, 0.25);
    scheduleBassNote(offlineCtx, master, f2, barStart + beatSec * 3.25, beatSec * 0.4, totalDuration, 0.21);
  }

  // Am7 -> Fmaj7 -> Dm7 -> Em7 warm chord stabs
  const chords: number[][] = [
    [220.0, 261.63, 329.63, 392.0], // Am7
    [174.61, 220.0, 261.63, 329.63], // Fmaj7
    [146.83, 174.61, 220.0, 261.63], // Dm7
    [164.81, 196.0, 246.94, 293.66] // Em7
  ];
  for (let bar = 0; bar < 4; bar++) {
    const barStart = bar * 4 * beatSec;
    const chord = chords[bar];
    scheduleChordStab(offlineCtx, master, chord, barStart + beatSec * 0.75, beatSec * 0.45, totalDuration, 0.055);
    scheduleChordStab(offlineCtx, master, chord, barStart + beatSec * 2.5, beatSec * 0.55, totalDuration, 0.06);
  }
}

function renderDeckBTrack(offlineCtx: OfflineAudioContext, spec: TutorialTrackSpec, length: number): void {
  const sampleRate = offlineCtx.sampleRate || 44100;
  const totalDuration = length / sampleRate;
  const beatSec = 60 / spec.baseBpm;
  const master = createMasterLoopGain(offlineCtx, totalDuration);
  const noiseBuffer = createNoiseBuffer(offlineCtx, 0xb120002);

  // Kick on 1 & 3, crisp bandpass snare/clap on 2 & 4, 16th shaker
  for (let beat = 0; beat < BEATS_PER_LOOP; beat++) {
    const beatTime = beat * beatSec;
    if (beat % 2 === 0) {
      scheduleKick(offlineCtx, master, beatTime, totalDuration, 0.4);
    } else {
      schedulePercussion(offlineCtx, master, noiseBuffer, beatTime, 0.11, totalDuration, 'bandpass', 1550, 0.22);
    }
    for (let sub = 0; sub < 4; sub++) {
      const subGain = sub % 2 === 0 ? 0.075 : 0.045;
      schedulePercussion(offlineCtx, master, noiseBuffer, beatTime + sub * (beatSec * 0.25), 0.04, totalDuration, 'highpass', 7000, subGain);
    }
  }

  // Rolling 8th-note A-minor bass
  const rollingBassHz = [110.0, 110.0, 130.81, 110.0, 98.0, 98.0, 146.83, 164.81];
  for (let step = 0; step < BEATS_PER_LOOP * 2; step++) {
    const t = step * (beatSec * 0.5);
    const freq = rollingBassHz[step % rollingBassHz.length];
    scheduleBassNote(offlineCtx, master, freq, t, beatSec * 0.36, totalDuration, 0.2);
  }

  // A-minor pentatonic melodic arp
  const arpNotesHz = [220.0, 261.63, 329.63, 392.0, 440.0, 329.63, 293.66, 261.63];
  for (let step = 0; step < BEATS_PER_LOOP * 2; step++) {
    const t = step * (beatSec * 0.5);
    const freq = arpNotesHz[(step + Math.floor(step / 8)) % arpNotesHz.length];
    scheduleArpPluck(offlineCtx, master, freq, t, beatSec * 0.38, totalDuration, 0.14);
  }
}

export async function synthesizeTutorialTracks(
  ctx?: BaseAudioContext,
  createOfflineContext?: (channels: number, length: number, sampleRate: number) => OfflineAudioContext
): Promise<{
  A: SynthesizedTrackResult;
  B: SynthesizedTrackResult;
}> {
  const sampleRate = ctx?.sampleRate && ctx.sampleRate > 0 ? ctx.sampleRate : 44100;

  const factory =
    createOfflineContext ??
    ((channels: number, length: number, sr: number) => {
      const globalAny = globalThis as unknown as {
        OfflineAudioContext?: typeof OfflineAudioContext;
        webkitOfflineAudioContext?: typeof OfflineAudioContext;
      };
      const OfflineCtor = globalAny.OfflineAudioContext ?? globalAny.webkitOfflineAudioContext;
      if (!OfflineCtor) {
        throw new Error('OfflineAudioContext is not available in this environment.');
      }
      return new OfflineCtor(channels, length, sr);
    });

  const lengthA = Math.round(TUTORIAL_TRACK_SPECS.A.durationSec * sampleRate);
  const offlineA = factory(2, lengthA, sampleRate);
  renderDeckATrack(offlineA, TUTORIAL_TRACK_SPECS.A, lengthA);
  const bufferA = await offlineA.startRendering();

  const lengthB = Math.round(TUTORIAL_TRACK_SPECS.B.durationSec * sampleRate);
  const offlineB = factory(2, lengthB, sampleRate);
  renderDeckBTrack(offlineB, TUTORIAL_TRACK_SPECS.B, lengthB);
  const bufferB = await offlineB.startRendering();

  return {
    A: {
      buffer: bufferA,
      name: TUTORIAL_TRACK_SPECS.A.name,
      baseBpm: TUTORIAL_TRACK_SPECS.A.baseBpm,
      firstBeatOffsetSec: TUTORIAL_TRACK_SPECS.A.firstBeatOffsetSec
    },
    B: {
      buffer: bufferB,
      name: TUTORIAL_TRACK_SPECS.B.name,
      baseBpm: TUTORIAL_TRACK_SPECS.B.baseBpm,
      firstBeatOffsetSec: TUTORIAL_TRACK_SPECS.B.firstBeatOffsetSec
    }
  };
}

function captureDeckSnapshot(deckId: DeckId, deck: DeckState, isMuted: boolean): DeckSnapshot {
  return {
    deckId,
    file: deck.file
      ? {
          name: deck.file.name,
          durationSec: deck.file.durationSec,
          buffer: deck.file.buffer
        }
      : null,
    baseBpm: deck.baseBpm,
    firstBeatOffsetSec: deck.firstBeatOffsetSec,
    bpmDetectionFailed: deck.bpmDetectionFailed,
    hotCueSec: deck.hotCueSec,
    currentPositionSec: deck.currentPositionSec,
    volume: deck.volume,
    bass: deck.bass,
    mid: deck.mid,
    treble: deck.treble,
    tempo: deck.tempo,
    isMuted
  };
}

export function captureMixerSnapshot(state: AppState): MixerSnapshot {
  return {
    decks: {
      A: captureDeckSnapshot('A', state.decks.A, state.isMuted),
      B: captureDeckSnapshot('B', state.decks.B, state.isMuted)
    },
    crossfader: state.crossfader
  };
}

export function restoreMixerSnapshot(
  snapshot: MixerSnapshot,
  engine: AudioEngine,
  store: typeof appStore
): void {
  // 1. Pause any active tutorial playback cleanly before mutating buffers
  store.setTransportPlaying('A', false);
  store.setTransportPlaying('B', false);
  engine.getDeck('A')?.pause();
  engine.getDeck('B')?.pause();

  // 2. Restore each deck's buffer, metadata, BPM, position, hot cue, and strip controls
  for (const deckId of ['A', 'B'] as const) {
    const snap = snapshot.decks[deckId];
    engine.cancelPendingLoad?.(deckId);
    store.setNudge(deckId, 'slower', false);
    store.setNudge(deckId, 'faster', false);

    const deckNode = engine.getDeck(deckId);
    if (!snap.file) {
      if (store === appStore) {
        engine.clearDeck(deckId);
      } else {
        deckNode?.clearLoopRegion();
        deckNode?.setLoop(false);
        deckNode?.setBuffer(null);
        store.clearDeckLoop(deckId);
        store.setTransportPlaying(deckId, false);
        store.setHotCuePosition(deckId, null);
        store.setDeckFile(deckId, null);
        store.setDeckBpm(deckId, null, 0);
        store.setBpmAnalysisState(deckId, false, false);
        store.setDeckPosition(deckId, 0);
      }
    } else {
      deckNode?.clearLoopRegion();
      deckNode?.setLoop(false);
      deckNode?.setBuffer(snap.file.buffer);
      store.clearDeckLoop(deckId);
      store.setDeckFile(deckId, {
        name: snap.file.name,
        durationSec: snap.file.durationSec,
        buffer: snap.file.buffer
      });

      if (snap.baseBpm !== null) {
        store.setDeckBpm(deckId, snap.baseBpm, snap.firstBeatOffsetSec);
      } else {
        store.setDeckBpm(deckId, null, snap.firstBeatOffsetSec);
        if (!snap.bpmDetectionFailed) {
          store.setBpmAnalysisState(deckId, false, false);
        }
      }

      const clampedPos =
        snap.file.durationSec > 0
          ? Math.max(0, Math.min(snap.file.durationSec, snap.currentPositionSec))
          : Math.max(0, snap.currentPositionSec);
      deckNode?.seek(clampedPos);
      store.setDeckPosition(deckId, clampedPos);

      deckNode?.setHotCuePoint(snap.hotCueSec);
      store.setHotCuePosition(deckId, snap.hotCueSec);
    }

    store.setDeckControl(deckId, 'volume', snap.volume);
    store.setDeckControl(deckId, 'bass', snap.bass);
    store.setDeckControl(deckId, 'mid', snap.mid);
    store.setDeckControl(deckId, 'treble', snap.treble);
    store.setDeckControl(deckId, 'tempo', snap.tempo);
    store.setActiveControl(deckId, null);
  }

  // 3. Restore global crossfader and mute state
  store.setCrossfader(snapshot.crossfader);
  store.setActiveCrossfader(false);
  store.setMute(snapshot.decks.A.isMuted);

  // 4. Push restored mixer controls to AudioEngine directly (works with or without store subscription)
  engine.applyMixerState?.(store.getState());
}
