import { AUDIO_CONFIG } from '../config.ts';
import { tempoCurve } from '../audio/curves.ts';
import { audioEngine, AudioEngine } from '../audio/engine.ts';
import {
  captureMixerSnapshot,
  MixerSnapshot,
  restoreMixerSnapshot,
  synthesizeTutorialTracks
} from '../audio/tutorial-tracks.ts';
import type { HandGestureVisualState } from '../gesture/controller.ts';
import { appStore, AppState, DeckId, TutorialState } from './store.ts';

export type TutorialStepId =
  | 'match_tempo'
  | 'play'
  | 'pause'
  | 'restart'
  | 'cue_paused'
  | 'volume'
  | 'bass'
  | 'mid'
  | 'treble'
  | 'quick_reset'
  | 'crossfader'
  | 'set_hotcue'
  | 'jump_hotcue'
  | 'loop_in'
  | 'loop_out'
  | 'loop_exit'
  | 'gestures_menu';

export interface TutorialStepDef {
  index: number;
  stepNumber: number;
  id: TutorialStepId;
  title: string;
  gesture: string;
  instruction: string;
  hint: string;
}

export type TutorialListener = (step: TutorialStepDef | null, state: TutorialState) => void;

export interface TutorialControllerDeps {
  store?: typeof appStore;
  engine?: AudioEngine;
  synthesizeTracks?: typeof synthesizeTutorialTracks;
}

export const TUTORIAL_STEPS: readonly TutorialStepDef[] = [
  {
    index: 0,
    stepNumber: 1,
    id: 'match_tempo',
    title: 'Match Tempo',
    gesture: 'Peace sign on Deck B, move up/down',
    instruction: 'Hold Peace sign on Deck B and raise your hand until Match reads Matched.',
    hint: 'Deck A is 124 BPM; Deck B starts at 120 BPM.'
  },
  {
    index: 1,
    stepNumber: 2,
    id: 'play',
    title: 'Play',
    gesture: 'Thumbs up (0 ms)',
    instruction: 'Show Thumbs up over either deck to start playback.',
    hint: '0 ms trigger — fires immediately.'
  },
  {
    index: 2,
    stepNumber: 3,
    id: 'pause',
    title: 'Pause',
    gesture: 'Return to rest, then Thumbs up',
    instruction: 'Lower your hand to rest, then show Thumbs up to pause.',
    hint: 'Return hand to rest first, then show Thumbs up.'
  },
  {
    index: 3,
    stepNumber: 4,
    id: 'restart',
    title: 'Restart',
    gesture: 'Open hand tilted left ≥ 55° (paused)',
    instruction: 'While paused, tilt an open hand left ≥ 55° to return to 0:00 and stay paused.',
    hint: 'Requires a paused deck.'
  },
  {
    index: 4,
    stepNumber: 5,
    id: 'volume',
    title: 'Volume',
    gesture: 'Index pinch + move up/down',
    instruction: 'Pinch Thumb + Index and move up or down to adjust channel Volume.',
    hint: 'Move Volume at least 5% on either deck.'
  },
  {
    index: 5,
    stepNumber: 6,
    id: 'bass',
    title: 'Lows / Bass',
    gesture: 'Middle pinch + move up/down',
    instruction: 'Pinch Thumb + Middle and move up or down to shape Bass EQ.',
    hint: 'Move Bass at least 5% on either deck.'
  },
  {
    index: 6,
    stepNumber: 7,
    id: 'mid',
    title: 'Mids',
    gesture: 'Ring pinch + move up/down',
    instruction: 'Pinch Thumb + Ring and move up or down to adjust Mid EQ.',
    hint: 'Move Mid at least 5% on either deck.'
  },
  {
    index: 7,
    stepNumber: 8,
    id: 'treble',
    title: 'Highs / Treble',
    gesture: 'Pinky pinch + move up/down',
    instruction: 'Pinch Thumb + Pinky and move up or down to adjust Treble EQ.',
    hint: 'Move Treble at least 5% on either deck.'
  },
  {
    index: 8,
    stepNumber: 9,
    id: 'quick_reset',
    title: 'Quick Reset',
    gesture: 'Double-pinch same finger quickly',
    instruction: 'Double-pinch the same finger without moving to snap its control back to default.',
    hint: 'Two quick taps (< 350 ms) within 600 ms.'
  },
  {
    index: 9,
    stepNumber: 10,
    id: 'crossfader',
    title: 'Crossfader',
    gesture: 'One-finger point + slide left/right',
    instruction: 'Point with one index finger and slide left or right to blend Deck A and B.',
    hint: 'Move Crossfader at least 5%.'
  },
  {
    index: 10,
    stepNumber: 11,
    id: 'set_hotcue',
    title: 'Set Hot Cue',
    gesture: 'Rock-On (thumb tucked in)',
    instruction: 'Hot Cue saves an instant track bookmark. Show Rock-On (thumb tucked in) to set one.',
    hint: 'Keep your thumb tucked inward across the palm.'
  },
  {
    index: 11,
    stepNumber: 12,
    id: 'jump_hotcue',
    title: 'Jump to Hot Cue',
    gesture: 'Spider-Man (thumb out, playing)',
    instruction: 'While playing, show Spider-Man (thumb pointed out) to jump to your Hot Cue.',
    hint: 'Extend thumb outward while playback runs.'
  },
  {
    index: 12,
    stepNumber: 13,
    id: 'cue_paused',
    title: 'Cue (Paused)',
    gesture: 'Open hand tilted right ≥ 55° (paused)',
    instruction: 'While paused, tilt an open hand right ≥ 55° to jump to your Hot Cue and stay paused.',
    hint: 'Returns to your Hot Cue without playing.'
  },
  {
    index: 13,
    stepNumber: 14,
    id: 'loop_in',
    title: 'Loop In',
    gesture: 'Shaka sign (thumb + pinky out)',
    instruction: 'Show the Shaka sign (thumb and pinky extended) to mark Loop In. The track highlights as it moves.',
    hint: 'Works whether paused or playing.'
  },
  {
    index: 14,
    stepNumber: 15,
    id: 'loop_out',
    title: 'Loop Out',
    gesture: 'Shaka sign again',
    instruction: 'Show Shaka again after a few beats to close the loop and start looping.',
    hint: 'Drop to rest briefly, then show Shaka again.'
  },
  {
    index: 15,
    stepNumber: 16,
    id: 'loop_exit',
    title: 'Exit Loop',
    gesture: 'Hold Shaka sign (~0.6 s)',
    instruction: 'While looping, hold the Shaka sign until the hold bar fills to exit the loop.',
    hint: 'Holding prevents accidental loop exits.'
  },
  {
    index: 16,
    stepNumber: 17,
    id: 'gestures_menu',
    title: 'Gestures Menu',
    gesture: 'Both open palms in upper frame (1.2 s)',
    instruction: 'Hold both open palms in the upper frame for 1.2 s to open the Gestures menu.',
    hint: 'Release any active pinch first.'
  }
];

const CONTROL_DELTA_THRESHOLD = 0.05;

export class TutorialController {
  private readonly store: typeof appStore;
  private readonly engine: AudioEngine;
  private readonly synthesizeTracks: typeof synthesizeTutorialTracks;

  private listeners: Set<TutorialListener> = new Set();
  private snapshot: MixerSnapshot | null = null;
  private sessionToken = 0;
  private pendingStart = false;
  private initializedStepIndex: number | null = null;

  // Per-step runtime baselines & latches
  private step3BaselinePlaying: { A: boolean; B: boolean } = { A: false, B: false };
  private step3HasSeenRest = true;
  private step4BaselinePos: { A: number; B: number } = { A: 0, B: 0 };
  private step5BaselinePos: { A: number; B: number } = { A: 0, B: 0 };
  private stepControlBaseline: { A: number; B: number } = { A: 0, B: 0 };
  private step11BaselineCrossfader = AUDIO_CONFIG.DEFAULT_U.CROSSFADER;

  constructor(deps: TutorialControllerDeps = {}) {
    this.store = deps.store ?? appStore;
    this.engine = deps.engine ?? audioEngine;
    this.synthesizeTracks = deps.synthesizeTracks ?? synthesizeTutorialTracks;
  }

  async start(): Promise<void> {
    const token = ++this.sessionToken;
    this.pendingStart = true;

    const capturedHere = this.snapshot === null;
    if (capturedHere) {
      for (const id of ['A', 'B'] as const) {
        const node = this.engine.getDeck(id);
        if (node && node.getBuffer()) {
          this.store.setDeckPosition(id, node.getCurrentPosition());
        }
      }
      this.snapshot = captureMixerSnapshot(this.store.getState());
    }

    this.pauseBothDecks();

    try {
      const tracks = await this.synthesizeTracks(this.engine.getContext() ?? undefined);
      if (token !== this.sessionToken) return;

      this.engine.loadPreparedBuffer('A', { ...tracks.A, loop: true });
      this.engine.loadPreparedBuffer('B', { ...tracks.B, loop: true });

      // Ensure custom stores (if injected in tests) also reflect loaded track metadata
      if (this.store !== appStore) {
        this.store.setDeckFile('A', {
          name: tracks.A.name,
          durationSec: tracks.A.buffer.duration,
          buffer: tracks.A.buffer
        });
        this.store.setDeckBpm('A', tracks.A.baseBpm, tracks.A.firstBeatOffsetSec);
        this.store.setDeckFile('B', {
          name: tracks.B.name,
          durationSec: tracks.B.buffer.duration,
          buffer: tracks.B.buffer
        });
        this.store.setDeckBpm('B', tracks.B.baseBpm, tracks.B.firstBeatOffsetSec);
      }

      for (const id of ['A', 'B'] as const) {
        this.store.setTransportPlaying(id, false);
        this.store.setNudge(id, 'slower', false);
        this.store.setNudge(id, 'faster', false);
        this.store.setHotCuePosition(id, null);
        this.engine.getDeck(id)?.setHotCuePoint(null);
        this.store.setDeckPosition(id, 0);
        this.engine.getDeck(id)?.seek(0);
        this.store.setDeckControl(id, 'volume', AUDIO_CONFIG.DEFAULT_U.VOLUME);
        this.store.setDeckControl(id, 'bass', AUDIO_CONFIG.DEFAULT_U.BASS);
        this.store.setDeckControl(id, 'mid', AUDIO_CONFIG.DEFAULT_U.MID);
        this.store.setDeckControl(id, 'treble', AUDIO_CONFIG.DEFAULT_U.TREBLE);
        this.store.setDeckControl(id, 'tempo', AUDIO_CONFIG.DEFAULT_U.TEMPO);
        this.store.setActiveControl(id, null);
      }

      this.store.setCrossfader(AUDIO_CONFIG.DEFAULT_U.CROSSFADER);
      this.store.setActiveCrossfader(false);
      this.store.setMute(false);
      this.store.setGesturesOverlay(false);
      this.store.setTuningPanel(false);
      this.engine.applyMixerState?.(this.store.getState());

      this.enterStep(0, []);
      this.store.startTutorial(TUTORIAL_STEPS.length);
      this.notify();
    } catch (err) {
      if (capturedHere && token === this.sessionToken && this.snapshot !== null) {
        const snap = this.snapshot;
        this.snapshot = null;
        restoreMixerSnapshot(snap, this.engine, this.store);
      }
      throw err;
    } finally {
      if (token === this.sessionToken) {
        this.pendingStart = false;
      }
    }
  }

  async restart(): Promise<void> {
    return this.start();
  }

  exit(): void {
    const state = this.store.getState();
    if (!state.tutorial.isActive && this.snapshot === null && !this.pendingStart) {
      return;
    }

    this.sessionToken++;
    this.pendingStart = false;

    if (this.snapshot !== null) {
      const snap = this.snapshot;
      this.snapshot = null;
      restoreMixerSnapshot(snap, this.engine, this.store);
    } else {
      this.pauseBothDecks();
    }

    this.resetStepRuntime();
    this.store.exitTutorial();
    this.notify();
  }

  skipStep(): void {
    const tut = this.store.getState().tutorial;
    if (!tut.isActive) return;

    if (tut.stepIndex >= TUTORIAL_STEPS.length - 1) {
      this.complete();
      return;
    }

    const nextIndex = tut.stepIndex + 1;
    this.enterStep(nextIndex, []);
    this.store.setTutorialState({ stepIndex: nextIndex });
    this.notify();
  }

  onStageFrame(visuals: HandGestureVisualState[], state: AppState): void {
    if (!state.tutorial.isActive) return;

    const stepIndex = state.tutorial.stepIndex;
    const step = this.getStepAt(stepIndex);
    if (!step) return;

    let currentState = state;
    if (this.initializedStepIndex !== stepIndex) {
      this.enterStep(stepIndex, visuals);
      currentState = this.store.getState();
    }

    const completed = this.evaluateStep(step.id, visuals, currentState);
    if (!completed) return;

    if (stepIndex >= TUTORIAL_STEPS.length - 1) {
      this.complete();
      return;
    }

    const nextIndex = stepIndex + 1;
    this.enterStep(nextIndex, visuals);
    this.store.setTutorialState({ stepIndex: nextIndex });
    this.notify();
  }

  getCurrentStep(): TutorialStepDef | null {
    const tut = this.store.getState().tutorial;
    if (!tut.isActive) return null;
    const step = this.getStepAt(tut.stepIndex);
    if (!step) return null;
    if (step.id === 'pause') {
      return {
        ...step,
        hint: this.step3HasSeenRest
          ? 'Now show Thumbs up to pause.'
          : 'Return hand to rest first, then show Thumbs up.'
      };
    }
    return step;
  }

  getStepAt(index: number): TutorialStepDef | null {
    if (index < 0 || index >= TUTORIAL_STEPS.length) return null;
    return TUTORIAL_STEPS[index] ?? null;
  }

  subscribe(listener: TutorialListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private complete(): void {
    this.sessionToken++;
    this.pendingStart = false;

    if (this.snapshot !== null) {
      const snap = this.snapshot;
      this.snapshot = null;
      restoreMixerSnapshot(snap, this.engine, this.store);
    } else {
      this.pauseBothDecks();
    }

    this.resetStepRuntime();
    this.store.completeTutorial();
    this.notify();
  }

  private notify(): void {
    const step = this.getCurrentStep();
    const tut = this.store.getState().tutorial;
    for (const listener of this.listeners) {
      listener(step, tut);
    }
  }

  private resetStepRuntime(): void {
    this.initializedStepIndex = null;
    this.step3BaselinePlaying = { A: false, B: false };
    this.step3HasSeenRest = true;
    this.step4BaselinePos = { A: 0, B: 0 };
    this.step5BaselinePos = { A: 0, B: 0 };
    this.stepControlBaseline = { A: 0, B: 0 };
    this.step11BaselineCrossfader = AUDIO_CONFIG.DEFAULT_U.CROSSFADER;
  }

  private pauseBothDecks(): void {
    this.store.setTransportPlaying('A', false);
    this.store.setTransportPlaying('B', false);
    this.engine.getDeck('A')?.pause();
    this.engine.getDeck('B')?.pause();
  }

  private seekDeckSafely(deckId: DeckId, targetSec: number): void {
    const deck = this.store.getState().decks[deckId];
    const duration = deck.file?.durationSec ?? 0;
    let clamped = Math.max(0, targetSec);
    if (duration > 0) {
      if (clamped >= duration) {
        clamped = duration * 0.25;
      }
      if (clamped === 0 && targetSec > 0) {
        clamped = Math.min(targetSec, duration * 0.5);
      }
    }
    this.engine.getDeck(deckId)?.seek(clamped);
    this.store.setDeckPosition(deckId, clamped);
  }

  private enterStep(stepIndex: number, entryVisuals: HandGestureVisualState[]): void {
    const step = this.getStepAt(stepIndex);
    if (!step) return;
    this.initializedStepIndex = stepIndex;

    switch (step.id) {
      case 'match_tempo': {
        this.pauseBothDecks();
        break;
      }
      case 'play': {
        this.pauseBothDecks();
        break;
      }
      case 'pause': {
        let state = this.store.getState();
        if (!state.decks.A.isPlaying && !state.decks.B.isPlaying) {
          this.store.setTransportPlaying('A', true);
          this.engine.getDeck('A')?.play();
          state = this.store.getState();
        }
        this.step3BaselinePlaying = {
          A: state.decks.A.isPlaying,
          B: state.decks.B.isPlaying
        };
        const stillHoldingPlayPause = entryVisuals.some(
          (v) =>
            v.activeParameterLabel === 'PLAY/PAUSE' &&
            (v.triggerState === 'fired' || v.triggerState === 'latched')
        );
        this.step3HasSeenRest = !stillHoldingPlayPause;
        break;
      }
      case 'restart': {
        this.pauseBothDecks();
        for (const id of ['A', 'B'] as const) {
          const deck = this.store.getState().decks[id];
          if (deck.currentPositionSec <= 0.05) {
            this.seekDeckSafely(id, 1.5);
          }
        }
        const after = this.store.getState();
        this.step4BaselinePos = {
          A: after.decks.A.currentPositionSec,
          B: after.decks.B.currentPositionSec
        };
        break;
      }
      case 'cue_paused': {
        this.pauseBothDecks();
        for (const id of ['A', 'B'] as const) {
          const deck = this.store.getState().decks[id];
          const cueTarget = deck.hotCueSec ?? 0;
          if (Math.abs(deck.currentPositionSec - cueTarget) < 0.1) {
            const awayTarget = cueTarget > 0.5 ? 0 : 1.5;
            this.seekDeckSafely(id, awayTarget);
          }
        }
        const after = this.store.getState();
        this.step5BaselinePos = {
          A: after.decks.A.currentPositionSec,
          B: after.decks.B.currentPositionSec
        };
        break;
      }
      case 'volume': {
        const state = this.store.getState();
        this.stepControlBaseline = { A: state.decks.A.volume, B: state.decks.B.volume };
        break;
      }
      case 'bass': {
        const state = this.store.getState();
        this.stepControlBaseline = { A: state.decks.A.bass, B: state.decks.B.bass };
        break;
      }
      case 'mid': {
        const state = this.store.getState();
        this.stepControlBaseline = { A: state.decks.A.mid, B: state.decks.B.mid };
        break;
      }
      case 'treble': {
        const state = this.store.getState();
        this.stepControlBaseline = { A: state.decks.A.treble, B: state.decks.B.treble };
        break;
      }
      case 'quick_reset': {
        break;
      }
      case 'crossfader': {
        this.step11BaselineCrossfader = this.store.getState().crossfader;
        break;
      }
      case 'set_hotcue': {
        const state = this.store.getState();
        if (state.crossfader < 0.1 || state.crossfader > 0.9) {
          this.store.setCrossfader(AUDIO_CONFIG.DEFAULT_U.CROSSFADER);
        }
        for (const id of ['A', 'B'] as const) {
          this.engine.getDeck(id)?.setHotCuePoint(null);
          this.store.setHotCuePosition(id, null);
          const deck = this.store.getState().decks[id];
          if (deck.currentPositionSec <= 0.05) {
            this.seekDeckSafely(id, 1.0);
          }
        }
        break;
      }
      case 'jump_hotcue': {
        const state = this.store.getState();
        const hotCueDecks = (['A', 'B'] as const).filter((id) => state.decks[id].hotCueSec !== null);
        const targetDecks: readonly DeckId[] = hotCueDecks.length > 0 ? hotCueDecks : ['A'];

        for (const id of ['A', 'B'] as const) {
          const deck = this.store.getState().decks[id];
          if (targetDecks.includes(id)) {
            if (deck.hotCueSec === null) {
              const duration = deck.file?.durationSec ?? 0;
              const cuePos = duration > 0 ? Math.min(1.0, duration * 0.25) : 1.0;
              this.engine.getDeck(id)?.setHotCuePoint(cuePos);
              this.store.setHotCuePosition(id, cuePos);
            } else {
              this.engine.getDeck(id)?.setHotCuePoint(deck.hotCueSec);
            }
            this.store.setTransportPlaying(id, true);
            this.engine.getDeck(id)?.play();
          } else {
            this.store.setTransportPlaying(id, false);
            this.engine.getDeck(id)?.pause();
          }
        }
        break;
      }
      case 'loop_in': {
        for (const id of ['A', 'B'] as const) {
          this.engine.getDeck(id)?.clearLoopRegion();
          this.store.clearDeckLoop(id);
        }
        break;
      }
      case 'loop_out': {
        const state = this.store.getState();
        if (state.decks.A.loopInSec === null && state.decks.B.loopInSec === null) {
          this.seekDeckSafely('A', 1.0);
          this.store.setDeckLoopIn('A', 1.0);
          this.store.setTransportPlaying('A', true);
          this.engine.getDeck('A')?.play();
        }
        break;
      }
      case 'loop_exit': {
        const state = this.store.getState();
        if (!state.decks.A.loopActive && !state.decks.B.loopActive) {
          const inSec = state.decks.A.loopInSec ?? 1.0;
          const outSec = Math.max(inSec + 2.0, state.decks.A.currentPositionSec);
          this.store.setDeckLoopIn('A', inSec);
          this.store.setDeckLoopOut('A', outSec);
        }
        break;
      }
      case 'gestures_menu': {
        this.store.setGesturesOverlay(false);
        break;
      }
    }
  }

  private evaluateStep(
    stepId: TutorialStepId,
    visuals: HandGestureVisualState[],
    state: AppState
  ): boolean {
    switch (stepId) {
      case 'match_tempo': {
        const baseA = state.decks.A.baseBpm;
        const baseB = state.decks.B.baseBpm;
        if (!baseA || !baseB || baseA <= 0 || baseB <= 0) return false;
        const bpmA = baseA * tempoCurve(state.decks.A.tempo).playbackRate;
        const bpmB = baseB * tempoCurve(state.decks.B.tempo).playbackRate;
        return Math.abs(bpmA - bpmB) <= AUDIO_CONFIG.MATCH_TOLERANCE.BPM_DIFF;
      }

      case 'play': {
        return state.decks.A.isPlaying || state.decks.B.isPlaying;
      }

      case 'pause': {
        this.step3BaselinePlaying.A ||= state.decks.A.isPlaying;
        this.step3BaselinePlaying.B ||= state.decks.B.isPlaying;

        const stillHoldingPlayPause = visuals.some(
          (v) =>
            v.activeParameterLabel === 'PLAY/PAUSE' &&
            (v.triggerState === 'fired' || v.triggerState === 'latched')
        );

        if (!this.step3HasSeenRest) {
          if (!stillHoldingPlayPause) {
            this.step3HasSeenRest = true;
            this.notify();
          } else {
            return false;
          }
        }

        const deckAPaused = this.step3BaselinePlaying.A && !state.decks.A.isPlaying;
        const deckBPaused = this.step3BaselinePlaying.B && !state.decks.B.isPlaying;
        return this.step3HasSeenRest && (deckAPaused || deckBPaused);
      }

      case 'restart': {
        if (
          visuals.some(
            (v) => v.activeParameterLabel === 'RESTART' && v.triggerState === 'fired'
          )
        ) {
          return true;
        }
        const aRestarted =
          this.step4BaselinePos.A > 0 &&
          !state.decks.A.isPlaying &&
          state.decks.A.currentPositionSec === 0;
        const bRestarted =
          this.step4BaselinePos.B > 0 &&
          !state.decks.B.isPlaying &&
          state.decks.B.currentPositionSec === 0;
        return aRestarted || bRestarted;
      }

      case 'cue_paused': {
        if (
          visuals.some((v) => v.activeParameterLabel === 'CUE' && v.triggerState === 'fired')
        ) {
          return true;
        }
        const cueA = state.decks.A.hotCueSec ?? 0;
        const cueB = state.decks.B.hotCueSec ?? 0;
        const aCued =
          !state.decks.A.isPlaying &&
          this.step5BaselinePos.A !== cueA &&
          state.decks.A.currentPositionSec === cueA;
        const bCued =
          !state.decks.B.isPlaying &&
          this.step5BaselinePos.B !== cueB &&
          state.decks.B.currentPositionSec === cueB;
        return aCued || bCued;
      }

      case 'volume': {
        return (
          Math.abs(state.decks.A.volume - this.stepControlBaseline.A) >= CONTROL_DELTA_THRESHOLD ||
          Math.abs(state.decks.B.volume - this.stepControlBaseline.B) >= CONTROL_DELTA_THRESHOLD
        );
      }

      case 'bass': {
        return (
          Math.abs(state.decks.A.bass - this.stepControlBaseline.A) >= CONTROL_DELTA_THRESHOLD ||
          Math.abs(state.decks.B.bass - this.stepControlBaseline.B) >= CONTROL_DELTA_THRESHOLD
        );
      }

      case 'mid': {
        return (
          Math.abs(state.decks.A.mid - this.stepControlBaseline.A) >= CONTROL_DELTA_THRESHOLD ||
          Math.abs(state.decks.B.mid - this.stepControlBaseline.B) >= CONTROL_DELTA_THRESHOLD
        );
      }

      case 'treble': {
        return (
          Math.abs(state.decks.A.treble - this.stepControlBaseline.A) >= CONTROL_DELTA_THRESHOLD ||
          Math.abs(state.decks.B.treble - this.stepControlBaseline.B) >= CONTROL_DELTA_THRESHOLD
        );
      }

      case 'quick_reset': {
        return visuals.some(
          (v) => v.poseName === 'Reset' || v.activeParameterLabel === 'RESET'
        );
      }

      case 'crossfader': {
        return Math.abs(state.crossfader - this.step11BaselineCrossfader) >= CONTROL_DELTA_THRESHOLD;
      }

      case 'set_hotcue': {
        const hasSetVisual = visuals.some(
          (v) =>
            v.activeParameterLabel === 'HOT CUE' &&
            v.triggerState === 'fired' &&
            (v.poseName?.startsWith('Set Cue') || v.poseName === 'Cue Set')
        );
        return (
          hasSetVisual ||
          state.decks.A.hotCueAction === 'set' ||
          state.decks.B.hotCueAction === 'set' ||
          state.decks.A.hotCueSec !== null ||
          state.decks.B.hotCueSec !== null
        );
      }

      case 'jump_hotcue': {
        const hasJumpVisual = visuals.some(
          (v) =>
            v.activeParameterLabel === 'HOT CUE' &&
            v.triggerState === 'fired' &&
            (v.poseName === 'Hot Cue' || v.poseName === 'Cue Jumped')
        );
        return (
          hasJumpVisual ||
          state.decks.A.hotCueAction === 'jump' ||
          state.decks.B.hotCueAction === 'jump'
        );
      }

      case 'loop_in': {
        return state.decks.A.loopInSec !== null || state.decks.B.loopInSec !== null;
      }

      case 'loop_out': {
        return state.decks.A.loopActive || state.decks.B.loopActive;
      }

      case 'loop_exit': {
        return !state.decks.A.loopActive && !state.decks.B.loopActive;
      }

      case 'gestures_menu': {
        return state.overlays.showGestures === true;
      }
    }
  }
}

export const tutorialController = new TutorialController();
