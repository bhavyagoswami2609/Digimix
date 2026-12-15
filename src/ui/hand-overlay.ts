import { TrackedHand } from '../vision/tracker-client.ts';
import { HAND_CONNECTIONS } from '../vision/landmarks.ts';
import { HandGestureVisualStateCompat } from './pose-chip.ts';

const FINGERTIPS = [4, 8, 12, 16, 20];

export class HandOverlayRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D | null;
  private readonly screenX = new Float64Array(21);
  private readonly screenY = new Float64Array(21);
  private lastResizeW = 0;
  private lastResizeH = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
  }

  resize(width: number, height: number) {
    if (width <= 0 || height <= 0) return;
    if (width === this.lastResizeW && height === this.lastResizeH) return;
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = width * dpr;
    this.canvas.height = height * dpr;
    this.lastResizeW = width;
    this.lastResizeH = height;
    if (this.ctx) {
      const ctxWithTransform = this.ctx as unknown as {
        setTransform?: (a: number, b: number, c: number, d: number, e: number, f: number) => void;
      };
      if (typeof ctxWithTransform.setTransform === 'function') {
        ctxWithTransform.setTransform(dpr, 0, 0, dpr, 0, 0);
      } else if (dpr !== 1) {
        this.ctx.scale(dpr, dpr);
      }
    }
  }

  render(
    hands: TrackedHand[],
    videoWidth: number,
    videoHeight: number,
    stageWidth: number,
    stageHeight: number,
    engagedFingertips?: { [handId: number]: number }, // handId -> fingertip landmark index (8, 12, 16, 20)
    visualStates?: HandGestureVisualStateCompat[]
  ) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    ctx.clearRect(0, 0, stageWidth, stageHeight);

    if (hands.length === 0 || videoWidth <= 0 || videoHeight <= 0 || stageWidth <= 0 || stageHeight <= 0) {
      return;
    }

    // Compute object-fit: cover transform once per frame
    const containerAspect = stageWidth / stageHeight;
    const videoAspect = videoWidth / videoHeight;
    let rw: number;
    let rh: number;
    let ox = 0;
    let oy = 0;
    if (containerAspect > videoAspect) {
      rw = stageWidth;
      rh = stageWidth / videoAspect;
      oy = (stageHeight - rh) / 2;
    } else {
      rh = stageHeight;
      rw = stageHeight * videoAspect;
      ox = (stageWidth - rw) / 2;
    }

    for (const hand of hands) {
      const lms = hand.visualLandmarks ?? hand.rawLandmarks;
      if (!lms || lms.length < 21) continue;

      for (let i = 0; i < 21; i++) {
        const lm = lms[i];
        this.screenX[i] = (1 - lm.x) * rw + ox;
        this.screenY[i] = lm.y * rh + oy;
      }

      const deckColor = hand.deckId === 'A' ? '#E8793A' : '#4FA3D1';

      let visual: HandGestureVisualStateCompat | undefined;
      if (visualStates) {
        for (let i = 0; i < visualStates.length; i++) {
          if (visualStates[i].handId === hand.id) {
            visual = visualStates[i];
            break;
          }
        }
      }

      const engagedTip = engagedFingertips ? engagedFingertips[hand.id] : visual?.engagedFingertip;
      const isPinchVisual =
        engagedTip !== undefined &&
        engagedTip >= 0 &&
        engagedTip < 21 &&
        (!visual ||
          visual.poseName === 'Volume' ||
          visual.poseName === 'Bass' ||
          visual.poseName === 'Mid' ||
          visual.poseName === 'Treble' ||
          visual.activeParameterLabel === 'VOL' ||
          visual.activeParameterLabel === 'BASS' ||
          visual.activeParameterLabel === 'MID' ||
          visual.activeParameterLabel === 'TREBLE');

      // 1. Draw skeleton connections (1.5px white at 80%)
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.8)';
      ctx.beginPath();
      for (let i = 0; i < HAND_CONNECTIONS.length; i++) {
        const [fromIdx, toIdx] = HAND_CONNECTIONS[i];
        ctx.moveTo(this.screenX[fromIdx], this.screenY[fromIdx]);
        ctx.lineTo(this.screenX[toIdx], this.screenY[toIdx]);
      }
      ctx.stroke();

      // 2. Draw pinch connector line between thumb [4] and engaged fingertip
      if (isPinchVisual && engagedTip !== undefined) {
        ctx.save();
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = deckColor;
        ctx.beginPath();
        ctx.moveTo(this.screenX[4], this.screenY[4]);
        ctx.lineTo(this.screenX[engagedTip], this.screenY[engagedTip]);
        ctx.stroke();
        ctx.restore();
      }

      // 3. Draw non-tip joints batched in a single path (3px)
      ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
      ctx.beginPath();
      for (let i = 0; i < 21; i++) {
        if (i === 4 || i === 8 || i === 12 || i === 16 || i === 20) continue;
        const x = this.screenX[i];
        const y = this.screenY[i];
        ctx.moveTo(x + 3, y);
        ctx.arc(x, y, 3, 0, Math.PI * 2);
      }
      ctx.fill();

      // 4. Draw fingertips (4px, colored in deck color if engaged)
      for (let i = 0; i < FINGERTIPS.length; i++) {
        const tipIdx = FINGERTIPS[i];
        const x = this.screenX[tipIdx];
        const y = this.screenY[tipIdx];
        ctx.beginPath();
        ctx.arc(x, y, 4, 0, Math.PI * 2);
        if (engagedTip === tipIdx || (engagedTip !== undefined && tipIdx === 4)) {
          ctx.fillStyle = deckColor;
        } else {
          ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
        }
        ctx.fill();
      }

      // 5. Active pinch / grab halo rings
      if (isPinchVisual && engagedTip !== undefined) {
        ctx.save();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = deckColor;
        ctx.globalAlpha = 0.65;
        ctx.beginPath();
        ctx.moveTo(this.screenX[4] + 7, this.screenY[4]);
        ctx.arc(this.screenX[4], this.screenY[4], 7, 0, Math.PI * 2);
        ctx.moveTo(this.screenX[engagedTip] + 7, this.screenY[engagedTip]);
        ctx.arc(this.screenX[engagedTip], this.screenY[engagedTip], 7, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      } else if (visual?.isGrabActive) {
        const haloIdx = engagedTip !== undefined && engagedTip >= 0 && engagedTip < 21 ? engagedTip : 0;
        ctx.save();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = deckColor;
        ctx.globalAlpha = 0.65;
        ctx.beginPath();
        ctx.arc(this.screenX[haloIdx], this.screenY[haloIdx], 7, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // 6. Trigger state ring around wrist [0]
      const triggerState =
        visual?.triggerState ??
        (visual && visual.triggerProgress > 0
          ? visual.triggerProgress >= 1
            ? 'fired'
            : 'holding'
          : undefined);

      if (triggerState && triggerState !== 'idle') {
        const wx = this.screenX[0];
        const wy = this.screenY[0];
        ctx.save();
        if (triggerState === 'guarded') {
          ctx.lineWidth = 2;
          ctx.strokeStyle = 'rgba(236, 233, 228, 0.5)';
          ctx.setLineDash([3, 3]);
          ctx.beginPath();
          ctx.arc(wx, wy, 12, 0, Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([]);
        } else if (triggerState === 'holding') {
          const prog = Math.max(0, Math.min(1, visual?.triggerProgress ?? 0));
          if (prog > 0) {
            ctx.lineWidth = 2.5;
            ctx.strokeStyle = deckColor;
            ctx.beginPath();
            ctx.arc(wx, wy, 12, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * prog);
            ctx.stroke();
          }
        } else if (triggerState === 'fired' || triggerState === 'latched') {
          ctx.lineWidth = 2.5;
          ctx.strokeStyle = deckColor;
          ctx.beginPath();
          ctx.arc(wx, wy, 12, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.restore();
      }
    }
  }

  clear() {
    if (this.ctx) {
      this.ctx.clearRect(0, 0, this.canvas.width || 1440, this.canvas.height || 800);
    }
  }
}
