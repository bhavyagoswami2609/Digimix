import { HandGestureVisualState } from '../gesture/controller.ts';

export type TriggerVisualState = 'idle' | 'holding' | 'fired' | 'latched' | 'guarded';

export type HandGestureVisualStateCompat = HandGestureVisualState & {
  activeParameterLabel?: string;
  triggerState?: TriggerVisualState;
  isGrabActive?: boolean;
};

interface HandChipDom {
  root: HTMLElement;
  paramEl: HTMLElement;
  poseEl: HTMLElement;
  poseTextEl: HTMLElement;
  progressWrap: HTMLElement;
  progressCircle: HTMLElement;
  stateEl: HTMLElement;
  valueEl: HTMLElement;
  lastTransform: string;
  lastDeck: string;
  lastParam: string;
  lastPose: string;
  lastState: string;
  lastValue: string;
  lastProgress: number;
  lastGrab: boolean | null;
  lastTriggerState: TriggerVisualState | null;
}

interface HelpOverlayDom {
  root: HTMLElement;
  circleEl: HTMLElement;
  lastDisplay: string;
  lastLeft: string;
  lastTop: string;
  lastOffset: string;
}

const HELP_RING_RADIUS = 24;
const HELP_RING_CIRCUMFERENCE = 2 * Math.PI * HELP_RING_RADIUS;

function deriveActiveParameterLabel(v: HandGestureVisualStateCompat): string {
  if (v.activeParameterLabel) return v.activeParameterLabel;
  const p = v.poseName ?? '';
  if (!p) return '';
  if (p === 'Volume') return 'VOL';
  if (p === 'Bass') return 'BASS';
  if (p === 'Mid') return 'MID';
  if (p === 'Treble') return 'TREBLE';
  if (p === 'Tempo' || p === 'Matched') return 'TEMPO';
  if (p === 'Crossfader') return 'XFADE';
  if (p === 'Play' || p === 'Pause' || p === 'Playing' || p === 'Paused') return 'PLAY/PAUSE';
  if (p === 'Restart') return 'RESTART';
  if (p === 'Cue') return 'CUE';
  if (p === 'Reset') return 'RESET';
  if (p.startsWith('Set Cue') || p === 'Cue Set' || p === 'Hot Cue' || p === 'Cue Jumped') {
    return 'HOT CUE';
  }
  return '';
}

function deriveIsGrabActive(v: HandGestureVisualStateCompat): boolean {
  if (typeof v.isGrabActive === 'boolean') return v.isGrabActive;
  if (v.engagedFingertip !== undefined) return true;
  const p = v.poseName ?? '';
  return (
    p === 'Volume' ||
    p === 'Bass' ||
    p === 'Mid' ||
    p === 'Treble' ||
    p === 'Tempo' ||
    p === 'Matched' ||
    p === 'Crossfader'
  );
}

function deriveTriggerState(v: HandGestureVisualStateCompat, isGrabActive: boolean): TriggerVisualState {
  if (v.triggerState) return v.triggerState;
  if (isGrabActive) return 'idle';
  const p = v.poseName ?? '';
  if (p === 'Guarded') return 'guarded';
  if (v.triggerProgress > 0 && v.triggerProgress < 1) return 'holding';
  if (p === 'Playing' || p === 'Paused' || p === 'Cue Set' || p === 'Cue Jumped') return 'latched';
  if (v.triggerProgress >= 1) return 'fired';
  return 'idle';
}

export class PoseChipRenderer {
  private container: HTMLElement;
  private handChips: Map<number, HandChipDom> = new Map();
  private seenIds: Set<number> = new Set();
  private helpOverlayDom: HelpOverlayDom | null = null;

  constructor(container: HTMLElement) {
    this.container = container;
  }

  private createHandChipDom(handId: number): HandChipDom {
    const root = document.createElement('div');
    root.className = 'pose-chip-container';
    root.dataset.handId = String(handId);

    const paramEl = document.createElement('span');
    paramEl.className = 'pose-param-label';
    paramEl.style.display = 'none';

    const poseEl = document.createElement('div');
    poseEl.className = 'pose-chip';
    poseEl.style.position = 'relative';

    const poseTextEl = document.createElement('span');
    poseTextEl.className = 'pose-chip-text';

    const progressWrap = document.createElement('span');
    progressWrap.className = 'pose-progress-wrap';
    progressWrap.style.display = 'none';
    progressWrap.innerHTML =
      '<svg class="pose-progress-svg" aria-hidden="true" style="position: absolute; inset: -4px; width: calc(100% + 8px); height: calc(100% + 8px); pointer-events: none;">' +
      '<circle cx="50%" cy="50%" r="45%" fill="none" stroke="rgba(255,255,255,0.2)" stroke-width="2" />' +
      '<circle class="pose-progress-arc" cx="50%" cy="50%" r="45%" fill="none" stroke="var(--color-deck-a)" stroke-width="2" stroke-dasharray="100" stroke-dashoffset="100" stroke-linecap="round" />' +
      '</svg>';
    const progressCircle = progressWrap.querySelector('.pose-progress-arc') as HTMLElement;

    poseEl.appendChild(poseTextEl);
    poseEl.appendChild(progressWrap);

    const stateEl = document.createElement('span');
    stateEl.className = 'pose-state-badge';
    stateEl.style.display = 'none';

    const valueEl = document.createElement('div');
    valueEl.className = 'value-chip';
    valueEl.style.display = 'none';

    root.appendChild(paramEl);
    root.appendChild(poseEl);
    root.appendChild(stateEl);
    root.appendChild(valueEl);

    this.container.appendChild(root);

    return {
      root,
      paramEl,
      poseEl,
      poseTextEl,
      progressWrap,
      progressCircle,
      stateEl,
      valueEl,
      lastTransform: '',
      lastDeck: '',
      lastParam: '',
      lastPose: '',
      lastState: '',
      lastValue: '',
      lastProgress: -1,
      lastGrab: null,
      lastTriggerState: null
    };
  }

  private ensureHelpOverlayDom(): HelpOverlayDom {
    if (this.helpOverlayDom) return this.helpOverlayDom;

    const root = document.createElement('div');
    root.className = 'pose-help-ring';
    root.style.position = 'absolute';
    root.style.transform = 'translate(-50%, -50%)';
    root.style.zIndex = '25';
    root.style.pointerEvents = 'none';
    root.style.display = 'none';
    root.style.flexDirection = 'column';
    root.style.alignItems = 'center';
    root.style.gap = '4px';
    root.innerHTML =
      `<svg width="60" height="60" viewBox="0 0 60 60" aria-hidden="true">` +
      `<circle cx="30" cy="30" r="${HELP_RING_RADIUS}" fill="none" stroke="rgba(255,255,255,0.2)" stroke-width="3" />` +
      `<circle class="pose-help-arc" cx="30" cy="30" r="${HELP_RING_RADIUS}" fill="none" stroke="var(--color-text)" stroke-width="3" stroke-dasharray="${HELP_RING_CIRCUMFERENCE}" stroke-dashoffset="${HELP_RING_CIRCUMFERENCE}" stroke-linecap="round" />` +
      `</svg>` +
      `<span class="label-caps" style="background: var(--color-surface-1); padding: 2px 6px; border-radius: 2px;">Gestures</span>`;

    const circleEl = root.querySelector('.pose-help-arc') as HTMLElement;
    this.container.appendChild(root);

    this.helpOverlayDom = {
      root,
      circleEl,
      lastDisplay: 'none',
      lastLeft: '',
      lastTop: '',
      lastOffset: ''
    };
    return this.helpOverlayDom;
  }

  render(visuals: HandGestureVisualStateCompat[], helpProgress = 0, screenWidth = 1440, screenHeight = 800) {
    this.seenIds.clear();

    // 1. Hand wrist pose chips (persistent per-handId DOM pool)
    for (const v of visuals) {
      const paramLabel = deriveActiveParameterLabel(v);
      const isGrabActive = deriveIsGrabActive(v);
      const triggerState = deriveTriggerState(v, isGrabActive);

      if (!v.poseName && !v.valueChipText && !paramLabel && triggerState === 'idle' && !isGrabActive) {
        continue;
      }

      this.seenIds.add(v.handId);
      let dom = this.handChips.get(v.handId);
      if (!dom) {
        dom = this.createHandChipDom(v.handId);
        this.handChips.set(v.handId, dom);
      }

      const transform = `translate3d(${Math.round(v.wristScreenX)}px, ${Math.round(v.wristScreenY)}px, 0) translate(-50%, -100%)`;
      if (dom.lastTransform !== transform) {
        dom.root.style.transform = transform;
        dom.lastTransform = transform;
      }

      if (dom.lastDeck !== v.deckId) {
        dom.root.classList.remove('deck-a', 'deck-b');
        dom.root.classList.add(v.deckId === 'A' ? 'deck-a' : 'deck-b');
        dom.progressCircle.setAttribute('stroke', `var(--color-deck-${v.deckId.toLowerCase()})`);
        dom.lastDeck = v.deckId;
      }

      if (dom.lastGrab !== isGrabActive) {
        dom.root.classList.toggle('is-grab-active', isGrabActive);
        dom.lastGrab = isGrabActive;
      }

      if (dom.lastTriggerState !== triggerState) {
        if (dom.lastTriggerState) {
          dom.root.classList.remove(`trigger-${dom.lastTriggerState}`);
        }
        dom.root.classList.add(`trigger-${triggerState}`);
        dom.root.dataset.triggerState = triggerState;
        dom.lastTriggerState = triggerState;
      }

      if (dom.lastParam !== paramLabel) {
        dom.paramEl.textContent = paramLabel;
        dom.paramEl.style.display = paramLabel ? '' : 'none';
        dom.lastParam = paramLabel;
      }

      const poseText = v.poseName ?? '';
      if (dom.lastPose !== poseText) {
        dom.poseTextEl.textContent = poseText;
        dom.poseEl.style.display = poseText ? '' : 'none';
        dom.lastPose = poseText;
      }

      const badgeText =
        triggerState === 'guarded'
          ? 'GUARDED'
          : triggerState === 'holding'
          ? 'HOLDING'
          : triggerState === 'fired'
          ? 'FIRED'
          : triggerState === 'latched'
          ? 'LATCHED'
          : isGrabActive
          ? 'GRAB'
          : '';
      if (dom.lastState !== badgeText) {
        dom.stateEl.textContent = badgeText;
        dom.stateEl.style.display = badgeText ? '' : 'none';
        dom.lastState = badgeText;
      }

      const valText = v.valueChipText ?? '';
      if (dom.lastValue !== valText) {
        dom.valueEl.textContent = valText;
        dom.valueEl.style.display = valText ? '' : 'none';
        dom.lastValue = valText;
      }

      const prog = v.triggerProgress > 0 ? Math.max(0, Math.min(1, v.triggerProgress)) : 0;
      if (dom.lastProgress !== prog) {
        dom.progressWrap.style.display = prog > 0 ? '' : 'none';
        if (prog > 0) {
          dom.progressCircle.setAttribute('stroke-dashoffset', String((1 - prog) * 100));
        }
        dom.lastProgress = prog;
      }
    }

    // Prune stale hand chips
    for (const [handId, dom] of this.handChips.entries()) {
      if (!this.seenIds.has(handId)) {
        dom.root.remove();
        this.handChips.delete(handId);
      }
    }

    // 2. Help gesture progress ring between hands
    if (helpProgress > 0) {
      const helpDom = this.ensureHelpOverlayDom();
      const clamped = Math.max(0, Math.min(1, helpProgress));
      const leftStr = `${screenWidth / 2}px`;
      const topStr = `${screenHeight * 0.35}px`;
      const offsetStr = String((1 - clamped) * HELP_RING_CIRCUMFERENCE);

      if (helpDom.lastDisplay !== 'flex') {
        helpDom.root.style.display = 'flex';
        helpDom.lastDisplay = 'flex';
      }
      if (helpDom.lastLeft !== leftStr) {
        helpDom.root.style.left = leftStr;
        helpDom.lastLeft = leftStr;
      }
      if (helpDom.lastTop !== topStr) {
        helpDom.root.style.top = topStr;
        helpDom.lastTop = topStr;
      }
      if (helpDom.lastOffset !== offsetStr) {
        helpDom.circleEl.setAttribute('stroke-dashoffset', offsetStr);
        helpDom.lastOffset = offsetStr;
      }
    } else if (this.helpOverlayDom && this.helpOverlayDom.lastDisplay !== 'none') {
      this.helpOverlayDom.root.style.display = 'none';
      this.helpOverlayDom.lastDisplay = 'none';
    }
  }

  clear() {
    for (const dom of this.handChips.values()) {
      dom.root.remove();
    }
    this.handChips.clear();
    if (this.helpOverlayDom) {
      this.helpOverlayDom.root.remove();
      this.helpOverlayDom = null;
    }
    this.container.textContent = '';
  }
}
