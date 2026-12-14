import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { AUDIO_CONFIG, CONTROL_CONFIG } from '../src/config.ts';
import { appStore } from '../src/app/store.ts';
import {
  TUTORIAL_STEPS,
  TutorialController,
  TutorialStepId
} from '../src/app/tutorial.ts';
import { AudioEngine } from '../src/audio/engine.ts';
import { MatchReadoutUI } from '../src/ui/match-readout.ts';
import { GestureController, HandGestureVisualState } from '../src/gesture/controller.ts';
import {
  makeHandPose,
  makeTrackedHand,
  resetGestureTestState
} from './e2e/helpers/gesture-harness.ts';
import {
  installBrowserShims,
  teardownBrowserShims
} from './e2e/helpers/browser-shim.ts';

function createMockAudioBuffer(durationSec = 8.0, sampleRate = 44100): AudioBuffer {
  const length = Math.max(1, Math.round(durationSec * sampleRate));
  const ch0 = new Float32Array(length);
  const ch1 = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const s = 0.25 * Math.sin((2 * Math.PI * 220 * i) / sampleRate);
    ch0[i] = s;
    ch1[i] = s;
  }
  return {
    duration: length / sampleRate,
    length,
    numberOfChannels: 2,
    sampleRate,
    getChannelData(c: number) {
      return c === 1 ? ch1 : ch0;
    },
    copyFromChannel() {},
    copyToChannel() {}
  } as unknown as AudioBuffer;
}

function createFakeSynth() {
  return vi.fn(async () => ({
    A: {
      buffer: createMockAudioBuffer((16 * 60) / 124),
      name: 'Tutorial — Warm House (Am)',
      baseBpm: 124,
      firstBeatOffsetSec: 0
    },
    B: {
      buffer: createMockAudioBuffer((16 * 60) / 120),
      name: 'Tutorial — Melodic Arp (Am)',
      baseBpm: 120,
      firstBeatOffsetSec: 0
    }
  }));
}

function createMockAudioParam(initialValue = 0): AudioParam {
  const param = {
    value: initialValue,
    setValueAtTime(v: number) {
      param.value = v;
      return param;
    },
    linearRampToValueAtTime(v: number) {
      param.value = v;
      return param;
    },
    exponentialRampToValueAtTime(v: number) {
      param.value = v;
      return param;
    },
    setTargetAtTime(v: number) {
      param.value = v;
      return param;
    },
    cancelScheduledValues() {
      return param;
    }
  };
  return param as unknown as AudioParam;
}

class MockAudioContext {
  currentTime = 0;
  sampleRate = 44100;
  state: AudioContextState = 'running';
  destination = {} as AudioDestinationNode;
  baseLatency = 0.01;
  resume = vi.fn(async () => {
    this.state = 'running';
  });
  close = vi.fn(async () => {
    this.state = 'closed';
  });
  createGain(): GainNode {
    return {
      gain: createMockAudioParam(1),
      connect: vi.fn(),
      disconnect: vi.fn()
    } as unknown as GainNode;
  }
  createBiquadFilter(): BiquadFilterNode {
    return {
      type: 'lowshelf',
      frequency: createMockAudioParam(250),
      Q: createMockAudioParam(1),
      gain: createMockAudioParam(0),
      connect: vi.fn(),
      disconnect: vi.fn()
    } as unknown as BiquadFilterNode;
  }
  createDynamicsCompressor(): DynamicsCompressorNode {
    return {
      threshold: createMockAudioParam(-3),
      knee: createMockAudioParam(0),
      ratio: createMockAudioParam(20),
      attack: createMockAudioParam(0.003),
      release: createMockAudioParam(0.1),
      connect: vi.fn(),
      disconnect: vi.fn()
    } as unknown as DynamicsCompressorNode;
  }
  createBufferSource(): AudioBufferSourceNode {
    const src = {
      buffer: null as AudioBuffer | null,
      loop: false,
      loopStart: 0,
      loopEnd: 0,
      playbackRate: createMockAudioParam(1),
      onended: null as (() => void) | null,
      connect: vi.fn(),
      disconnect: vi.fn(),
      start: vi.fn(),
      stop: vi.fn()
    };
    return src as unknown as AudioBufferSourceNode;
  }
}

describe('M2: AppStore Tutorial Slice & Snapshot Actions', () => {
  beforeEach(() => {
    resetGestureTestState();
    appStore.resetTutorialState();
  });

  it('initializes tutorial state with expected defaults and avoids redundant notifications', () => {
    const tut = appStore.getState().tutorial;
    expect(tut).toEqual({
      isActive: false,
      stepIndex: 0,
      totalSteps: 14,
      isComplete: false,
      completionReason: null
    });

    const listener = vi.fn();
    const unsub = appStore.subscribe(listener);

    // Identical state is a strict no-op
    appStore.setTutorialState({ isActive: false, stepIndex: 0 });
    expect(listener).not.toHaveBeenCalled();

    // Clamps out-of-range stepIndex
    appStore.startTutorial(14);
    expect(listener).toHaveBeenCalledTimes(1);
    appStore.setTutorialState({ stepIndex: 999 });
    expect(appStore.getState().tutorial.stepIndex).toBe(13);

    appStore.advanceTutorialStep();
    expect(appStore.getState().tutorial).toEqual({
      isActive: false,
      stepIndex: 13,
      totalSteps: 14,
      isComplete: true,
      completionReason: 'completed'
    });

    appStore.exitTutorial();
    expect(appStore.getState().tutorial.completionReason).toBe('exited');
    expect(appStore.getState().tutorial.isComplete).toBe(false);

    appStore.resetTutorialState();
    expect(appStore.getState().tutorial).toEqual({
      isActive: false,
      stepIndex: 0,
      totalSteps: 14,
      isComplete: false,
      completionReason: null
    });

    unsub();
  });

  it('restoreDeckSnapshot atomically restores deck snapshot and clears transient flags', () => {
    const userBuffer = createMockAudioBuffer(12);
    appStore.setTransportPlaying('A', true);
    appStore.setActiveControl('A', 'volume');
    appStore.setNudge('A', 'faster', true);
    appStore.setBpmAnalysisState('A', true, false);
    appStore.setHotCue('A', 0.04);

    appStore.restoreDeckSnapshot('A', {
      file: { name: 'user-track.mp3', durationSec: 12, buffer: userBuffer },
      baseBpm: 126,
      firstBeatOffsetSec: 0.12,
      bpmDetectionFailed: false,
      hotCueSec: 3.5,
      currentPositionSec: 4.2,
      volume: 0.85,
      bass: 0.4,
      mid: 0.6,
      treble: 0.55,
      tempo: 0.52
    });

    const deckA = appStore.getState().decks.A;
    expect(deckA.file?.name).toBe('user-track.mp3');
    expect(deckA.file?.buffer).toBe(userBuffer);
    expect(deckA.baseBpm).toBe(126);
    expect(deckA.firstBeatOffsetSec).toBe(0.12);
    expect(deckA.bpmDetectionFailed).toBe(false);
    expect(deckA.hotCueSec).toBe(3.5);
    expect(deckA.currentPositionSec).toBe(4.2);
    expect(deckA.volume).toBe(0.85);
    expect(deckA.bass).toBe(0.4);
    expect(deckA.mid).toBe(0.6);
    expect(deckA.treble).toBe(0.55);
    expect(deckA.tempo).toBe(0.52);

    // Transient flags cleared
    expect(deckA.isPlaying).toBe(false);
    expect(deckA.isCueing).toBe(false);
    expect(deckA.hotCueAction).toBeNull();
    expect(deckA.hotCueLatencySec).toBeUndefined();
    expect(deckA.activeControl).toBeNull();
    expect(deckA.isNudgingSlower).toBe(false);
    expect(deckA.isNudgingFaster).toBe(false);
    expect(deckA.isAnalyzingBpm).toBe(false);
  });
});

describe('M2: MatchReadoutUI Tutorial vs Normal Behavior', () => {
  let readout: MatchReadoutUI | null = null;

  beforeEach(() => {
    installBrowserShims();
    resetGestureTestState();
    appStore.resetTutorialState();
  });

  afterEach(() => {
    readout?.destroy();
    readout = null;
    teardownBrowserShims();
  });

  it('preserves "--" when paused outside tutorial mode, and renders Tempo diff / Matched when paused inside tutorial mode', () => {
    const container = document.createElement('div');
    appStore.setDeckBpm('A', 124, 0);
    appStore.setDeckBpm('B', 120, 0);

    // Non-tutorial paused: always "--" even if tempo sliders match
    const matchTempoU = (124 / 120 - 1) * 100 / 32 + 0.5;
    appStore.setDeckControl('B', 'tempo', matchTempoU);
    readout = new MatchReadoutUI(container);
    expect(container.textContent).toContain('Tempo diff --');
    expect(container.textContent).toContain('Beat offset --');
    expect(container.innerHTML).not.toContain('style=');

    // Tutorial active, unmatched (124 vs 120) while paused
    appStore.setDeckControl('B', 'tempo', 0.5);
    appStore.startTutorial(14);
    readout.render();
    expect(container.textContent).toContain('Tempo diff +4.0 BPM');
    expect(container.textContent).toContain('Beat offset --');

    // Tutorial active, matched (124 vs 124) while paused
    appStore.setDeckControl('B', 'tempo', matchTempoU);
    readout.render();
    expect(container.querySelector('.match-matched')?.textContent).toBe('Matched');
    expect(container.innerHTML).not.toContain('style=');

    // Both playing in phase during tutorial uses full computeMatchReadout
    appStore.setTransportPlaying('A', true);
    appStore.setTransportPlaying('B', true);
    appStore.setDeckPosition('A', 0);
    appStore.setDeckPosition('B', 0);
    readout.render();
    expect(container.querySelector('.match-matched')?.textContent).toBe('Matched');
  });
});

describe('M2: TutorialController Lifecycle, Snapshot Preservation & 14 Interactive Steps', () => {
  let engine: AudioEngine;
  let fakeSynth: ReturnType<typeof createFakeSynth>;
  let controller: TutorialController;
  let gestureCtrl: GestureController;
  let unsubAudioSync: (() => void) | null = null;
  let originalAudioContext: unknown;

  beforeEach(() => {
    originalAudioContext = (globalThis as Record<string, unknown>).AudioContext;
    (globalThis as Record<string, unknown>).AudioContext = MockAudioContext;

    resetGestureTestState();
    appStore.resetTutorialState();

    engine = new AudioEngine();
    unsubAudioSync = appStore.subscribe((s) => engine.syncWithStore(s));
    fakeSynth = createFakeSynth();
    controller = new TutorialController({
      store: appStore,
      engine,
      synthesizeTracks: fakeSynth
    });
    gestureCtrl = new GestureController();
  });

  afterEach(() => {
    controller.exit();
    unsubAudioSync?.();
    unsubAudioSync = null;
    engine.destroy();
    (globalThis as Record<string, unknown>).AudioContext = originalAudioContext;
  });

  it('exports all 14 ordered step IDs and concise Hot Cue explanation on Step 12', () => {
    const expectedIds: TutorialStepId[] = [
      'match_tempo',
      'play',
      'pause',
      'restart',
      'volume',
      'bass',
      'mid',
      'treble',
      'quick_reset',
      'crossfader',
      'set_hotcue',
      'jump_hotcue',
      'cue_paused',
      'loop_in',
      'loop_out',
      'loop_exit',
      'gestures_menu'
    ];
    expect(TUTORIAL_STEPS.map((s) => s.id)).toEqual(expectedIds);
    const setHotCueStep = TUTORIAL_STEPS[10];
    expect(setHotCueStep.id).toBe('set_hotcue');
    expect(setHotCueStep.instruction.toLowerCase()).toContain('hot cue');
    expect(setHotCueStep.instruction.toLowerCase()).toContain('bookmark');
  });

  it('start(), replay preservation, and exit() restore user tracks cleanly across 0, 1, and 2 tracks', async () => {
    // Case A: 0 tracks loaded
    await controller.start();
    expect(appStore.getState().tutorial.isActive).toBe(true);
    expect(appStore.getState().tutorial.stepIndex).toBe(0);
    expect(appStore.getState().decks.A.baseBpm).toBe(124);
    expect(appStore.getState().decks.B.baseBpm).toBe(120);
    expect(engine.getDeck('A')?.getLoop()).toBe(true);
    expect(engine.getDeck('B')?.getLoop()).toBe(true);

    controller.exit();
    expect(appStore.getState().tutorial.isActive).toBe(false);
    expect(appStore.getState().tutorial.completionReason).toBe('exited');
    expect(appStore.getState().decks.A.file).toBeNull();
    expect(appStore.getState().decks.B.file).toBeNull();

    // Case B: 1 track loaded (A only)
    const userBufA = createMockAudioBuffer(14);
    engine.loadPreparedBuffer('A', {
      name: 'only-a.wav',
      buffer: userBufA,
      baseBpm: 128,
      firstBeatOffsetSec: 0.05
    });
    appStore.setDeckControl('A', 'volume', 0.62);
    await controller.start();
    expect(appStore.getState().decks.A.volume).toBe(AUDIO_CONFIG.DEFAULT_U.VOLUME);
    controller.exit();
    expect(appStore.getState().decks.A.file?.name).toBe('only-a.wav');
    expect(appStore.getState().decks.A.baseBpm).toBe(128);
    expect(appStore.getState().decks.A.volume).toBeCloseTo(0.62, 5);
    expect(appStore.getState().decks.B.file).toBeNull();

    // Case C: 2 tracks loaded + replay while active preserves original user tracks
    const userBufB = createMockAudioBuffer(16);
    engine.loadPreparedBuffer('B', {
      name: 'user-b.wav',
      buffer: userBufB,
      baseBpm: 118,
      firstBeatOffsetSec: 0.1
    });
    appStore.setDeckControl('B', 'bass', 0.33);
    appStore.setCrossfader(0.28);
    appStore.setHotCuePosition('B', 4.5);
    appStore.setMute(true);
    appStore.setTransportPlaying('A', true);

    await controller.start();
    expect(appStore.getState().isMuted).toBe(false);
    expect(appStore.getState().crossfader).toBe(AUDIO_CONFIG.DEFAULT_U.CROSSFADER);
    expect(appStore.getState().decks.A.isPlaying).toBe(false);

    // Advance & mutate state inside tutorial, then replay via restart()
    controller.skipStep();
    appStore.setDeckControl('A', 'mid', 0.9);
    await controller.restart();
    expect(appStore.getState().tutorial.stepIndex).toBe(0);
    expect(appStore.getState().decks.A.mid).toBe(AUDIO_CONFIG.DEFAULT_U.MID);

    // Exiting after replay MUST restore user's original tracks, not tutorial tracks
    controller.exit();
    expect(appStore.getState().decks.A.file?.name).toBe('only-a.wav');
    expect(appStore.getState().decks.A.file?.buffer).toBe(userBufA);
    expect(appStore.getState().decks.B.file?.name).toBe('user-b.wav');
    expect(appStore.getState().decks.B.file?.buffer).toBe(userBufB);
    expect(appStore.getState().decks.B.bass).toBeCloseTo(0.33, 5);
    expect(appStore.getState().decks.B.hotCueSec).toBe(4.5);
    expect(appStore.getState().crossfader).toBeCloseTo(0.28, 5);
    expect(appStore.getState().isMuted).toBe(true);
    expect(appStore.getState().decks.A.isPlaying).toBe(false);
    expect(engine.getDeck('A')?.getLoop()).toBe(false);
  });

  it('guards against stale async start() when exit() is called during synthesis', async () => {
    let resolveSynth!: (val: Awaited<ReturnType<typeof fakeSynth>>) => void;
    const deferredSynth = vi.fn(
      () =>
        new Promise<Awaited<ReturnType<typeof fakeSynth>>>((res) => {
          resolveSynth = res;
        })
    );
    const localController = new TutorialController({
      store: appStore,
      engine,
      synthesizeTracks: deferredSynth
    });

    const userBuf = createMockAudioBuffer(10);
    engine.loadPreparedBuffer('A', {
      name: 'keep-me.wav',
      buffer: userBuf,
      baseBpm: 122
    });

    const startPromise = localController.start();
    localController.exit();

    resolveSynth(await fakeSynth());
    await startPromise;

    expect(appStore.getState().tutorial.isActive).toBe(false);
    expect(appStore.getState().tutorial.completionReason).toBe('exited');
    expect(appStore.getState().decks.A.file?.name).toBe('keep-me.wav');
  });

  it('skipStep() advances through all 14 steps and completes cleanly on step 14', async () => {
    const userBuf = createMockAudioBuffer(10);
    engine.loadPreparedBuffer('A', {
      name: 'original.wav',
      buffer: userBuf,
      baseBpm: 125
    });

    const events: Array<{ id: string | null; active: boolean; complete: boolean }> = [];
    const unsub = controller.subscribe((step, tut) => {
      events.push({
        id: step?.id ?? null,
        active: tut.isActive,
        complete: tut.isComplete
      });
    });

    await controller.start();
    expect(controller.getCurrentStep()?.id).toBe('match_tempo');

    for (let i = 1; i < 17; i++) {
      controller.skipStep();
      expect(appStore.getState().tutorial.stepIndex).toBe(i);
      expect(controller.getCurrentStep()?.id).toBe(TUTORIAL_STEPS[i].id);
      if (TUTORIAL_STEPS[i].id === 'pause') {
        expect(
          appStore.getState().decks.A.isPlaying || appStore.getState().decks.B.isPlaying
        ).toBe(true);
      }
      if (TUTORIAL_STEPS[i].id === 'jump_hotcue') {
        expect(appStore.getState().decks.A.hotCueSec).not.toBeNull();
        expect(appStore.getState().decks.A.isPlaying).toBe(true);
      }
    }

    // Final skip completes tutorial and restores user track
    controller.skipStep();
    expect(appStore.getState().tutorial).toEqual({
      isActive: false,
      stepIndex: 16,
      totalSteps: 17,
      isComplete: true,
      completionReason: 'completed'
    });
    expect(controller.getCurrentStep()).toBeNull();
    expect(appStore.getState().decks.A.file?.name).toBe('original.wav');
    expect(events.at(-1)).toEqual({ id: null, active: false, complete: true });
    unsub();
  });

  it('validates all 14 interactive steps end-to-end via real GestureController frames & enforces preconditions', async () => {
    const userBufA = createMockAudioBuffer(15);
    const userBufB = createMockAudioBuffer(15);
    engine.loadPreparedBuffer('A', { name: 'stage-a.wav', buffer: userBufA, baseBpm: 122 });
    engine.loadPreparedBuffer('B', { name: 'stage-b.wav', buffer: userBufB, baseBpm: 122 });

    await controller.start();

    let now = 10_000;
    const stepFrame = (
      hands: ReturnType<typeof makeTrackedHand>[],
      dt = 40
    ): HandGestureVisualState[] => {
      now += dt;
      const visuals = gestureCtrl.processFrame(hands, now);
      controller.onStageFrame(visuals, appStore.getState());
      return visuals;
    };

    const waitClearHands = (guardMs = CONTROL_CONFIG.POST_GRAB_GUARD_MS + 50) => {
      // First advance past HAND_LOST_TIMEOUT_MS (250 ms) so active grabs release & arm guard
      stepFrame([], 300);
      // Then advance past POST_GRAB_GUARD_MS (700 ms) so triggers are unguarded
      stepFrame([], guardMs);
    };

    // -------------------------------------------------------------------------
    // Step 1: match_tempo (Peace on Deck B up until <= 0.1 BPM diff)
    // -------------------------------------------------------------------------
    expect(controller.getCurrentStep()?.id).toBe('match_tempo');
    stepFrame([makeTrackedHand(1, makeHandPose('peace', { palmX: 0.75, palmY: 0.60 }), { deckId: 'B', palmX: 0.75, palmY: 0.60 })]);
    for (let i = 1; i <= 45; i++) {
      if (controller.getCurrentStep()?.id !== 'match_tempo') break;
      const y = 0.60 - i * 0.0055;
      stepFrame([makeTrackedHand(1, makeHandPose('peace', { palmX: 0.75, palmY: y }), { deckId: 'B', palmX: 0.75, palmY: y })]);
    }
    expect(controller.getCurrentStep()?.id).toBe('play');
    waitClearHands();

    // -------------------------------------------------------------------------
    // Step 2: play (0 ms Thumbs up)
    // -------------------------------------------------------------------------
    const playVisuals = stepFrame([
      makeTrackedHand(1, makeHandPose('thumbs_up', { palmX: 0.25, palmY: 0.45 }), {
        deckId: 'A',
        palmX: 0.25,
        palmY: 0.45
      })
    ]);
    expect(playVisuals.some((v) => v.activeParameterLabel === 'PLAY/PAUSE' && v.triggerState === 'fired')).toBe(true);
    expect(controller.getCurrentStep()?.id).toBe('pause');

    // -------------------------------------------------------------------------
    // Step 3: pause (Holding thumbs_up must NOT false-complete; rest -> thumbs_up)
    // -------------------------------------------------------------------------
    stepFrame([
      makeTrackedHand(1, makeHandPose('thumbs_up', { palmX: 0.25, palmY: 0.45 }), {
        deckId: 'A',
        palmX: 0.25,
        palmY: 0.45
      })
    ]);
    expect(controller.getCurrentStep()?.id).toBe('pause');
    expect(controller.getCurrentStep()?.hint.toLowerCase()).toContain('rest');

    // Lower hand to rest zone (updates hint)
    stepFrame([
      makeTrackedHand(1, makeHandPose('open', { palmX: 0.25, palmY: 0.90 }), {
        deckId: 'A',
        palmX: 0.25,
        palmY: 0.90,
        isInRestZone: true
      })
    ]);
    expect(controller.getCurrentStep()?.id).toBe('pause');
    expect(controller.getCurrentStep()?.hint.toLowerCase()).toContain('now show thumbs up');

    // Fresh thumbs_up pauses Deck A and advances to restart
    stepFrame([
      makeTrackedHand(1, makeHandPose('thumbs_up', { palmX: 0.25, palmY: 0.45 }), {
        deckId: 'A',
        palmX: 0.25,
        palmY: 0.45
      })
    ]);
    expect(controller.getCurrentStep()?.id).toBe('restart');
    expect(appStore.getState().decks.A.isPlaying).toBe(false);
    expect(appStore.getState().decks.A.currentPositionSec).toBeGreaterThan(0);

    waitClearHands();

    // -------------------------------------------------------------------------
    // Step 4: restart (thumbs_up must NOT complete restart; rotate_left >= 55° does)
    // -------------------------------------------------------------------------
    stepFrame([
      makeTrackedHand(1, makeHandPose('thumbs_up', { palmX: 0.25, palmY: 0.45 }), {
        deckId: 'A',
        palmX: 0.25,
        palmY: 0.45
      })
    ]);
    expect(controller.getCurrentStep()?.id).toBe('restart');
    // Pause again via store (simulating user toggling play/pause) and rest before rotate_left
    appStore.setTransportPlaying('A', false);
    waitClearHands();

    stepFrame([
      makeTrackedHand(1, makeHandPose('rotate_left', { palmX: 0.25, palmY: 0.45 }), {
        deckId: 'A',
        palmX: 0.25,
        palmY: 0.45
      })
    ]);
    expect(controller.getCurrentStep()?.id).toBe('volume');

    waitClearHands();

    // -------------------------------------------------------------------------
    // Step 5: volume (pinch_index moved >= 0.05)
    // -------------------------------------------------------------------------
    stepFrame([makeTrackedHand(1, makeHandPose('pinch_index', { palmX: 0.25, palmY: 0.50 }), { deckId: 'A', palmX: 0.25, palmY: 0.50 })]);
    // Tiny jitter (< 0.05) must not pass
    stepFrame([makeTrackedHand(1, makeHandPose('pinch_index', { palmX: 0.25, palmY: 0.495 }), { deckId: 'A', palmX: 0.25, palmY: 0.495 })]);
    expect(controller.getCurrentStep()?.id).toBe('volume');
    stepFrame([makeTrackedHand(1, makeHandPose('pinch_index', { palmX: 0.25, palmY: 0.40 }), { deckId: 'A', palmX: 0.25, palmY: 0.40 })]);
    expect(controller.getCurrentStep()?.id).toBe('bass');

    waitClearHands();

    // -------------------------------------------------------------------------
    // Step 7: bass (pinch_middle moved >= 0.05)
    // -------------------------------------------------------------------------
    stepFrame([makeTrackedHand(1, makeHandPose('pinch_middle', { palmX: 0.25, palmY: 0.50 }), { deckId: 'A', palmX: 0.25, palmY: 0.50 })]);
    stepFrame([makeTrackedHand(1, makeHandPose('pinch_middle', { palmX: 0.25, palmY: 0.40 }), { deckId: 'A', palmX: 0.25, palmY: 0.40 })]);
    expect(controller.getCurrentStep()?.id).toBe('mid');

    waitClearHands();

    // -------------------------------------------------------------------------
    // Step 8: mid (pinch_ring moved >= 0.05)
    // -------------------------------------------------------------------------
    stepFrame([makeTrackedHand(1, makeHandPose('pinch_ring', { palmX: 0.25, palmY: 0.50 }), { deckId: 'A', palmX: 0.25, palmY: 0.50 })]);
    stepFrame([makeTrackedHand(1, makeHandPose('pinch_ring', { palmX: 0.25, palmY: 0.40 }), { deckId: 'A', palmX: 0.25, palmY: 0.40 })]);
    expect(controller.getCurrentStep()?.id).toBe('treble');

    waitClearHands();

    // -------------------------------------------------------------------------
    // Step 9: treble (pinch_pinky moved >= 0.05)
    // -------------------------------------------------------------------------
    stepFrame([makeTrackedHand(1, makeHandPose('pinch_pinky', { palmX: 0.25, palmY: 0.50 }), { deckId: 'A', palmX: 0.25, palmY: 0.50 })]);
    stepFrame([makeTrackedHand(1, makeHandPose('pinch_pinky', { palmX: 0.25, palmY: 0.40 }), { deckId: 'A', palmX: 0.25, palmY: 0.40 })]);
    expect(controller.getCurrentStep()?.id).toBe('quick_reset');

    waitClearHands();

    // -------------------------------------------------------------------------
    // Step 10: quick_reset (normal slider drag must NOT pass; double-tap pinch passes)
    // -------------------------------------------------------------------------
    stepFrame([makeTrackedHand(1, makeHandPose('pinch_index', { palmX: 0.25, palmY: 0.50 }), { deckId: 'A', palmX: 0.25, palmY: 0.50 })], 40);
    stepFrame([makeTrackedHand(1, makeHandPose('pinch_index', { palmX: 0.25, palmY: 0.45 }), { deckId: 'A', palmX: 0.25, palmY: 0.45 })], 40);
    stepFrame([makeTrackedHand(1, makeHandPose('open', { palmX: 0.25, palmY: 0.45 }), { deckId: 'A', palmX: 0.25, palmY: 0.45 })], 40);
    expect(controller.getCurrentStep()?.id).toBe('quick_reset');
    waitClearHands();

    // Tap 1: pinch_index (100ms) -> open
    stepFrame([makeTrackedHand(1, makeHandPose('pinch_index', { palmX: 0.25, palmY: 0.50 }), { deckId: 'A', palmX: 0.25, palmY: 0.50 })], 40);
    stepFrame([makeTrackedHand(1, makeHandPose('open', { palmX: 0.25, palmY: 0.50 }), { deckId: 'A', palmX: 0.25, palmY: 0.50 })], 100);
    expect(controller.getCurrentStep()?.id).toBe('quick_reset');

    // Tap 2 within 600ms: pinch_index (100ms) -> open => Reset
    stepFrame([makeTrackedHand(1, makeHandPose('pinch_index', { palmX: 0.25, palmY: 0.50 }), { deckId: 'A', palmX: 0.25, palmY: 0.50 })], 120);
    const resetVisuals = stepFrame([makeTrackedHand(1, makeHandPose('open', { palmX: 0.25, palmY: 0.50 }), { deckId: 'A', palmX: 0.25, palmY: 0.50 })], 100);
    expect(resetVisuals.some((v) => v.poseName === 'Reset' || v.activeParameterLabel === 'RESET')).toBe(true);
    expect(controller.getCurrentStep()?.id).toBe('crossfader');

    waitClearHands();

    // -------------------------------------------------------------------------
    // Step 11: crossfader (point + slide >= 0.05)
    // -------------------------------------------------------------------------
    stepFrame([makeTrackedHand(1, makeHandPose('point', { palmX: 0.30, palmY: 0.50 }), { deckId: 'A', palmX: 0.30, palmY: 0.50 })]);
    stepFrame([makeTrackedHand(1, makeHandPose('point', { palmX: 0.42, palmY: 0.50 }), { deckId: 'A', palmX: 0.42, palmY: 0.50 })]);
    expect(controller.getCurrentStep()?.id).toBe('set_hotcue');
    expect(appStore.getState().decks.A.hotCueSec).toBeNull();
    expect(appStore.getState().decks.A.currentPositionSec).toBeGreaterThan(0);

    waitClearHands();

    // -------------------------------------------------------------------------
    // Step 11: set_hotcue (Rock-On / spiderman_inward)
    // -------------------------------------------------------------------------
    stepFrame([makeTrackedHand(1, makeHandPose('spiderman_inward', { palmX: 0.25, palmY: 0.45 }), { deckId: 'A', palmX: 0.25, palmY: 0.45 })]);
    expect(controller.getCurrentStep()?.id).toBe('jump_hotcue');
    // Precondition for jump_hotcue only sets/plays the deck with hot cue (Deck A), leaving Deck B paused & un-cued
    expect(appStore.getState().decks.A.hotCueSec).not.toBeNull();
    expect(appStore.getState().decks.A.isPlaying).toBe(true);
    expect(appStore.getState().decks.B.hotCueSec).toBeNull();
    expect(appStore.getState().decks.B.isPlaying).toBe(false);

    waitClearHands();

    // -------------------------------------------------------------------------
    // Step 12: jump_hotcue (Spider-Man / spiderman_outward while playing)
    // -------------------------------------------------------------------------
    const jumpVisuals = stepFrame([
      makeTrackedHand(1, makeHandPose('spiderman_outward', { palmX: 0.25, palmY: 0.45 }), {
        deckId: 'A',
        palmX: 0.25,
        palmY: 0.45
      })
    ]);
    expect(jumpVisuals.some((v) => v.activeParameterLabel === 'HOT CUE' && v.triggerState === 'fired')).toBe(true);
    expect(controller.getCurrentStep()?.id).toBe('cue_paused');
    expect(appStore.getState().decks.A.isPlaying).toBe(false);

    waitClearHands();

    // -------------------------------------------------------------------------
    // Step 13: cue_paused (rotate_right >= 55° while paused, after hot cue is set)
    // -------------------------------------------------------------------------
    stepFrame([
      makeTrackedHand(1, makeHandPose('rotate_right', { palmX: 0.25, palmY: 0.45 }), {
        deckId: 'A',
        palmX: 0.25,
        palmY: 0.45
      })
    ]);
    expect(controller.getCurrentStep()?.id).toBe('loop_in');

    waitClearHands();

    // -------------------------------------------------------------------------
    // Step 14: loop_in (Shaka sign sets Loop In)
    // -------------------------------------------------------------------------
    stepFrame([
      makeTrackedHand(1, makeHandPose('shaka', { palmX: 0.25, palmY: 0.45 }), {
        deckId: 'A',
        palmX: 0.25,
        palmY: 0.45
      })
    ]);
    expect(appStore.getState().decks.A.loopInSec).not.toBeNull();
    expect(controller.getCurrentStep()?.id).toBe('loop_out');

    waitClearHands();

    // -------------------------------------------------------------------------
    // Step 15: loop_out (Shaka sign again closes loop & starts looping)
    // -------------------------------------------------------------------------
    appStore.setDeckPosition('A', (appStore.getState().decks.A.loopInSec ?? 0) + 2.0);
    stepFrame([
      makeTrackedHand(1, makeHandPose('shaka', { palmX: 0.25, palmY: 0.45 }), {
        deckId: 'A',
        palmX: 0.25,
        palmY: 0.45
      })
    ]);
    expect(appStore.getState().decks.A.loopActive).toBe(true);
    expect(controller.getCurrentStep()?.id).toBe('loop_exit');

    waitClearHands();

    // -------------------------------------------------------------------------
    // Step 16: loop_exit (Hold Shaka sign >= 550ms to exit loop)
    // -------------------------------------------------------------------------
    const shakaHoldHand = () => [
      makeTrackedHand(1, makeHandPose('shaka', { palmX: 0.25, palmY: 0.45 }), {
        deckId: 'A',
        palmX: 0.25,
        palmY: 0.45
      })
    ];
    stepFrame(shakaHoldHand(), 40);
    stepFrame(shakaHoldHand(), CONTROL_CONFIG.LOOP_EXIT_HOLD_MS + 50);
    expect(appStore.getState().decks.A.loopActive).toBe(false);
    expect(controller.getCurrentStep()?.id).toBe('gestures_menu');
    expect(appStore.getState().overlays.showGestures).toBe(false);

    waitClearHands();

    // -------------------------------------------------------------------------
    // Step 17: gestures_menu (Both open palms in upper frame for 1200ms)
    // -------------------------------------------------------------------------
    const twoOpenHands = () => [
      makeTrackedHand(1, makeHandPose('open', { palmX: 0.25, palmY: 0.35 }), { deckId: 'A', palmX: 0.25, palmY: 0.35 }),
      makeTrackedHand(2, makeHandPose('open', { palmX: 0.75, palmY: 0.35 }), { deckId: 'B', palmX: 0.75, palmY: 0.35 })
    ];
    // Frame 1 registers detectors for both hands; Frame 2 starts the 1200ms hold timer
    stepFrame(twoOpenHands(), 40);
    stepFrame(twoOpenHands(), 40);
    expect(appStore.getState().tutorial.isActive).toBe(true);
    // Hold past HELP_GESTURE_HOLD_MS (1200ms)
    stepFrame(twoOpenHands(), CONTROL_CONFIG.HELP_GESTURE_HOLD_MS + 50);

    expect(appStore.getState().overlays.showGestures).toBe(true);
    expect(appStore.getState().tutorial).toEqual({
      isActive: false,
      stepIndex: 16,
      totalSteps: 17,
      isComplete: true,
      completionReason: 'completed'
    });
    // Original user tracks restored
    expect(appStore.getState().decks.A.file?.name).toBe('stage-a.wav');
    expect(appStore.getState().decks.B.file?.name).toBe('stage-b.wav');
  });
});
