import { CONTROL_CONFIG } from '../config.ts';
import { DeckId } from '../app/store.ts';

export type TriggerAction =
  | { type: 'play_pause'; deckId: DeckId }
  | { type: 'restart'; deckId: DeckId }
  | { type: 'cue'; deckId: DeckId }
  | { type: 'cue_paused'; deckId: DeckId }
  | { type: 'set_hotcue'; deckId: DeckId }
  | { type: 'jump_hotcue'; deckId: DeckId }
  | { type: 'loop_in'; deckId: DeckId }
  | { type: 'loop_out'; deckId: DeckId }
  | { type: 'loop_exit'; deckId: DeckId }
  | { type: 'help_toggle' };

export interface TriggerState {
  isHolding: boolean;
  holdProgress: number; // 0 to 1
  action: TriggerAction | null;
  fired: boolean;
  isLatched: boolean;
}

export class TriggerDetector {
  private holdStartTime = 0;
  private isHolding = false;
  private fired = false;
  private cooldownUntilTime = 0;
  private activeAction: TriggerAction | null = null;
  private absentStartTime: number | null = null;
  private latchedActionType: string | null = null;

  // Minimum continuous rest period (ms) required to re-arm the exact same sign without visiting rest zone
  private readonly restResetMs = 350;

  update(
    isPoseActive: boolean,
    action: TriggerAction,
    now: number,
    requiredHoldTimeMs = CONTROL_CONFIG.DEFAULT_TRIGGER_HOLD_MS,
    isInRestZone = false
  ): { hasFired: boolean; action: TriggerAction | null; progress: number; isLatched: boolean } {
    // If the hand is in the rest zone, immediately unlatch and reset trigger state
    if (isInRestZone) {
      this.notifyRest();
      return { hasFired: false, action: null, progress: 0, isLatched: false };
    }

    if (!isPoseActive) {
      if (this.isHolding) {
        this.isHolding = false;
        this.holdStartTime = 0;
      }

      if (this.absentStartTime === null) {
        this.absentStartTime = now;
      } else if (now - this.absentStartTime >= this.restResetMs) {
        // Hand has been in continuous rest/neutral for >= restResetMs
        this.fired = false;
        this.latchedActionType = null;
        this.activeAction = null;
      }
      return {
        hasFired: false,
        action: null,
        progress: 0,
        isLatched: this.latchedActionType !== null
      };
    }

    // Pose is active!
    // Check if hand was in continuous rest long enough before resuming
    if (this.absentStartTime !== null && now - this.absentStartTime >= this.restResetMs) {
      this.fired = false;
      this.latchedActionType = null;
      this.activeAction = null;
    }
    this.absentStartTime = null;

    // Check if the user transitioned to a different action type (e.g. play_pause -> restart, or set_hotcue)
    const isDifferentActionType = this.activeAction !== null && action.type !== this.activeAction.type;
    if (isDifferentActionType) {
      // Switching to a distinct gesture resets the latch and cooldown immediately
      this.fired = false;
      this.latchedActionType = null;
      this.isHolding = false;
      this.cooldownUntilTime = 0;
      this.activeAction = null;
    }

    // If this specific action is already latched from a previous firing,
    // prevent re-triggering the same action twice until natural rest or rest zone visit
    if (this.latchedActionType === action.type) {
      return { hasFired: false, action: null, progress: 1.0, isLatched: true };
    }

    // Check cooldown
    if (now < this.cooldownUntilTime) {
      return { hasFired: false, action: null, progress: 0, isLatched: false };
    }

    if (!this.isHolding) {
      this.isHolding = true;
      this.holdStartTime = now;
      this.activeAction = action;
    }

    if (this.fired) {
      return { hasFired: false, action: null, progress: 1.0, isLatched: true };
    }

    const elapsed = now - this.holdStartTime;
    const progress = requiredHoldTimeMs === 0 ? 1.0 : Math.min(1.0, elapsed / requiredHoldTimeMs);

    if (requiredHoldTimeMs === 0 || elapsed >= requiredHoldTimeMs) {
      this.fired = true;
      this.latchedActionType = action.type;
      this.cooldownUntilTime = now + (requiredHoldTimeMs === 0 ? 350 : CONTROL_CONFIG.TRIGGER_COOLDOWN_MS);
      return { hasFired: true, action: this.activeAction, progress: 1.0, isLatched: true };
    }

    return { hasFired: false, action: this.activeAction, progress, isLatched: false };
  }

  /**
   * Explicitly notifies that the hand has entered the rest zone or left the active space,
   * unlatching any spent triggers so the user can naturally make the gesture again.
   */
  notifyRest() {
    this.isHolding = false;
    this.holdStartTime = 0;
    this.fired = false;
    this.latchedActionType = null;
    this.activeAction = null;
    this.absentStartTime = null;
    this.cooldownUntilTime = 0;
  }

  isLatched(): boolean {
    return this.latchedActionType !== null;
  }

  reset() {
    this.notifyRest();
  }
}
