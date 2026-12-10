import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { AUDIO_CONFIG } from '../src/config.ts';
import { appStore } from '../src/app/store.ts';
import { DeckAudioNode } from '../src/audio/deck.ts';
import { AudioEngine } from '../src/audio/engine.ts';
import { computeSmartSyncTempo } from '../src/audio/sync.ts';
import { calculateBeatPhase } from '../src/audio/beatgrid.ts';
import * as bpmModule from '../src/audio/bpm.ts';
import {
  TUTORIAL_TRACK_SPECS,
  synthesizeTutorialTracks,
  captureMixerSnapshot,
  restoreMixerSnapshot
} from '../src/audio/tutorial-tracks.ts';

vi.mock('../src/audio/bpm.ts', () => ({
  detectBpmAndOffset: vi.fn(async () => ({ baseBpm: 128, firstBeatOffsetSec: 0 }))
}));

// --- Mock Web Audio Primitives for Pure Node Testing ---

function createMockAudioBuffer(durationSec = 8.0, sampleRate = 44100, channels = 2, fillValue = 0.25): AudioBuffer {
  const length = Math.max(1, Math.round(durationSec * sampleRate));
  const channelArrays = Array.from({ length: channels }, () => {
    const arr = new Float32Array(length);
    for (let i = 0; i < length; i++) {
      arr[i] = fillValue * Math.sin((2 * Math.PI * 220 * i) / sampleRate);
    }
    return arr;
  });

  return {
    duration: length / sampleRate,
    length,
    numberOfChannels: channels,
    sampleRate,
    getChannelData(channel: number) {
      return channelArrays[channel] ?? channelArrays[0];
    },
    copyFromChannel() {},
    copyToChannel() {}
  } as unknown as AudioBuffer;
}

interface MockAudioParamRecord {
  exponentialRamps: Array<{ value: number; endTime: number }>;
  linearRamps: Array<{ value: number; endTime: number }>;
  setValues: Array<{ value: number; startTime: number }>;
}

function createMockAudioParam(initialValue = 0, recorder?: MockAudioParamRecord): AudioParam {
  const param = {
    value: initialValue,
    setValueAtTime(value: number, startTime: number) {
      param.value = value;
      recorder?.setValues.push({ value, startTime });
      return param;
    },
    linearRampToValueAtTime(value: number, endTime: number) {
      param.value = value;
      recorder?.linearRamps.push({ value, endTime });
      return param;
    },
    exponentialRampToValueAtTime(value: number, endTime: number) {
      if (value <= 0) {
        throw new RangeError(`exponentialRampToValueAtTime requires positive target, got ${value}`);
      }
      param.value = value;
      recorder?.exponentialRamps.push({ value, endTime });
      return param;
    },
    setTargetAtTime(target: number) {
      param.value = target;
      return param;
    },
    cancelScheduledValues() {
      return param;
    }
  };
  return param as unknown as AudioParam;
}

interface MockSourceRecord {
  node: AudioBufferSourceNode;
  loop: boolean;
  loopStart: number;
  loopEnd: number;
  startedAt: Array<{ when?: number; offset?: number }>;
  stopped: boolean;
}

class MockAudioContext {
  currentTime = 0;
  sampleRate = 44100;
  state: AudioContextState = 'running';
  destination = {} as AudioDestinationNode;
  baseLatency = 0.01;
  createdSources: MockSourceRecord[] = [];
  decodeAudioDataResult: AudioBuffer = createMockAudioBuffer(10, 44100);

  resume = vi.fn(async () => {
    this.state = 'running';
  });

  close = vi.fn(async () => {
    this.state = 'closed';
  });

  decodeAudioData = vi.fn(async () => this.decodeAudioDataResult);

  createGain(): GainNode {
    return {
      gain: createMockAudioParam(1),
      connect: vi.fn(),
      disconnect: vi.fn()
    } as unknown as GainNode;
  }

  createBiquadFilter(): BiquadFilterNode {
    return {
      type: 'lowpass',
      frequency: createMockAudioParam(350),
      Q: createMockAudioParam(1),
      gain: createMockAudioParam(0),
      connect: vi.fn(),
      disconnect: vi.fn()
    } as unknown as BiquadFilterNode;
  }

  createDynamicsCompressor(): DynamicsCompressorNode {
    return {
      threshold: createMockAudioParam(-24),
      knee: createMockAudioParam(30),
      ratio: createMockAudioParam(12),
      attack: createMockAudioParam(0.003),
      release: createMockAudioParam(0.25),
      connect: vi.fn(),
      disconnect: vi.fn()
    } as unknown as DynamicsCompressorNode;
  }

  createMediaStreamDestination(): MediaStreamAudioDestinationNode {
    return {
      stream: { id: 'mock-stream' } as unknown as MediaStream,
      connect: vi.fn(),
      disconnect: vi.fn()
    } as unknown as MediaStreamAudioDestinationNode;
  }

  createBufferSource(): AudioBufferSourceNode {
    const rec: MockSourceRecord = {
      node: null as unknown as AudioBufferSourceNode,
      loop: false,
      loopStart: 0,
      loopEnd: 0,
      startedAt: [],
      stopped: false
    };

    const node = {
      buffer: null as AudioBuffer | null,
      playbackRate: createMockAudioParam(1),
      onended: null as (() => void) | null,
      get loop() {
        return rec.loop;
      },
      set loop(val: boolean) {
        rec.loop = val;
      },
      get loopStart() {
        return rec.loopStart;
      },
      set loopStart(val: number) {
        rec.loopStart = val;
      },
      get loopEnd() {
        return rec.loopEnd;
      },
      set loopEnd(val: number) {
        rec.loopEnd = val;
      },
      connect: vi.fn(),
      disconnect: vi.fn(),
      start: vi.fn((when?: number, offset?: number) => {
        rec.startedAt.push({ when, offset });
      }),
      stop: vi.fn(() => {
        rec.stopped = true;
      })
    };

    rec.node = node as unknown as AudioBufferSourceNode;
    this.createdSources.push(rec);
    return rec.node;
  }
}

interface RecordedOfflineContextStats {
  channels: number;
  length: number;
  sampleRate: number;
  oscillatorCount: number;
  bufferSourceCount: number;
  noiseBufferCreated: boolean;
  startTimes: number[];
  stopTimes: number[];
  paramRecord: MockAudioParamRecord;
  masterGainNode: GainNode | null;
}

function createMockOfflineContextFactory(opts: { includeCreateBuffer?: boolean } = {}) {
  const includeCreateBuffer = opts.includeCreateBuffer ?? true;
  const statsList: RecordedOfflineContextStats[] = [];

  const factory = (channels: number, length: number, sampleRate: number): OfflineAudioContext => {
    const paramRecord: MockAudioParamRecord = {
      exponentialRamps: [],
      linearRamps: [],
      setValues: []
    };
    const stats: RecordedOfflineContextStats = {
      channels,
      length,
      sampleRate,
      oscillatorCount: 0,
      bufferSourceCount: 0,
      noiseBufferCreated: false,
      startTimes: [],
      stopTimes: [],
      paramRecord,
      masterGainNode: null
    };
    statsList.push(stats);

    const destination = {} as AudioDestinationNode;

    const offlineCtx: Record<string, unknown> = {
      sampleRate,
      length,
      destination,
      createGain(): GainNode {
        const gainNode = {
          gain: createMockAudioParam(1, paramRecord),
          connect: vi.fn((target: unknown) => {
            if (target === destination && !stats.masterGainNode) {
              stats.masterGainNode = gainNode as unknown as GainNode;
            }
          }),
          disconnect: vi.fn()
        };
        return gainNode as unknown as GainNode;
      },
      createOscillator(): OscillatorNode {
        stats.oscillatorCount++;
        return {
          type: 'sine',
          frequency: createMockAudioParam(440, paramRecord),
          connect: vi.fn(),
          disconnect: vi.fn(),
          start: vi.fn((when = 0) => {
            stats.startTimes.push(when);
          }),
          stop: vi.fn((when = 0) => {
            stats.stopTimes.push(when);
          })
        } as unknown as OscillatorNode;
      },
      createBiquadFilter(): BiquadFilterNode {
        return {
          type: 'lowpass',
          frequency: createMockAudioParam(1000, paramRecord),
          Q: createMockAudioParam(1, paramRecord),
          gain: createMockAudioParam(0, paramRecord),
          connect: vi.fn(),
          disconnect: vi.fn()
        } as unknown as BiquadFilterNode;
      },
      startRendering: vi.fn(async () => {
        const arr = new Float32Array(length);
        // Deterministic non-silent waveform reflecting oscillator + noise activity
        for (let i = 0; i < length; i++) {
          arr[i] = 0.3 * Math.sin((2 * Math.PI * (stats.oscillatorCount + 110) * i) / sampleRate);
        }
        return {
          duration: length / sampleRate,
          length,
          numberOfChannels: channels,
          sampleRate,
          getChannelData: () => arr
        } as unknown as AudioBuffer;
      })
    };

    if (includeCreateBuffer) {
      offlineCtx.createBuffer = (numChannels: number, bufLen: number, sr: number) => {
        stats.noiseBufferCreated = true;
        return createMockAudioBuffer(bufLen / sr, sr, numChannels, 0);
      };
      offlineCtx.createBufferSource = () => {
        stats.bufferSourceCount++;
        return {
          buffer: null,
          connect: vi.fn(),
          disconnect: vi.fn(),
          start: vi.fn((when = 0) => {
            stats.startTimes.push(when);
          }),
          stop: vi.fn((when = 0) => {
            stats.stopTimes.push(when);
          })
        } as unknown as AudioBufferSourceNode;
      };
    }

    return offlineCtx as unknown as OfflineAudioContext;
  };

  return { factory, statsList };
}

function resetStoreDefaults() {
  for (const id of ['A', 'B'] as const) {
    appStore.setTransportPlaying(id, false);
    appStore.setNudge(id, 'slower', false);
    appStore.setNudge(id, 'faster', false);
    appStore.setHotCuePosition(id, null);
    appStore.setDeckFile(id, null);
    appStore.setDeckBpm(id, null, 0);
    appStore.setBpmAnalysisState(id, false, false);
    appStore.setDeckPosition(id, 0);
    appStore.setDeckControl(id, 'volume', AUDIO_CONFIG.DEFAULT_U.VOLUME);
    appStore.setDeckControl(id, 'bass', AUDIO_CONFIG.DEFAULT_U.BASS);
    appStore.setDeckControl(id, 'mid', AUDIO_CONFIG.DEFAULT_U.MID);
    appStore.setDeckControl(id, 'treble', AUDIO_CONFIG.DEFAULT_U.TREBLE);
    appStore.setDeckControl(id, 'tempo', AUDIO_CONFIG.DEFAULT_U.TEMPO);
    appStore.setActiveControl(id, null);
  }
  appStore.setCrossfader(AUDIO_CONFIG.DEFAULT_U.CROSSFADER);
  appStore.setActiveCrossfader(false);
  appStore.setMute(false);
}

describe('Tutorial Track Specs & Smart Sync Compatibility', () => {
  it('defines matching A-minor specs with 124 BPM on Deck A and 120 BPM on Deck B', () => {
    expect(TUTORIAL_TRACK_SPECS.A.baseBpm).toBe(124);
    expect(TUTORIAL_TRACK_SPECS.B.baseBpm).toBe(120);
    expect(TUTORIAL_TRACK_SPECS.A.firstBeatOffsetSec).toBe(0);
    expect(TUTORIAL_TRACK_SPECS.B.firstBeatOffsetSec).toBe(0);
    expect(TUTORIAL_TRACK_SPECS.A.key).toBe('Am');
    expect(TUTORIAL_TRACK_SPECS.B.key).toBe('Am');

    expect(TUTORIAL_TRACK_SPECS.A.durationSec).toBeCloseTo((16 * 60) / 124, 6);
    expect(TUTORIAL_TRACK_SPECS.B.durationSec).toBeCloseTo(8.0, 6);

    // Beat phase wraps cleanly right at loop end
    expect(calculateBeatPhase(0, TUTORIAL_TRACK_SPECS.A.baseBpm, 0)).toBeCloseTo(0, 6);
    expect(calculateBeatPhase(TUTORIAL_TRACK_SPECS.B.durationSec, TUTORIAL_TRACK_SPECS.B.baseBpm, 0)).toBeCloseTo(0, 6);
  });

  it('allows Deck B (120 BPM) to Smart Sync to Deck A (124 BPM) within ±16% tempo range', () => {
    const syncRes = computeSmartSyncTempo(TUTORIAL_TRACK_SPECS.B.baseBpm, TUTORIAL_TRACK_SPECS.A.baseBpm);
    expect(syncRes.success).toBe(true);
    expect(syncRes.newBaseBpm).toBe(120);
    expect(syncRes.targetPercent).toBeCloseTo(((124 / 120) - 1) * 100, 4);
    expect(syncRes.targetU).toBeGreaterThan(0.5);
    expect(syncRes.targetU).toBeLessThan(1.0);
  });
});

describe('synthesizeTutorialTracks', () => {
  const originalOffline = (globalThis as Record<string, unknown>).OfflineAudioContext;

  afterEach(() => {
    if (originalOffline === undefined) {
      delete (globalThis as Record<string, unknown>).OfflineAudioContext;
    } else {
      (globalThis as Record<string, unknown>).OfflineAudioContext = originalOffline;
    }
  });

  it('synthesizes distinct stereo buffers at default 44100 Hz and custom sample rates', async () => {
    const { factory, statsList } = createMockOfflineContextFactory({ includeCreateBuffer: true });
    const resultDefault = await synthesizeTutorialTracks(undefined, factory);

    expect(statsList).toHaveLength(2);
    expect(statsList[0].channels).toBe(2);
    expect(statsList[0].sampleRate).toBe(44100);
    expect(statsList[0].length).toBe(Math.round(TUTORIAL_TRACK_SPECS.A.durationSec * 44100));
    expect(statsList[1].channels).toBe(2);
    expect(statsList[1].sampleRate).toBe(44100);
    expect(statsList[1].length).toBe(Math.round(TUTORIAL_TRACK_SPECS.B.durationSec * 44100));

    expect(resultDefault.A.name).toBe(TUTORIAL_TRACK_SPECS.A.name);
    expect(resultDefault.A.baseBpm).toBe(124);
    expect(resultDefault.A.firstBeatOffsetSec).toBe(0);
    expect(resultDefault.B.name).toBe(TUTORIAL_TRACK_SPECS.B.name);
    expect(resultDefault.B.baseBpm).toBe(120);
    expect(resultDefault.B.firstBeatOffsetSec).toBe(0);

    // Distinct arrangements (different oscillator/percussion counts and non-silent audio)
    expect(statsList[0].oscillatorCount).toBeGreaterThan(10);
    expect(statsList[1].oscillatorCount).toBeGreaterThan(10);
    expect(statsList[0].oscillatorCount).not.toBe(statsList[1].oscillatorCount);
    expect(statsList[0].noiseBufferCreated).toBe(true);
    expect(statsList[1].noiseBufferCreated).toBe(true);

    const dataA = resultDefault.A.buffer.getChannelData(0);
    const dataB = resultDefault.B.buffer.getChannelData(0);
    expect(Math.max(...Array.from(dataA.slice(0, 500)))).toBeGreaterThan(0.05);
    expect(Math.max(...Array.from(dataB.slice(0, 500)))).toBeGreaterThan(0.05);

    // Custom 48kHz BaseAudioContext
    const customMock = createMockOfflineContextFactory();
    await synthesizeTutorialTracks({ sampleRate: 48000 } as BaseAudioContext, customMock.factory);
    expect(customMock.statsList[0].sampleRate).toBe(48000);
    expect(customMock.statsList[0].length).toBe(Math.round(TUTORIAL_TRACK_SPECS.A.durationSec * 48000));
  });

  it('enforces Web Audio DSP safety (positive exponential ramps, bounded start/stop, loop fades)', async () => {
    const { factory, statsList } = createMockOfflineContextFactory({ includeCreateBuffer: true });
    await synthesizeTutorialTracks(undefined, factory);

    for (let idx = 0; idx < statsList.length; idx++) {
      const stats = statsList[idx];
      const totalDuration = stats.length / stats.sampleRate;

      // Never pass <= 0 to exponentialRampToValueAtTime
      for (const ramp of stats.paramRecord.exponentialRamps) {
        expect(ramp.value).toBeGreaterThan(0);
      }

      // All source/oscillator start & stop times stay within [0, totalDuration]
      expect(stats.startTimes.length).toBe(stats.stopTimes.length);
      for (let i = 0; i < stats.startTimes.length; i++) {
        expect(stats.startTimes[i]).toBeGreaterThanOrEqual(0);
        expect(stats.stopTimes[i]).toBeLessThanOrEqual(totalDuration);
        expect(stats.stopTimes[i]).toBeGreaterThan(stats.startTimes[i]);
      }

      // Master loop gain fades in from 0 at t=0 and out to 0 at t=totalDuration
      expect(stats.masterGainNode).not.toBeNull();
      expect(stats.paramRecord.setValues[0]).toEqual({ value: 0, startTime: 0 });
      const lastLinear = stats.paramRecord.linearRamps.find(
        (r) => r.value === 0 && Math.abs(r.endTime - totalDuration) < 1e-6
      );
      expect(lastLinear).toBeDefined();
    }
  });

  it('falls back cleanly when OfflineAudioContext lacks createBuffer and throws if OfflineAudioContext is missing', async () => {
    const { factory, statsList } = createMockOfflineContextFactory({ includeCreateBuffer: false });
    const res = await synthesizeTutorialTracks(undefined, factory);
    expect(res.A.buffer.duration).toBeGreaterThan(7);
    expect(statsList[0].noiseBufferCreated).toBe(false);
    expect(statsList[0].oscillatorCount).toBeGreaterThan(20);

    // globalThis fallback
    const globalMock = createMockOfflineContextFactory();
    (globalThis as Record<string, unknown>).OfflineAudioContext = vi.fn(
      function (ch: number, len: number, sr: number) {
        return globalMock.factory(ch, len, sr);
      }
    );
    const resGlobal = await synthesizeTutorialTracks();
    expect(resGlobal.B.baseBpm).toBe(120);
    expect(globalMock.statsList).toHaveLength(2);

    // Missing OfflineAudioContext error
    delete (globalThis as Record<string, unknown>).OfflineAudioContext;
    await expect(synthesizeTutorialTracks()).rejects.toThrow(/OfflineAudioContext/i);
  });
});

describe('DeckAudioNode Looping, Buffer Reset & Hot Cue Restoration', () => {
  let ctx: MockAudioContext;
  let deck: DeckAudioNode;

  beforeEach(() => {
    ctx = new MockAudioContext();
    deck = new DeckAudioNode(ctx as unknown as AudioContext, 'A', ctx.createGain());
  });

  it('loops source, wraps position modulo duration, and suppresses onended while looping', () => {
    const buf = createMockAudioBuffer(8.0);
    const onEnded = vi.fn();
    deck.setOnEnded(onEnded);
    deck.setLoop(true);
    deck.setBuffer(buf);

    deck.play();
    expect(ctx.createdSources).toHaveLength(1);
    const src = ctx.createdSources[0];
    expect(src.loop).toBe(true);
    expect(src.loopStart).toBe(0);
    expect(src.loopEnd).toBeCloseTo(8.0, 5);

    ctx.currentTime = 11.5;
    expect(deck.getCurrentPosition()).toBeCloseTo(3.5, 5);
    expect(deck.getRemainingTime()).toBeCloseTo(4.5, 5);

    // Spurious/mock onended must not stop playback while loop=true
    src.node.onended?.(new Event('ended'));
    expect(deck.getIsPlaying()).toBe(true);
    expect(onEnded).not.toHaveBeenCalled();

    // Toggling loop off mid-playback re-anchors offset at wrapped 3.5s so position continues smoothly
    deck.setLoop(false);
    expect(deck.getLoop()).toBe(false);
    expect(src.loop).toBe(false);
    expect(deck.getCurrentPosition()).toBeCloseTo(3.5, 5);

    ctx.currentTime = 16.5; // +5.0s -> clamped at 8.0s because loop=false
    expect(deck.getCurrentPosition()).toBeCloseTo(8.0, 5);
    src.node.onended?.(new Event('ended'));
    expect(deck.getIsPlaying()).toBe(false);
    expect(onEnded).toHaveBeenCalledTimes(1);
  });

  it('wraps seek, applyNewRate, and jumpToPositionSmooth when looping', () => {
    const buf = createMockAudioBuffer(8.0);
    deck.setLoop(true);
    deck.setBuffer(buf);
    deck.play();

    // Seeking to exact duration wraps to 0 in loop mode
    deck.seek(8.0);
    expect(deck.getCurrentPosition()).toBeCloseTo(0, 5);
    expect(ctx.createdSources[1].startedAt[0].offset).toBeCloseTo(0, 5);

    // Playing past 1 loop then changing tempo wraps offset instead of letting it exceed duration
    ctx.currentTime = 10.25;
    deck.setTempoU(0.75); // +8%
    expect(deck.getCurrentPosition()).toBeCloseTo(2.25, 5);
    ctx.currentTime = 11.25; // +1.0s at 1.08x
    expect(deck.getCurrentPosition()).toBeCloseTo(3.33, 5);

    // Paused smooth jump wraps negative delta modulo duration
    deck.pause();
    deck.jumpToPositionSmooth(-0.5);
    expect(deck.getCurrentPosition()).toBeCloseTo(7.5, 5);
  });

  it('resets isPlaying on setBuffer, restores hotCuePoint via setHotCuePoint, and guards empty buffer calls', () => {
    // Empty buffer guards
    deck.restart();
    deck.jumpToHotCue();
    expect(deck.getIsPlaying()).toBe(false);

    const buf1 = createMockAudioBuffer(10.0);
    const buf2 = createMockAudioBuffer(6.0);
    deck.setBuffer(buf1);
    deck.play();
    expect(deck.getIsPlaying()).toBe(true);

    // Replacing buffer stops active playback and resets isPlaying = false
    deck.setBuffer(buf2);
    expect(deck.getIsPlaying()).toBe(false);
    expect(ctx.createdSources[0].stopped).toBe(true);

    // play() must work immediately on new buffer
    deck.play();
    expect(deck.getIsPlaying()).toBe(true);

    // setHotCuePoint restores cue without jumpToHotCue overwriting it
    deck.pause();
    deck.setHotCuePoint(2.75);
    expect(deck.getHotCue()).toBeCloseTo(2.75, 5);
    deck.jumpToHotCue();
    expect(deck.getHotCue()).toBeCloseTo(2.75, 5);
    expect(ctx.createdSources[2].startedAt[0].offset).toBeCloseTo(2.75, 5);
  });
});

describe('AudioEngine.loadPreparedBuffer, clearDeck & Stale BPM Race Guard', () => {
  const originalAudioContext = (globalThis as Record<string, unknown>).AudioContext;

  beforeEach(() => {
    resetStoreDefaults();
  });

  afterEach(() => {
    if (originalAudioContext === undefined) {
      delete (globalThis as Record<string, unknown>).AudioContext;
    } else {
      (globalThis as Record<string, unknown>).AudioContext = originalAudioContext;
    }
  });

  it('works cleanly when AudioContext is undefined in pure Node environments', () => {
    delete (globalThis as Record<string, unknown>).AudioContext;
    const engine = new AudioEngine();
    const buf = createMockAudioBuffer(8.0);

    engine.loadPreparedBuffer('A', {
      name: 'Tutorial — Warm House (Am)',
      buffer: buf,
      baseBpm: 124,
      firstBeatOffsetSec: 0,
      loop: true
    });

    const stateA = appStore.getState().decks.A;
    expect(stateA.file?.name).toBe('Tutorial — Warm House (Am)');
    expect(stateA.file?.buffer).toBe(buf);
    expect(stateA.baseBpm).toBe(124);
    expect(stateA.firstBeatOffsetSec).toBe(0);
    expect(stateA.isAnalyzingBpm).toBe(false);
    expect(stateA.bpmDetectionFailed).toBe(false);

    engine.clearDeck('A');
    const clearedA = appStore.getState().decks.A;
    expect(clearedA.file).toBeNull();
    expect(clearedA.baseBpm).toBeNull();
    expect(clearedA.bpmDetectionFailed).toBe(false);
    expect(clearedA.isAnalyzingBpm).toBe(false);
    expect(clearedA.currentPositionSec).toBe(0);
  });

  it('loads prepared buffer onto DeckAudioNode with loop and clears deck cleanly', () => {
    const mockCtx = new MockAudioContext();
    (globalThis as Record<string, unknown>).AudioContext = function () {
      return mockCtx;
    };

    const engine = new AudioEngine();
    const buf = createMockAudioBuffer(8.0);

    appStore.setHotCuePosition('B', 3.2);
    appStore.setTransportPlaying('B', true);

    engine.loadPreparedBuffer('B', {
      name: 'Tutorial — Melodic Arp (Am)',
      buffer: buf,
      baseBpm: 120,
      loop: true
    });

    const deckNodeB = engine.getDeck('B')!;
    expect(deckNodeB.getBuffer()).toBe(buf);
    expect(deckNodeB.getLoop()).toBe(true);
    expect(deckNodeB.getIsPlaying()).toBe(false);

    const stateB = appStore.getState().decks.B;
    expect(stateB.isPlaying).toBe(false);
    expect(stateB.hotCueSec).toBeNull();
    expect(stateB.baseBpm).toBe(120);
    expect(stateB.firstBeatOffsetSec).toBe(0);
    expect(stateB.file?.buffer).toBe(buf);

    engine.clearDeck('B');
    expect(deckNodeB.getBuffer()).toBeNull();
    expect(deckNodeB.getLoop()).toBe(false);
    expect(appStore.getState().decks.B.file).toBeNull();
    expect(appStore.getState().decks.B.bpmDetectionFailed).toBe(false);

    engine.destroy();
  });

  it('ignores stale async loadTrackFile decode/BPM results after loadPreparedBuffer or clearDeck', async () => {
    const mockCtx = new MockAudioContext();
    let resolveDecode!: (buf: AudioBuffer) => void;
    mockCtx.decodeAudioData = vi.fn(
      () =>
        new Promise<AudioBuffer>((resolve) => {
          resolveDecode = resolve;
        })
    );
    (globalThis as Record<string, unknown>).AudioContext = function () {
      return mockCtx;
    };

    const engine = new AudioEngine();
    const fakeFile = {
      name: 'slow-user-track.mp3',
      arrayBuffer: async () => new ArrayBuffer(8)
    } as unknown as File;

    // 1. Stale decodeAudioData interrupted by loadPreparedBuffer
    const loadPromise = engine.loadTrackFile('A', fakeFile);
    await vi.waitFor(() => expect(resolveDecode).toBeDefined());

    const tutorialBuf = createMockAudioBuffer(7.74);
    engine.loadPreparedBuffer('A', {
      name: 'Tutorial — Warm House (Am)',
      buffer: tutorialBuf,
      baseBpm: 124,
      loop: true
    });

    const staleUserBuf = createMockAudioBuffer(180);
    resolveDecode(staleUserBuf);
    await loadPromise;

    expect(engine.getDeck('A')?.getBuffer()).toBe(tutorialBuf);
    expect(appStore.getState().decks.A.file?.name).toBe('Tutorial — Warm House (Am)');
    expect(appStore.getState().decks.A.baseBpm).toBe(124);

    // 2. Stale detectBpmAndOffset interrupted by clearDeck
    let resolveBpm!: (res: { baseBpm: number; firstBeatOffsetSec: number }) => void;
    vi.mocked(bpmModule.detectBpmAndOffset).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveBpm = resolve;
        })
    );
    const decodedBuf = createMockAudioBuffer(120);
    mockCtx.decodeAudioData = vi.fn(async () => decodedBuf);

    await engine.loadTrackFile('B', fakeFile);
    await vi.waitFor(() => expect(resolveBpm).toBeDefined());

    engine.clearDeck('B');
    resolveBpm({ baseBpm: 135, firstBeatOffsetSec: 0.4 });
    await Promise.resolve();
    await Promise.resolve();

    expect(appStore.getState().decks.B.file).toBeNull();
    expect(appStore.getState().decks.B.baseBpm).toBeNull();
    expect(appStore.getState().decks.B.bpmDetectionFailed).toBe(false);

    engine.destroy();
  });
});

describe('captureMixerSnapshot & restoreMixerSnapshot', () => {
  const originalAudioContext = (globalThis as Record<string, unknown>).AudioContext;

  beforeEach(() => {
    resetStoreDefaults();
  });

  afterEach(() => {
    if (originalAudioContext === undefined) {
      delete (globalThis as Record<string, unknown>).AudioContext;
    } else {
      (globalThis as Record<string, unknown>).AudioContext = originalAudioContext;
    }
  });

  it('round-trips loaded user tracks, positions, hot cues, and mixer controls without AudioBuffer loss', () => {
    const mockCtx = new MockAudioContext();
    (globalThis as Record<string, unknown>).AudioContext = function () {
      return mockCtx;
    };

    const engine = new AudioEngine();
    engine.initContext();

    const userBufA = createMockAudioBuffer(210);
    const userBufB = createMockAudioBuffer(195);

    // Set up rich user mixer state
    engine.loadPreparedBuffer('A', {
      name: 'User Track A.mp3',
      buffer: userBufA,
      baseBpm: 128,
      firstBeatOffsetSec: 0.125,
      loop: false
    });
    engine.getDeck('A')!.seek(42.5);
    appStore.setDeckPosition('A', 42.5);
    engine.getDeck('A')!.setHotCuePoint(32.0);
    appStore.setHotCuePosition('A', 32.0);
    appStore.setDeckControl('A', 'volume', 0.85);
    appStore.setDeckControl('A', 'bass', 0.4);
    appStore.setDeckControl('A', 'mid', 0.6);
    appStore.setDeckControl('A', 'treble', 0.55);
    appStore.setDeckControl('A', 'tempo', 0.52);

    engine.loadPreparedBuffer('B', {
      name: 'User Track B.wav',
      buffer: userBufB,
      baseBpm: 126,
      firstBeatOffsetSec: 0.25,
      loop: false
    });
    engine.getDeck('B')!.seek(15.0);
    appStore.setDeckPosition('B', 15.0);
    appStore.setDeckControl('B', 'volume', 0.65);
    appStore.setDeckControl('B', 'bass', 0.3);
    appStore.setDeckControl('B', 'mid', 0.5);
    appStore.setDeckControl('B', 'treble', 0.7);
    appStore.setDeckControl('B', 'tempo', 0.45);

    appStore.setCrossfader(0.35);
    appStore.setMute(true);

    const snapshot = captureMixerSnapshot(appStore.getState());

    // Enter tutorial mode: overwrite decks, enable loop, start playback, mutate all controls
    const tutBufA = createMockAudioBuffer(7.74);
    const tutBufB = createMockAudioBuffer(8.0);
    engine.loadPreparedBuffer('A', {
      name: 'Tutorial — Warm House (Am)',
      buffer: tutBufA,
      baseBpm: 124,
      loop: true
    });
    engine.loadPreparedBuffer('B', {
      name: 'Tutorial — Melodic Arp (Am)',
      buffer: tutBufB,
      baseBpm: 120,
      loop: true
    });
    engine.getDeck('A')!.play();
    appStore.setTransportPlaying('A', true);
    appStore.setDeckControl('A', 'volume', 0.1);
    appStore.setCrossfader(0.9);
    appStore.setMute(false);

    // Snapshot isolation check
    expect(snapshot.decks.A.file?.name).toBe('User Track A.mp3');
    expect(snapshot.decks.A.volume).toBeCloseTo(0.85, 5);

    // Restore user mixer snapshot (note: no appStore.subscribe wired, testing standalone restoration!)
    restoreMixerSnapshot(snapshot, engine, appStore);

    const restored = appStore.getState();
    // Playback paused cleanly
    expect(restored.decks.A.isPlaying).toBe(false);
    expect(restored.decks.B.isPlaying).toBe(false);
    expect(engine.getDeck('A')!.getIsPlaying()).toBe(false);
    expect(engine.getDeck('B')!.getIsPlaying()).toBe(false);

    // Exact AudioBuffer identity & loop=false
    expect(restored.decks.A.file?.buffer).toBe(userBufA);
    expect(restored.decks.B.file?.buffer).toBe(userBufB);
    expect(engine.getDeck('A')!.getBuffer()).toBe(userBufA);
    expect(engine.getDeck('B')!.getBuffer()).toBe(userBufB);
    expect(engine.getDeck('A')!.getLoop()).toBe(false);
    expect(engine.getDeck('B')!.getLoop()).toBe(false);

    // Metadata, BPM, position, hotCue on both store and DeckAudioNode
    expect(restored.decks.A.baseBpm).toBe(128);
    expect(restored.decks.A.firstBeatOffsetSec).toBeCloseTo(0.125, 5);
    expect(restored.decks.A.currentPositionSec).toBeCloseTo(42.5, 5);
    expect(engine.getDeck('A')!.getCurrentPosition()).toBeCloseTo(42.5, 5);
    expect(restored.decks.A.hotCueSec).toBeCloseTo(32.0, 5);
    expect(engine.getDeck('A')!.getHotCue()).toBeCloseTo(32.0, 5);

    expect(restored.decks.B.baseBpm).toBe(126);
    expect(restored.decks.B.firstBeatOffsetSec).toBeCloseTo(0.25, 5);
    expect(restored.decks.B.currentPositionSec).toBeCloseTo(15.0, 5);
    expect(engine.getDeck('B')!.getCurrentPosition()).toBeCloseTo(15.0, 5);
    expect(restored.decks.B.hotCueSec).toBeNull();
    expect(engine.getDeck('B')!.getHotCue()).toBeNull();

    // Controls, crossfader, mute
    expect(restored.decks.A.volume).toBeCloseTo(0.85, 5);
    expect(restored.decks.A.bass).toBeCloseTo(0.4, 5);
    expect(restored.decks.A.mid).toBeCloseTo(0.6, 5);
    expect(restored.decks.A.treble).toBeCloseTo(0.55, 5);
    expect(restored.decks.A.tempo).toBeCloseTo(0.52, 5);
    expect(restored.decks.B.tempo).toBeCloseTo(0.45, 5);
    expect(restored.crossfader).toBeCloseTo(0.35, 5);
    expect(restored.isMuted).toBe(true);

    // Verify AudioNode playback rate was restored directly onto DeckAudioNode without store subscription
    expect(engine.getDeck('B')!.getBasePlaybackRate()).toBeCloseTo(1 + ((0.45 - 0.5) * 32) / 100, 5);

    engine.destroy();
  });

  it('restores empty decks and preserves bpmDetectionFailed flags accurately', () => {
    const mockCtx = new MockAudioContext();
    (globalThis as Record<string, unknown>).AudioContext = function () {
      return mockCtx;
    };

    const engine = new AudioEngine();
    engine.initContext();

    // Deck A: empty; Deck B: loaded file whose BPM detection failed
    const ambientBuf = createMockAudioBuffer(60);
    appStore.setDeckFile('B', { name: 'ambient-drone.mp3', durationSec: 60, buffer: ambientBuf });
    appStore.setDeckBpm('B', null, 0); // sets bpmDetectionFailed = true

    const snapshot = captureMixerSnapshot(appStore.getState());
    expect(snapshot.decks.A.file).toBeNull();
    expect(snapshot.decks.B.bpmDetectionFailed).toBe(true);

    // Load tutorial tracks on both decks
    engine.loadPreparedBuffer('A', {
      name: 'Tutorial — Warm House (Am)',
      buffer: createMockAudioBuffer(7.74),
      baseBpm: 124,
      loop: true
    });
    engine.loadPreparedBuffer('B', {
      name: 'Tutorial — Melodic Arp (Am)',
      buffer: createMockAudioBuffer(8.0),
      baseBpm: 120,
      loop: true
    });

    restoreMixerSnapshot(snapshot, engine, appStore);

    const state = appStore.getState();
    expect(state.decks.A.file).toBeNull();
    expect(state.decks.A.baseBpm).toBeNull();
    expect(state.decks.A.bpmDetectionFailed).toBe(false);
    expect(engine.getDeck('A')!.getBuffer()).toBeNull();

    expect(state.decks.B.file?.name).toBe('ambient-drone.mp3');
    expect(state.decks.B.file?.buffer).toBe(ambientBuf);
    expect(state.decks.B.baseBpm).toBeNull();
    expect(state.decks.B.bpmDetectionFailed).toBe(true);

    engine.destroy();
  });
});
