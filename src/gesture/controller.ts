import { appStore, DeckId } from '../app/store.ts';
import { AUDIO_CONFIG, CONTROL_CONFIG, VISION_CONFIG } from '../config.ts';
import { classifyInstantPose, DebouncedPoseDetector, DetectedPoseName } from '../vision/pose.ts';
import { TrackedHand } from '../vision/tracker-client.ts';
import { GrabController, ControlledTarget } from './grab.ts';
import { TriggerDetector } from './triggers.ts';
import { eqCurve, tempoCurve } from '../audio/curves.ts';
import { audioEngine } from '../audio/engine.ts';
import { snapToNearestBeat } from '../audio/beatgrid.ts';

export interface HandGestureVisualState {
  handId: number;
  deckId: DeckId;
  wristScreenX: number;
  wristScreenY: number;
  poseName: string | null;
  valueChipText: string | null;
  triggerProgress: number; // 0 to 1 for progress ring
  engagedFingertip?: number; // 8, 12, 16, 20
  activeParameterLabel?: string;
  triggerState?: 'idle' | 'holding' | 'fired' | 'latched' | 'guarded';
  isGrabActive?: boolean;
}

export class GestureController {
  private handDetectors: Map<number, DebouncedPoseDetector> = new Map();
  private handGrabs: Map<number, GrabController> = new Map();
  private handTriggers: Map<number, TriggerDetector> = new Map();

  // Active control arbitration: controlKey -> handId
  private activeArbitrations: Map<string, number> = new Map();
  private handLastSeenTimes: Map<number, number> = new Map();
  // Per-hand post-grab guard window (release lockout blocking transport/hotcue triggers)
  private handPostGrabGuardUntil: Map<number, number> = new Map();
  // Shaka loop gesture state: hold-to-define (down = Loop In, drop = Loop Out) & tap-to-exit latch
  private handHoldingLoopInDeck: Map<number, DeckId> = new Map();
  private handLoopDropSince: Map<number, number> = new Map();
  private handLoopExitLatched: Set<number> = new Set();
  private readonly loopDropConfirmMs = 180;

  // Help gesture tracking
  private helpHoldStartTime = 0;
  private isHoldingHelp = false;
  private helpProgress = 0;

  // Active visual chips
  private visualStates: HandGestureVisualState[] = [];

  processFrame(
    hands: TrackedHand[],
    now: number,
    videoWidth = 640,
    videoHeight = 360,
    stageWidth = 1440,
    stageHeight = 800
  ): HandGestureVisualState[] {
    const state = appStore.getState();
    const tuning = state.tuning;
    const guardMs =
      Number.isFinite(tuning.postGrabGuardMs) && tuning.postGrabGuardMs >= 0
        ? tuning.postGrabGuardMs
        : CONTROL_CONFIG.POST_GRAB_GUARD_MS;
    this.visualStates = [];

    // Check help gesture first (both hands open, upper 60% of frame, held 1200ms)
    this.processHelpGesture(hands, now, tuning.holdTimeMs);

    // Track present hands and only clean up after full disappearance timeout (Section 5: 250ms grace)
    const presentHandIds = new Set(hands.map((h) => h.id));
    for (const hand of hands) {
      this.handLastSeenTimes.set(hand.id, now);
    }

    for (const handId of Array.from(this.handLastSeenTimes.keys())) {
      if (!presentHandIds.has(handId)) {
        const lastSeen = this.handLastSeenTimes.get(handId) ?? 0;
        if (now - lastSeen > VISION_CONFIG.HAND_LOST_TIMEOUT_MS) {
          this.releaseHand(handId, now, guardMs);
        }
      }
    }

    // Prune any expired guard entries
    for (const [handId, guardUntil] of this.handPostGrabGuardUntil.entries()) {
      if (now >= guardUntil) {
        this.handPostGrabGuardUntil.delete(handId);
      }
    }

    for (const hand of hands) {
      // 1. Rest zone check:
      // "Any hand whose palm centre y is in the bottom 18 percent of the frame is ignored and releases anything it held."
      if (hand.isInRestZone) {
        this.releaseHand(hand.id, now, guardMs);
        continue;
      }

      let detector = this.handDetectors.get(hand.id);
      if (!detector) {
        detector = new DebouncedPoseDetector();
        this.handDetectors.set(hand.id, detector);
      }

      let grabCtrl = this.handGrabs.get(hand.id);
      if (!grabCtrl) {
        grabCtrl = new GrabController();
        this.handGrabs.set(hand.id, grabCtrl);
      }

      let trigger = this.handTriggers.get(hand.id);
      if (!trigger) {
        trigger = new TriggerDetector();
        this.handTriggers.set(hand.id, trigger);
      }

      // Determine active pinch if already grabbing
      let currentPinch: 'pinch_index' | 'pinch_middle' | 'pinch_ring' | 'pinch_pinky' | null = null;
      const activeGrab = grabCtrl.getActiveGrab();
      if (activeGrab && activeGrab.target.type === 'deck') {
        const c = activeGrab.target.control;
        if (c === 'volume') currentPinch = 'pinch_index';
        else if (c === 'bass') currentPinch = 'pinch_middle';
        else if (c === 'mid') currentPinch = 'pinch_ring';
        else if (c === 'treble') currentPinch = 'pinch_pinky';
      }

      // Update debounced pose
      const poseLandmarks = hand.smoothedLandmarks ?? hand.rawLandmarks;
      const pose = detector.update(poseLandmarks, currentPinch, videoWidth, videoHeight);

      // Process gesture
      const visual = this.handleHandPose(
        hand,
        pose,
        grabCtrl,
        trigger,
        now,
        tuning.sensitivity,
        tuning.holdTimeMs,
        guardMs,
        videoWidth,
        videoHeight,
        stageWidth,
        stageHeight
      );

      if (visual) {
        this.visualStates.push(visual);
      }
    }

    return this.visualStates;
  }

  private handleHandPose(
    hand: TrackedHand,
    pose: DetectedPoseName,
    grabCtrl: GrabController,
    trigger: TriggerDetector,
    now: number,
    sensitivity: number,
    _holdTimeMs: number,
    guardMs: number,
    videoWidth: number,
    videoHeight: number,
    stageWidth: number,
    stageHeight: number
  ): HandGestureVisualState | null {
    const existingGrab = grabCtrl.getActiveGrab();

    // Frame-1 zero-latency promotion for point (Crossfader) and peace (Tempo)
    let effectivePose = pose;
    if (
      pose === 'none' &&
      (!existingGrab || existingGrab.target.type === 'crossfader' || existingGrab.target.control === 'tempo')
    ) {
      const poseLandmarks = hand.smoothedLandmarks ?? hand.rawLandmarks;
      const instant = classifyInstantPose(poseLandmarks, null, videoWidth, videoHeight);
      if (instant === 'point' || instant === 'peace') {
        effectivePose = instant;
      }
    }

    let target: ControlledTarget | null = null;
    let poseNameLabel: string | null = null;
    let valueChipText: string | null = null;
    let triggerProgress = 0;
    let engagedFingertip: number | undefined;
    let activeParameterLabel: string | undefined;
    let triggerState: HandGestureVisualState['triggerState'] = 'idle';
    let isGrabActive = false;

    if (existingGrab) {
      // Check if current pose matches the active grab
      const isStillGrabbing =
        (existingGrab.target.type === 'crossfader' && effectivePose === 'point') ||
        (existingGrab.target.type === 'deck' && (
          (existingGrab.target.control === 'volume' && effectivePose === 'pinch_index') ||
          (existingGrab.target.control === 'bass' && effectivePose === 'pinch_middle') ||
          (existingGrab.target.control === 'mid' && effectivePose === 'pinch_ring') ||
          (existingGrab.target.control === 'treble' && effectivePose === 'pinch_pinky') ||
          (existingGrab.target.control === 'tempo' && effectivePose === 'peace')
        ));
      if (isStillGrabbing) {
        target = existingGrab.target;
      } else {
        // Release old grab cleanly (and arm post-grab guard), even if switching directly to another grab
        const endRes = grabCtrl.endGrab(now);
        if (endRes) {
          this.armPostGrabGuard(hand.id, now, guardMs);
          const oldTargetKey =
            endRes.target.type === 'crossfader'
              ? 'crossfader'
              : `${endRes.target.deckId}_${endRes.target.control}`;
          this.activeArbitrations.delete(oldTargetKey);
          if (endRes.target.type === 'crossfader') {
            appStore.setActiveCrossfader(false);
          } else {
            appStore.setActiveControl(endRes.target.deckId, null);
          }

          if (endRes.isReset) {
            // Animate to default over 250ms
            this.animateReset(endRes.target);
            poseNameLabel = 'Reset';
            activeParameterLabel = 'RESET';
          }
        }
        target = this.getTargetForPose(effectivePose, hand.deckId);
      }
    } else {
      target = this.getTargetForPose(effectivePose, hand.deckId);
    }

    const deckId = target && target.type === 'deck' ? target.deckId : hand.deckId;

    // Compute wrist screen position for pose chip
    const wristRaw = (hand.visualLandmarks ?? hand.rawLandmarks)[0];
    const mirroredWristX = 1 - wristRaw.x;
    const containerAspect = stageWidth / stageHeight;
    const videoAspect = videoWidth / videoHeight;
    let rw = stageWidth;
    let rh = stageHeight;
    let ox = 0;
    let oy = 0;
    if (containerAspect > videoAspect) {
      rh = stageWidth / videoAspect;
      oy = (stageHeight - rh) / 2;
    } else {
      rw = stageHeight * videoAspect;
      ox = (stageWidth - rw) / 2;
    }
    const wristScreenX = mirroredWristX * rw + ox;
    const wristScreenY = wristRaw.y * rh + oy;

    // Debounced Loop-Out close: brief orientation/tracker flickers won't cut a loop early
    if (this.handHoldingLoopInDeck.has(hand.id)) {
      if (effectivePose === 'shaka' && target === null) {
        this.handLoopDropSince.delete(hand.id);
      } else if (target !== null || effectivePose === 'open' || effectivePose === 'fist') {
        this.finishLoopInForHand(hand.id, now);
      } else {
        const dropSince = this.handLoopDropSince.get(hand.id);
        if (dropSince === undefined) {
          this.handLoopDropSince.set(hand.id, now);
        } else if (now - dropSince >= this.loopDropConfirmMs) {
          this.finishLoopInForHand(hand.id, now);
        }
      }
    }
    if (effectivePose !== 'shaka' || target !== null) {
      if (this.handLoopExitLatched.delete(hand.id)) {
        this.armPostGrabGuard(hand.id, now, 350);
      }
    }

    // A. Grabbing poses (Pinch, Peace, Point)
    if (target) {
      const targetKey = target.type === 'crossfader' ? 'crossfader' : `${target.deckId}_${target.control}`;

      // Arbitration check:
      const currentHolder = this.activeArbitrations.get(targetKey);
      if (currentHolder !== undefined && currentHolder !== hand.id) {
        // Ignored until first releases
        return null;
      }

      if (!grabCtrl.getActiveGrab()) {
        // Start new grab
        const currentU = this.getCurrentTargetU(target);
        grabCtrl.startGrab(target, currentU, hand.smoothedPalmCenter.x, hand.smoothedPalmCenter.y, now);
        this.activeArbitrations.set(targetKey, hand.id);
        if (target.type === 'crossfader') {
          appStore.setActiveCrossfader(true);
        } else {
          appStore.setActiveControl(target.deckId, target.control);
        }
      }

      // Update grab using the OTHER deck's live displayed BPM (baseBpm * playbackRate), not static baseBpm
      const otherDeckId = deckId === 'A' ? 'B' : 'A';
      const otherState = appStore.getState().decks[otherDeckId];
      const thisState = appStore.getState().decks[deckId];
      const otherDisplayedBpm =
        otherState.baseBpm !== null && otherState.baseBpm > 0
          ? otherState.baseBpm * tempoCurve(otherState.tempo).playbackRate
          : null;
      const isDualTempo =
        target.type === 'deck' &&
        target.control === 'tempo' &&
        this.activeArbitrations.has('A_tempo') &&
        this.activeArbitrations.has('B_tempo');

      const updateRes = grabCtrl.updateGrab(
        hand.smoothedPalmCenter.x,
        hand.smoothedPalmCenter.y,
        now,
        sensitivity,
        otherDisplayedBpm,
        thisState.baseBpm,
        isDualTempo
      );

      if (updateRes && updateRes.hasValueChange) {
        if (updateRes.target.type === 'crossfader') {
          appStore.setCrossfader(updateRes.newU);
        } else {
          appStore.setDeckControl(updateRes.target.deckId, updateRes.target.control, updateRes.newU);
        }

        // Format live value chip
        valueChipText = this.formatValueChip(updateRes.target, updateRes.newU);
      }

      isGrabActive = true;
      triggerState = 'idle';
      triggerProgress = 0;

      // Set pose name label, parameter label & engaged fingertip
      if (target.type === 'crossfader') {
        poseNameLabel = 'Crossfader';
        activeParameterLabel = 'XFADE';
        engagedFingertip = 8;
      } else {
        const c = target.control;
        if (c === 'volume') {
          poseNameLabel = 'Volume';
          activeParameterLabel = 'VOL';
          engagedFingertip = 8;
        } else if (c === 'bass') {
          poseNameLabel = 'Bass';
          activeParameterLabel = 'BASS';
          engagedFingertip = 12;
        } else if (c === 'mid') {
          poseNameLabel = 'Mid';
          activeParameterLabel = 'MID';
          engagedFingertip = 16;
        } else if (c === 'treble') {
          poseNameLabel = 'Treble';
          activeParameterLabel = 'TREBLE';
          engagedFingertip = 20;
        } else if (c === 'tempo') {
          poseNameLabel = updateRes?.chipLabel === 'Matched' ? 'Matched' : 'Tempo';
          activeParameterLabel = 'TEMPO';
          engagedFingertip = 12;
        }
      }
    }

    // B. Triggers: Multi-stage Transport Controls (Play, Pause, Restart, Cue) and Hot Cues
    const isPlaying = appStore.getState().decks[deckId].isPlaying;
    const guardUntil = this.handPostGrabGuardUntil.get(hand.id);
    if (guardUntil !== undefined && now >= guardUntil) {
      this.handPostGrabGuardUntil.delete(hand.id);
    }
    const isGuarded = !target && guardUntil !== undefined && now < guardUntil;

    if (!target && !isPlaying && effectivePose === 'rotate_left') {
      // While paused, rotating hand to the left returns track to 0:00 and stays stationary (paused)
      activeParameterLabel = 'RESTART';
      isGrabActive = false;
      if (isGuarded) {
        trigger.update(false, { type: 'restart', deckId }, now, 0, hand.isInRestZone);
        poseNameLabel = 'Guarded';
        triggerProgress = 0;
        triggerState = 'guarded';
      } else {
        poseNameLabel = 'Restart';
        const trRes = trigger.update(true, { type: 'restart', deckId }, now, 0, hand.isInRestZone);
        triggerProgress = trRes.progress;
        triggerState = trRes.hasFired
          ? 'fired'
          : trRes.isLatched
          ? 'latched'
          : trRes.action !== null || trRes.progress > 0
          ? 'holding'
          : 'idle';
        if (trRes.hasFired) {
          audioEngine.restartTrack(deckId);
          appStore.restartTrack(deckId);
        }
      }
    } else if (!target && !isPlaying && effectivePose === 'rotate_right') {
      // While paused, rotating hand to the right jumps track to hot cue point while remaining paused
      activeParameterLabel = 'CUE';
      isGrabActive = false;
      if (isGuarded) {
        trigger.update(false, { type: 'cue_paused', deckId }, now, 0, hand.isInRestZone);
        poseNameLabel = 'Guarded';
        triggerProgress = 0;
        triggerState = 'guarded';
      } else {
        poseNameLabel = 'Cue';
        const trRes = trigger.update(true, { type: 'cue_paused', deckId }, now, 0, hand.isInRestZone);
        triggerProgress = trRes.progress;
        triggerState = trRes.hasFired
          ? 'fired'
          : trRes.isLatched
          ? 'latched'
          : trRes.action !== null || trRes.progress > 0
          ? 'holding'
          : 'idle';
        if (trRes.hasFired) {
          audioEngine.jumpHotCuePaused(deckId);
          appStore.jumpHotCuePaused(deckId);
        }
      }
    } else if (!target && effectivePose === 'thumbs_up') {
      // Thumbs up toggles play/pause at 0 ms hold delay (open palm never triggers play/pause)
      activeParameterLabel = 'PLAY/PAUSE';
      isGrabActive = false;
      if (isGuarded) {
        trigger.update(false, { type: 'play_pause', deckId }, now, 0, hand.isInRestZone);
        poseNameLabel = 'Guarded';
        triggerProgress = 0;
        triggerState = 'guarded';
      } else {
        const trRes = trigger.update(true, { type: 'play_pause', deckId }, now, 0, hand.isInRestZone);
        poseNameLabel = trRes.isLatched && !trRes.hasFired
          ? (isPlaying ? 'Playing' : 'Paused')
          : (isPlaying ? 'Pause' : 'Play');
        triggerProgress = trRes.progress;
        triggerState = trRes.hasFired
          ? 'fired'
          : trRes.isLatched
          ? 'latched'
          : trRes.action !== null || trRes.progress > 0
          ? 'holding'
          : 'idle';
        if (trRes.hasFired) {
          appStore.setTransportPlaying(deckId, !isPlaying);
        }
      }
    } else if (!target && effectivePose === 'spiderman_inward') {
      activeParameterLabel = 'HOT CUE';
      isGrabActive = false;
      if (isGuarded) {
        trigger.update(false, { type: 'set_hotcue', deckId }, now, 0, hand.isInRestZone);
        poseNameLabel = 'Guarded';
        triggerProgress = 0;
        triggerState = 'guarded';
      } else {
        const lagSec = audioEngine.getSystemLagSec();
        const lagMs = Math.round(lagSec * 1000);
        const trRes = trigger.update(true, { type: 'set_hotcue', deckId }, now, 0, hand.isInRestZone);
        poseNameLabel = trRes.isLatched && !trRes.hasFired ? 'Cue Set' : `Set Cue (-${lagMs}ms)`;
        triggerProgress = trRes.progress;
        triggerState = trRes.hasFired
          ? 'fired'
          : trRes.isLatched
          ? 'latched'
          : trRes.action !== null || trRes.progress > 0
          ? 'holding'
          : 'idle';
        if (trRes.hasFired) {
          const hotCuePos = audioEngine.setHotCue(deckId, lagSec);
          appStore.setHotCue(deckId, lagSec);
          if (hotCuePos === null) {
            const deckState = appStore.getState().decks[deckId];
            appStore.setHotCuePosition(deckId, Math.max(0, deckState.currentPositionSec - lagSec));
          }
        }
      }
    } else if (!target && effectivePose === 'spiderman_outward') {
      activeParameterLabel = 'HOT CUE';
      isGrabActive = false;
      if (isGuarded) {
        trigger.update(false, { type: 'jump_hotcue', deckId }, now, 0, hand.isInRestZone);
        poseNameLabel = 'Guarded';
        triggerProgress = 0;
        triggerState = 'guarded';
      } else {
        const trRes = trigger.update(true, { type: 'jump_hotcue', deckId }, now, 0, hand.isInRestZone);
        poseNameLabel = trRes.isLatched && !trRes.hasFired ? 'Cue Jumped' : 'Hot Cue';
        triggerProgress = trRes.progress;
        triggerState = trRes.hasFired
          ? 'fired'
          : trRes.isLatched
          ? 'latched'
          : trRes.action !== null || trRes.progress > 0
          ? 'holding'
          : 'idle';
        if (trRes.hasFired) {
          appStore.jumpHotCue(deckId);
        }
      }
    } else if (!target && effectivePose === 'shaka') {
      activeParameterLabel = 'LOOP';
      isGrabActive = false;
      trigger.update(false, { type: 'play_pause', deckId }, now, 0, hand.isInRestZone);

      if (this.handLoopExitLatched.has(hand.id)) {
        poseNameLabel = 'Loop Exited';
        triggerProgress = 1;
        triggerState = 'latched';
      } else if (isGuarded) {
        this.finishLoopInForHand(hand.id, now);
        this.handLoopExitLatched.delete(hand.id);
        poseNameLabel = 'Guarded';
        triggerProgress = 0;
        triggerState = 'guarded';
      } else if (this.handHoldingLoopInDeck.has(hand.id)) {
        poseNameLabel = 'Loop In (Hold)';
        triggerProgress = 1;
        triggerState = 'holding';
      } else {
        const deckState = appStore.getState().decks[deckId];
        const deckNode = audioEngine.getDeck(deckId);
        const pos = deckNode ? deckNode.getCurrentPosition() : deckState.currentPositionSec;
        if (deckState.loopActive) {
          appStore.clearDeckLoop(deckId);
          if (!appStore.getState().decks[deckId].isPlaying) {
            appStore.setTransportPlaying(deckId, true);
          }
          this.handLoopExitLatched.add(hand.id);
          this.armPostGrabGuard(hand.id, now, 350);
          poseNameLabel = 'Loop Exited';
          triggerProgress = 1;
          triggerState = 'fired';
        } else {
          if (!deckState.isPlaying) {
            appStore.setTransportPlaying(deckId, true);
          }
          const lagSec = Math.max(CONTROL_CONFIG.LOOP_REACTION_LAG_SEC, audioEngine.getSystemLagSec());
          const snappedIn = snapToNearestBeat(
            Math.max(0, pos - lagSec),
            deckState.baseBpm,
            deckState.firstBeatOffsetSec
          );
          appStore.setDeckLoopIn(deckId, snappedIn);
          this.handHoldingLoopInDeck.set(hand.id, deckId);
          poseNameLabel = 'Loop In (Hold)';
          triggerProgress = 1;
          triggerState = 'fired';
        }
      }
    } else {
      // No trigger pose active
      trigger.update(false, { type: 'play_pause', deckId }, now, 0, hand.isInRestZone);
    }

    if (!poseNameLabel && !valueChipText) {
      return null;
    }

    return {
      handId: hand.id,
      deckId,
      wristScreenX,
      wristScreenY,
      poseName: poseNameLabel,
      valueChipText,
      triggerProgress,
      engagedFingertip,
      activeParameterLabel,
      triggerState,
      isGrabActive
    };
  }

  private getTargetForPose(pose: DetectedPoseName, deckId: DeckId): ControlledTarget | null {
    if (pose === 'pinch_index') return { type: 'deck', deckId, control: 'volume' };
    if (pose === 'pinch_middle') return { type: 'deck', deckId, control: 'bass' };
    if (pose === 'pinch_ring') return { type: 'deck', deckId, control: 'mid' };
    if (pose === 'pinch_pinky') return { type: 'deck', deckId, control: 'treble' };
    if (pose === 'peace') return { type: 'deck', deckId, control: 'tempo' };
    if (pose === 'point') return { type: 'crossfader' };
    return null;
  }

  private getCurrentTargetU(target: ControlledTarget): number {
    const state = appStore.getState();
    if (target.type === 'crossfader') {
      return state.crossfader;
    }
    return state.decks[target.deckId][target.control];
  }

  private formatValueChip(target: ControlledTarget, u: number): string {
    if (target.type === 'crossfader') {
      const pct = Math.round(u * 100);
      return `${pct}`;
    }
    const c = target.control;
    if (c === 'volume') {
      return `Vol ${Math.round(u * 100)}`;
    }
    if (c === 'tempo') {
      const { displayStr } = tempoCurve(u);
      return `Tempo ${displayStr}`;
    }
    const eqName = c.charAt(0).toUpperCase() + c.slice(1);
    const { displayStr } = eqCurve(u);
    return `${eqName} ${displayStr}`;
  }

  private animateReset(target: ControlledTarget) {
    const startU = this.getCurrentTargetU(target);
    const targetU = target.type === 'deck' && target.control === 'volume'
      ? AUDIO_CONFIG.DEFAULT_U.VOLUME
      : 0.5;

    const startTime = performance.now();
    const duration = CONTROL_CONFIG.RESET_ANIMATION_MS; // 250ms

    if (typeof requestAnimationFrame !== 'function') {
      if (target.type === 'crossfader') {
        appStore.setCrossfader(targetU);
      } else {
        appStore.setDeckControl(target.deckId, target.control, targetU);
      }
      return;
    }

    const anim = (t: number) => {
      const elapsed = t - startTime;
      const p = Math.min(1.0, elapsed / duration);
      // easeOutQuad
      const eased = 1 - (1 - p) * (1 - p);
      const current = startU + (targetU - startU) * eased;

      if (target.type === 'crossfader') {
        appStore.setCrossfader(current);
      } else {
        appStore.setDeckControl(target.deckId, target.control, current);
      }

      if (p < 1.0) {
        requestAnimationFrame(anim);
      }
    };
    requestAnimationFrame(anim);
  }

  private processHelpGesture(hands: TrackedHand[], now: number, _holdTimeMs: number) {
    // "Help gesture. Both hands open, both palm centres in the upper 60 percent of the frame (y below 0.6, counted from the top), held for 1200 ms, toggles the gestures overlay. Disabled while any control is engaged."
    if (this.activeArbitrations.size > 0 || hands.length < 2) {
      this.isHoldingHelp = false;
      this.helpHoldStartTime = 0;
      this.helpProgress = 0;
      return;
    }

    const hand1 = hands[0];
    const hand2 = hands[1];
    const isBothInUpper60 = hand1.smoothedPalmCenter.y < CONTROL_CONFIG.HELP_GESTURE_MAX_Y &&
                           hand2.smoothedPalmCenter.y < CONTROL_CONFIG.HELP_GESTURE_MAX_Y;

    const detector1 = this.handDetectors.get(hand1.id);
    const detector2 = this.handDetectors.get(hand2.id);
    const isBothOpen = detector1?.getActivePose() === 'open' && detector2?.getActivePose() === 'open';

    if (isBothInUpper60 && isBothOpen) {
      if (!this.isHoldingHelp) {
        this.isHoldingHelp = true;
        this.helpHoldStartTime = now;
      }
      const elapsed = now - this.helpHoldStartTime;
      this.helpProgress = Math.min(1.0, elapsed / CONTROL_CONFIG.HELP_GESTURE_HOLD_MS);

      if (elapsed >= CONTROL_CONFIG.HELP_GESTURE_HOLD_MS) {
        appStore.toggleGesturesOverlay();
        this.isHoldingHelp = false;
        this.helpHoldStartTime = 0;
        this.helpProgress = 0;
      }
    } else {
      this.isHoldingHelp = false;
      this.helpHoldStartTime = 0;
      this.helpProgress = 0;
    }
  }

  private armPostGrabGuard(handId: number, now: number, guardMs: number) {
    if (guardMs > 0) {
      this.handPostGrabGuardUntil.set(handId, now + guardMs);
    } else {
      this.handPostGrabGuardUntil.delete(handId);
    }
  }

  private finishLoopInForHand(handId: number, now?: number) {
    this.handLoopDropSince.delete(handId);
    const loopDeckId = this.handHoldingLoopInDeck.get(handId);
    if (!loopDeckId) return;
    this.handHoldingLoopInDeck.delete(handId);
    if (now !== undefined) {
      this.armPostGrabGuard(handId, now, 350);
    }
    const deckState = appStore.getState().decks[loopDeckId];
    if (deckState.loopInSec !== null && !deckState.loopActive) {
      const deckNode = audioEngine.getDeck(loopDeckId);
      const pos = deckNode ? deckNode.getCurrentPosition() : deckState.currentPositionSec;
      const lagSec = Math.max(CONTROL_CONFIG.LOOP_REACTION_LAG_SEC, audioEngine.getSystemLagSec());
      let snappedOut = snapToNearestBeat(
        Math.max(0, pos - lagSec),
        deckState.baseBpm,
        deckState.firstBeatOffsetSec
      );
      if (deckState.baseBpm && deckState.baseBpm > 0) {
        const beatLen = 60 / deckState.baseBpm;
        if (snappedOut <= deckState.loopInSec + beatLen * 0.25) {
          snappedOut = deckState.loopInSec + beatLen;
        }
      }
      appStore.setDeckLoopOut(loopDeckId, snappedOut);
    }
  }

  private releaseHand(handId: number, now: number, guardMs: number) {
    this.finishLoopInForHand(handId, now);
    this.handLoopExitLatched.delete(handId);
    this.handLastSeenTimes.delete(handId);
    this.handDetectors.delete(handId);
    this.handTriggers.delete(handId);
    const grab = this.handGrabs.get(handId);
    if (grab) {
      const active = grab.getActiveGrab();
      if (active) {
        this.armPostGrabGuard(handId, now, guardMs);
        const targetKey = active.target.type === 'crossfader' ? 'crossfader' : `${active.target.deckId}_${active.target.control}`;
        this.activeArbitrations.delete(targetKey);
        if (active.target.type === 'crossfader') {
          appStore.setActiveCrossfader(false);
        } else {
          appStore.setActiveControl(active.target.deckId, null);
        }
      }
      this.handGrabs.delete(handId);
    }
    const existingGuard = this.handPostGrabGuardUntil.get(handId);
    if (existingGuard !== undefined && now >= existingGuard) {
      this.handPostGrabGuardUntil.delete(handId);
    }
  }

  getHelpProgress(): number {
    return this.helpProgress;
  }

  getActiveDeckForHand(handId: number): DeckId | null {
    const grab = this.handGrabs.get(handId);
    if (grab) {
      const active = grab.getActiveGrab();
      if (active && active.target.type === 'deck') {
        return active.target.deckId;
      }
    }
    return null;
  }
}

export const gestureController = new GestureController();
