import { AUDIO_CONFIG, CONTROL_CONFIG, POSE_CONFIG, VISION_CONFIG } from '../config.ts';

export type ScreenId = 'landing' | 'guide' | 'setup' | 'stage';
export type DeckId = 'A' | 'B';
export type DeckControl = 'volume' | 'bass' | 'mid' | 'treble' | 'tempo';
export type TutorialCompletionReason = 'completed' | 'exited' | null;

export interface TutorialState {
  isActive: boolean;
  stepIndex: number;
  totalSteps: number;
  isComplete: boolean;
  completionReason: TutorialCompletionReason;
}

export interface DeckSnapshotInput {
  file: DeckState['file'];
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
}

export interface DeckState {
  volume: number; // u in [0, 1]
  bass: number;   // u in [0, 1]
  mid: number;    // u in [0, 1]
  treble: number; // u in [0, 1]
  tempo: number;  // u in [0, 1]
  activeControl: DeckControl | null;
  isPlaying: boolean;
  isCueing: boolean;
  hotCueSec: number | null;
  hotCueAction: 'set' | 'jump' | null;
  hotCueLatencySec?: number;
  loopInSec: number | null;
  loopOutSec: number | null;
  loopActive: boolean;
  isNudgingSlower: boolean;
  isNudgingFaster: boolean;
  file: {
    name: string;
    durationSec: number;
    buffer: AudioBuffer | null;
  } | null;
  baseBpm: number | null;
  firstBeatOffsetSec: number;
  isAnalyzingBpm: boolean;
  bpmDetectionFailed: boolean;
  currentPositionSec: number;
}

export interface AppState {
  currentScreen: ScreenId;
  guideStep: number;
  guideSeen: boolean;
  decks: {
    A: DeckState;
    B: DeckState;
  };
  crossfader: number; // u in [0, 1]
  activeCrossfader: boolean;
  isMuted: boolean;
  recording: {
    isRecording: boolean;
    durationSec: number;
    includeVideo: boolean;
    recordedBlob: Blob | null;
    recordedMimeType: string | null;
    isSupported: boolean;
  };
  camera: {
    permission: 'prompt' | 'granted' | 'denied' | 'not-found' | 'mouse-only';
    isStreamActive: boolean;
    fps: number;
    trackingStatus: 'starting' | 'active' | 'lost' | 'failed' | 'disabled';
    latencyMs: number;
  };
  overlays: {
    showGestures: boolean;
    showTuning: boolean;
  };
  tuning: {
    sensitivity: number;
    smoothing: number; // minCutoff
    responsiveness: number; // beta
    grabDistance: number;
    releaseDistance: number;
    holdTimeMs: number;
    restZoneHeight: number;
    postGrabGuardMs: number;
  };
  tutorial: TutorialState;
  systemMessage: string | null;
}

const STORAGE_KEY_GUIDE_SEEN = 'deckhand_guide_seen';
const STORAGE_KEY_TUNING = 'deckhand_tuning_v1';

function loadSavedTuning() {
  const defaults = {
    sensitivity: CONTROL_CONFIG.DEFAULT_SENSITIVITY,
    smoothing: VISION_CONFIG.ONE_EURO_DEFAULTS.MIN_CUTOFF,
    responsiveness: VISION_CONFIG.ONE_EURO_DEFAULTS.BETA,
    grabDistance: POSE_CONFIG.PINCH_ENGAGE_DISTANCE,
    releaseDistance: POSE_CONFIG.PINCH_RELEASE_DISTANCE,
    holdTimeMs: CONTROL_CONFIG.DEFAULT_TRIGGER_HOLD_MS,
    restZoneHeight: CONTROL_CONFIG.DEFAULT_REST_ZONE_HEIGHT,
    postGrabGuardMs: CONTROL_CONFIG.POST_GRAB_GUARD_MS
  };
  try {
    const raw = localStorage.getItem(STORAGE_KEY_TUNING);
    if (raw) {
      const parsed = JSON.parse(raw);
      const merged = { ...defaults, ...parsed };
      if (!Number.isFinite(merged.postGrabGuardMs) || merged.postGrabGuardMs < 0) {
        merged.postGrabGuardMs = defaults.postGrabGuardMs;
      }
      return merged;
    }
  } catch {
    // ignore
  }
  return defaults;
}

function createInitialDeck(): DeckState {
  return {
    volume: AUDIO_CONFIG.DEFAULT_U.VOLUME,
    bass: AUDIO_CONFIG.DEFAULT_U.BASS,
    mid: AUDIO_CONFIG.DEFAULT_U.MID,
    treble: AUDIO_CONFIG.DEFAULT_U.TREBLE,
    tempo: AUDIO_CONFIG.DEFAULT_U.TEMPO,
    activeControl: null,
    isPlaying: false,
    isCueing: false,
    hotCueSec: null,
    hotCueAction: null,
    loopInSec: null,
    loopOutSec: null,
    loopActive: false,
    isNudgingSlower: false,
    isNudgingFaster: false,
    file: null,
    baseBpm: null,
    firstBeatOffsetSec: 0,
    isAnalyzingBpm: false,
    bpmDetectionFailed: false,
    currentPositionSec: 0
  };
}

export const initialState: AppState = {
  currentScreen: 'landing',
  guideStep: 0,
  guideSeen: typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY_GUIDE_SEEN) === 'true' : false,
  decks: {
    A: createInitialDeck(),
    B: createInitialDeck()
  },
  crossfader: AUDIO_CONFIG.DEFAULT_U.CROSSFADER,
  activeCrossfader: false,
  isMuted: false,
  recording: {
    isRecording: false,
    durationSec: 0,
    includeVideo: false,
    recordedBlob: null,
    recordedMimeType: null,
    isSupported: typeof window !== 'undefined' && typeof window.MediaRecorder !== 'undefined'
  },
  camera: {
    permission: 'prompt',
    isStreamActive: false,
    fps: 0,
    trackingStatus: 'starting',
    latencyMs: 0
  },
  overlays: {
    showGestures: false,
    showTuning: false
  },
  tuning: loadSavedTuning(),
  tutorial: {
    isActive: false,
    stepIndex: 0,
    totalSteps: 14,
    isComplete: false,
    completionReason: null
  },
  systemMessage: null
};

type Listener = (state: AppState) => void;

class Store {
  private state: AppState = { ...initialState };
  private listeners: Set<Listener> = new Set();

  getState(): AppState {
    return this.state;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify() {
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }

  // --- Screen State Machine ---
  setScreen(screen: ScreenId) {
    if (this.state.currentScreen === screen) return;
    this.state = {
      ...this.state,
      currentScreen: screen
    };
    this.notify();
  }

  setGuideStep(step: number) {
    this.state = {
      ...this.state,
      guideStep: Math.max(0, Math.min(3, step))
    };
    this.notify();
  }

  markGuideSeen() {
    try {
      localStorage.setItem(STORAGE_KEY_GUIDE_SEEN, 'true');
    } catch {
      // ignore
    }
    this.state = {
      ...this.state,
      guideSeen: true
    };
    this.notify();
  }

  // --- Deck Setters ---
  setDeckControl(deckId: DeckId, control: DeckControl, valueU: number) {
    const clamped = Math.max(0, Math.min(1, valueU));
    const deck = this.state.decks[deckId];
    if (deck[control] === clamped) return;

    this.state = {
      ...this.state,
      decks: {
        ...this.state.decks,
        [deckId]: {
          ...deck,
          [control]: clamped
        }
      }
    };
    this.notify();
  }

  setActiveControl(deckId: DeckId, control: DeckControl | null) {
    const deck = this.state.decks[deckId];
    if (deck.activeControl === control) return;
    this.state = {
      ...this.state,
      decks: {
        ...this.state.decks,
        [deckId]: {
          ...deck,
          activeControl: control
        }
      }
    };
    this.notify();
  }

  setTransportPlaying(deckId: DeckId, isPlaying: boolean) {
    const deck = this.state.decks[deckId];
    if (deck.isPlaying === isPlaying) return;
    this.state = {
      ...this.state,
      decks: {
        ...this.state.decks,
        [deckId]: {
          ...deck,
          isPlaying
        }
      }
    };
    this.notify();
  }

  restartTrack(deckId: DeckId) {
    const deck = this.state.decks[deckId];
    this.state = {
      ...this.state,
      decks: {
        ...this.state.decks,
        [deckId]: {
          ...deck,
          currentPositionSec: 0,
          isPlaying: false
        }
      }
    };
    this.notify();
  }

  jumpHotCuePaused(deckId: DeckId) {
    const deck = this.state.decks[deckId];
    const target = deck.hotCueSec !== null ? deck.hotCueSec : 0;
    this.state = {
      ...this.state,
      decks: {
        ...this.state.decks,
        [deckId]: {
          ...deck,
          currentPositionSec: target,
          isPlaying: false
        }
      }
    };
    this.notify();
  }

  triggerCue(deckId: DeckId) {
    const deck = this.state.decks[deckId];
    this.state = {
      ...this.state,
      decks: {
        ...this.state.decks,
        [deckId]: {
          ...deck,
          isPlaying: false,
          isCueing: true
        }
      }
    };
    this.notify();
    // Reset cueing pulse flag after 100ms
    setTimeout(() => {
      this.state = {
        ...this.state,
        decks: {
          ...this.state.decks,
          [deckId]: {
            ...this.state.decks[deckId],
            isCueing: false
          }
        }
      };
      this.notify();
    }, 100);
  }

  setHotCue(deckId: DeckId, latencyOffsetSec = 0) {
    const deck = this.state.decks[deckId];
    this.state = {
      ...this.state,
      decks: {
        ...this.state.decks,
        [deckId]: {
          ...deck,
          hotCueAction: 'set',
          hotCueLatencySec: latencyOffsetSec
        }
      }
    };
    this.notify();
    setTimeout(() => {
      this.state = {
        ...this.state,
        decks: {
          ...this.state.decks,
          [deckId]: {
            ...this.state.decks[deckId],
            hotCueAction: null,
            hotCueLatencySec: undefined
          }
        }
      };
      this.notify();
    }, 50);
  }

  jumpHotCue(deckId: DeckId) {
    const deck = this.state.decks[deckId];
    if (deck.hotCueSec === null) {
      this.setHotCue(deckId);
      return;
    }
    this.state = {
      ...this.state,
      decks: {
        ...this.state.decks,
        [deckId]: {
          ...deck,
          isPlaying: true,
          currentPositionSec: deck.hotCueSec,
          hotCueAction: 'jump'
        }
      }
    };
    this.notify();
    setTimeout(() => {
      this.state = {
        ...this.state,
        decks: {
          ...this.state.decks,
          [deckId]: {
            ...this.state.decks[deckId],
            hotCueAction: null
          }
        }
      };
      this.notify();
    }, 50);
  }

  setHotCuePosition(deckId: DeckId, posSec: number | null) {
    this.state = {
      ...this.state,
      decks: {
        ...this.state.decks,
        [deckId]: {
          ...this.state.decks[deckId],
          hotCueSec: posSec
        }
      }
    };
    this.notify();
  }

  setDeckLoopIn(deckId: DeckId, inSec: number) {
    const deck = this.state.decks[deckId];
    const duration = deck.file?.durationSec ?? 0;
    const clampedIn = duration > 0 ? Math.max(0, Math.min(duration - 0.1, inSec)) : Math.max(0, inSec);
    this.state = {
      ...this.state,
      decks: {
        ...this.state.decks,
        [deckId]: {
          ...deck,
          loopInSec: clampedIn,
          loopOutSec: null,
          loopActive: false
        }
      }
    };
    this.notify();
  }

  setDeckLoopOut(deckId: DeckId, outSec: number) {
    const deck = this.state.decks[deckId];
    if (deck.loopInSec === null) return;
    const duration = deck.file?.durationSec ?? 0;
    const minOut = deck.loopInSec + 0.15;
    let clampedOut = Math.max(minOut, outSec);
    if (duration > 0) {
      clampedOut = Math.min(duration, clampedOut);
    }
    if (clampedOut <= deck.loopInSec + 0.05) return;
    this.state = {
      ...this.state,
      decks: {
        ...this.state.decks,
        [deckId]: {
          ...deck,
          loopOutSec: clampedOut,
          loopActive: true,
          currentPositionSec: deck.loopInSec,
          isPlaying: true
        }
      }
    };
    this.notify();
  }

  clearDeckLoop(deckId: DeckId) {
    const deck = this.state.decks[deckId];
    if (deck.loopInSec === null && deck.loopOutSec === null && !deck.loopActive) return;
    this.state = {
      ...this.state,
      decks: {
        ...this.state.decks,
        [deckId]: {
          ...deck,
          loopInSec: null,
          loopOutSec: null,
          loopActive: false
        }
      }
    };
    this.notify();
  }

  setDeckFile(deckId: DeckId, file: { name: string; durationSec: number; buffer: AudioBuffer | null } | null) {
    const deck = this.state.decks[deckId];
    this.state = {
      ...this.state,
      decks: {
        ...this.state.decks,
        [deckId]: {
          ...deck,
          file,
          baseBpm: null,
          bpmDetectionFailed: false,
          isAnalyzingBpm: false,
          loopInSec: null,
          loopOutSec: null,
          loopActive: false,
          currentPositionSec: 0
        }
      }
    };
    this.notify();
  }

  setBpmAnalysisState(deckId: DeckId, isAnalyzing: boolean, failed = false) {
    const deck = this.state.decks[deckId];
    this.state = {
      ...this.state,
      decks: {
        ...this.state.decks,
        [deckId]: {
          ...deck,
          isAnalyzingBpm: isAnalyzing,
          bpmDetectionFailed: failed
        }
      }
    };
    this.notify();
  }

  setDeckBpm(deckId: DeckId, baseBpm: number | null, firstBeatOffsetSec = 0) {
    const deck = this.state.decks[deckId];
    this.state = {
      ...this.state,
      decks: {
        ...this.state.decks,
        [deckId]: {
          ...deck,
          baseBpm,
          firstBeatOffsetSec,
          isAnalyzingBpm: false,
          bpmDetectionFailed: baseBpm === null
        }
      }
    };
    this.notify();
  }

  setDeckPosition(deckId: DeckId, positionSec: number) {
    const deck = this.state.decks[deckId];
    this.state = {
      ...this.state,
      decks: {
        ...this.state.decks,
        [deckId]: {
          ...deck,
          currentPositionSec: positionSec
        }
      }
    };
    this.notify();
  }

  setNudge(deckId: DeckId, direction: 'slower' | 'faster', active: boolean) {
    const deck = this.state.decks[deckId];
    this.state = {
      ...this.state,
      decks: {
        ...this.state.decks,
        [deckId]: {
          ...deck,
          isNudgingSlower: direction === 'slower' ? active : deck.isNudgingSlower,
          isNudgingFaster: direction === 'faster' ? active : deck.isNudgingFaster
        }
      }
    };
    this.notify();
  }

  // --- Crossfader ---
  setCrossfader(valueU: number) {
    const clamped = Math.max(0, Math.min(1, valueU));
    if (this.state.crossfader === clamped) return;
    this.state = {
      ...this.state,
      crossfader: clamped
    };
    this.notify();
  }

  setActiveCrossfader(active: boolean) {
    if (this.state.activeCrossfader === active) return;
    this.state = {
      ...this.state,
      activeCrossfader: active
    };
    this.notify();
  }

  // --- Master & Mute ---
  toggleMute() {
    this.state = {
      ...this.state,
      isMuted: !this.state.isMuted
    };
    this.notify();
  }

  setMute(isMuted: boolean) {
    if (this.state.isMuted === isMuted) return;
    this.state = {
      ...this.state,
      isMuted
    };
    this.notify();
  }

  // --- Recording ---
  setRecording(isRecording: boolean) {
    this.state = {
      ...this.state,
      recording: {
        ...this.state.recording,
        isRecording,
        durationSec: isRecording ? this.state.recording.durationSec : 0
      }
    };
    this.notify();
  }

  setRecordingDuration(durationSec: number) {
    this.state = {
      ...this.state,
      recording: {
        ...this.state.recording,
        durationSec
      }
    };
    this.notify();
  }

  setIncludeVideo(includeVideo: boolean) {
    this.state = {
      ...this.state,
      recording: {
        ...this.state.recording,
        includeVideo
      }
    };
    this.notify();
  }

  setRecordedBlob(blob: Blob | null, mimeType: string | null) {
    this.state = {
      ...this.state,
      recording: {
        ...this.state.recording,
        recordedBlob: blob,
        recordedMimeType: mimeType
      }
    };
    this.notify();
  }

  // --- Camera & Tracking ---
  setCameraPermission(permission: AppState['camera']['permission']) {
    this.state = {
      ...this.state,
      camera: {
        ...this.state.camera,
        permission
      }
    };
    this.notify();
  }

  setCameraStreamActive(isStreamActive: boolean) {
    this.state = {
      ...this.state,
      camera: {
        ...this.state.camera,
        isStreamActive
      }
    };
    this.notify();
  }

  setTrackingMetrics(fps: number, latencyMs: number, status: AppState['camera']['trackingStatus']) {
    this.state = {
      ...this.state,
      camera: {
        ...this.state.camera,
        fps,
        latencyMs,
        trackingStatus: status
      }
    };
    this.notify();
  }

  // --- Overlays ---
  toggleGesturesOverlay() {
    this.state = {
      ...this.state,
      overlays: {
        ...this.state.overlays,
        showGestures: !this.state.overlays.showGestures
      }
    };
    this.notify();
  }

  setGesturesOverlay(show: boolean) {
    if (this.state.overlays.showGestures === show) return;
    this.state = {
      ...this.state,
      overlays: {
        ...this.state.overlays,
        showGestures: show
      }
    };
    this.notify();
  }

  toggleTuningPanel() {
    this.state = {
      ...this.state,
      overlays: {
        ...this.state.overlays,
        showTuning: !this.state.overlays.showTuning
      }
    };
    this.notify();
  }

  setTuningPanel(show: boolean) {
    if (this.state.overlays.showTuning === show) return;
    this.state = {
      ...this.state,
      overlays: {
        ...this.state.overlays,
        showTuning: show
      }
    };
    this.notify();
  }

  // --- Tuning settings ---
  updateTuning(partial: Partial<AppState['tuning']>) {
    const updated = {
      ...this.state.tuning,
      ...partial
    };
    this.state = {
      ...this.state,
      tuning: updated
    };
    try {
      localStorage.setItem(STORAGE_KEY_TUNING, JSON.stringify(updated));
    } catch {
      // ignore
    }
    this.notify();
  }

  resetTuning() {
    const defaults = {
      sensitivity: CONTROL_CONFIG.DEFAULT_SENSITIVITY,
      smoothing: VISION_CONFIG.ONE_EURO_DEFAULTS.MIN_CUTOFF,
      responsiveness: VISION_CONFIG.ONE_EURO_DEFAULTS.BETA,
      grabDistance: POSE_CONFIG.PINCH_ENGAGE_DISTANCE,
      releaseDistance: POSE_CONFIG.PINCH_RELEASE_DISTANCE,
      holdTimeMs: CONTROL_CONFIG.DEFAULT_TRIGGER_HOLD_MS,
      restZoneHeight: CONTROL_CONFIG.DEFAULT_REST_ZONE_HEIGHT,
      postGrabGuardMs: CONTROL_CONFIG.POST_GRAB_GUARD_MS
    };
    this.state = {
      ...this.state,
      tuning: defaults
    };
    try {
      localStorage.removeItem(STORAGE_KEY_TUNING);
    } catch {
      // ignore
    }
    this.notify();
  }

  setSystemMessage(msg: string | null) {
    this.state = {
      ...this.state,
      systemMessage: msg
    };
    this.notify();
  }

  // --- Tutorial & Snapshot Restoration ---
  setTutorialState(partial: Partial<TutorialState>): void {
    const prev = this.state.tutorial;
    const totalSteps = partial.totalSteps !== undefined ? Math.max(0, partial.totalSteps) : prev.totalSteps;
    const rawStepIndex = partial.stepIndex !== undefined ? partial.stepIndex : prev.stepIndex;
    const maxIndex = Math.max(0, totalSteps - 1);
    const stepIndex = Math.max(0, Math.min(maxIndex, rawStepIndex));

    const next: TutorialState = {
      isActive: partial.isActive !== undefined ? partial.isActive : prev.isActive,
      stepIndex,
      totalSteps,
      isComplete: partial.isComplete !== undefined ? partial.isComplete : prev.isComplete,
      completionReason:
        partial.completionReason !== undefined ? partial.completionReason : prev.completionReason
    };

    if (
      next.isActive === prev.isActive &&
      next.stepIndex === prev.stepIndex &&
      next.totalSteps === prev.totalSteps &&
      next.isComplete === prev.isComplete &&
      next.completionReason === prev.completionReason
    ) {
      return;
    }

    this.state = {
      ...this.state,
      tutorial: next
    };
    this.notify();
  }

  resetTutorialState(): void {
    this.setTutorialState({
      isActive: false,
      stepIndex: 0,
      totalSteps: 14,
      isComplete: false,
      completionReason: null
    });
  }

  startTutorial(totalSteps = 14): void {
    this.setTutorialState({
      isActive: true,
      stepIndex: 0,
      totalSteps,
      isComplete: false,
      completionReason: null
    });
  }

  advanceTutorialStep(): void {
    const tut = this.state.tutorial;
    if (!tut.isActive) return;
    if (tut.stepIndex + 1 >= tut.totalSteps) {
      this.completeTutorial();
      return;
    }
    this.setTutorialState({
      stepIndex: tut.stepIndex + 1
    });
  }

  completeTutorial(): void {
    const finalIndex = Math.max(0, this.state.tutorial.totalSteps - 1);
    this.setTutorialState({
      isActive: false,
      stepIndex: finalIndex,
      isComplete: true,
      completionReason: 'completed'
    });
  }

  exitTutorial(): void {
    this.setTutorialState({
      isActive: false,
      isComplete: false,
      completionReason: 'exited'
    });
  }

  restoreDeckSnapshot(deckId: DeckId, snapshot: DeckSnapshotInput): void {
    const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
    const prevDeck = this.state.decks[deckId];
    this.state = {
      ...this.state,
      decks: {
        ...this.state.decks,
        [deckId]: {
          ...prevDeck,
          file: snapshot.file ? { ...snapshot.file } : null,
          baseBpm: snapshot.baseBpm,
          firstBeatOffsetSec: snapshot.firstBeatOffsetSec,
          bpmDetectionFailed: snapshot.bpmDetectionFailed,
          hotCueSec: snapshot.hotCueSec,
          currentPositionSec: snapshot.currentPositionSec,
          volume: clamp01(snapshot.volume),
          bass: clamp01(snapshot.bass),
          mid: clamp01(snapshot.mid),
          treble: clamp01(snapshot.treble),
          tempo: clamp01(snapshot.tempo),
          isPlaying: false,
          isCueing: false,
          hotCueAction: null,
          hotCueLatencySec: undefined,
          activeControl: null,
          isNudgingSlower: false,
          isNudgingFaster: false,
          isAnalyzingBpm: false
        }
      }
    };
    this.notify();
  }
}

export const appStore = new Store();
