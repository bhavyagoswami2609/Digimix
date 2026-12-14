import {
  CALIBRATION_STEPS,
  CalibrationStepId,
  CalibrationTelemetry,
  globalCalibrationSession,
  HandCalibrationProfile,
  getActiveCalibrationProfile,
  resetCalibrationProfile
} from '../vision/calibration.ts';
import { HAND_CONNECTIONS, NormalizedLandmark } from '../vision/landmarks.ts';
import { cameraService } from '../vision/camera.ts';

const FINGERTIPS = [4, 8, 12, 16, 20];

function getHighlightedTipsForStep(stepId: CalibrationStepId): Set<number> {
  switch (stepId) {
    case 'pinch_index':
      return new Set([4, 8]);
    case 'pinch_middle':
      return new Set([4, 12]);
    case 'pinch_ring':
      return new Set([4, 16]);
    case 'pinch_pinky':
      return new Set([4, 20]);
    case 'thumbs_up':
      return new Set([4]);
    case 'spiderman_inward':
    case 'spiderman_outward':
      return new Set([4, 8, 20]);
    case 'shaka':
      return new Set([4, 20]);
    case 'open':
      return new Set([4, 8, 12, 16, 20]);
    default:
      return new Set();
  }
}

export class CalibrationModal {
  private element: HTMLElement | null = null;
  private onCompleteCallback: ((profile: HandCalibrationProfile) => void) | null = null;
  private onStartTutorialCallback: ((profile: HandCalibrationProfile) => void) | null = null;
  private isOpen = false;
  private finishButtonText = 'Done';
  private showTutorialOffer = false;
  private mediaStream: MediaStream | null = null;

  // Persistent DOM element refs (built once in show(), never wiped via innerHTML)
  private videoEl: HTMLVideoElement | null = null;
  private canvasEl: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private titleEl: HTMLElement | null = null;
  private stepCounterEl: HTMLElement | null = null;
  private previewStatusEl: HTMLElement | null = null;
  private closeBtnEl: HTMLButtonElement | null = null;
  private stepPills: HTMLElement[] = [];
  private stepViewEl: HTMLElement | null = null;
  private doneViewEl: HTMLElement | null = null;
  private iconEl: HTMLElement | null = null;
  private stepTitleEl: HTMLElement | null = null;
  private stepInstructionEl: HTMLElement | null = null;
  private stepHintEl: HTMLElement | null = null;
  private progressBarEl: HTMLElement | null = null;
  private percentEl: HTMLElement | null = null;
  private feedbackEl: HTMLElement | null = null;
  private telScaleEl: HTMLElement | null = null;
  private telRatiosEl: HTMLElement | null = null;
  private telPinchesEl: HTMLElement | null = null;
  private telThumbElevEl: HTMLElement | null = null;
  private telThumbLatEl: HTMLElement | null = null;
  private telAngleEl: HTMLElement | null = null;
  private doneExtEl: HTMLElement | null = null;
  private doneCurlEl: HTMLElement | null = null;
  private doneThumbsEl: HTMLElement | null = null;
  private doneSpInEl: HTMLElement | null = null;
  private doneSpOutEl: HTMLElement | null = null;
  private donePinchEl: HTMLElement | null = null;
  private finishBtnEl: HTMLButtonElement | null = null;
  private startTutorialBtnEl: HTMLButtonElement | null = null;
  private resetBtnEl: HTMLButtonElement | null = null;

  // Render caches & zero-alloc scratch buffers
  private lastRenderedStepId: CalibrationStepId | null = null;
  private lastCanvasW = 0;
  private lastCanvasH = 0;
  private lastPct = -1;
  private lastFeedback = '';
  private lastPreviewStatus = '';
  private lastIsDone = false;
  private readonly screenX = new Float64Array(21);
  private readonly screenY = new Float64Array(21);

  private onKeyDownBound = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && this.isOpen) {
      this.hide();
    }
  };

  constructor(onComplete?: (profile: HandCalibrationProfile) => void) {
    if (onComplete) {
      this.onCompleteCallback = onComplete;
    }
  }

  setFinishButtonText(text: string): void {
    this.finishButtonText = text;
    if (this.finishBtnEl) {
      this.finishBtnEl.textContent = text;
    }
  }

  setShowTutorialOffer(show: boolean): void {
    this.showTutorialOffer = show;
    this.syncDoneActionButtons();
  }

  setOnStartTutorial(cb: ((profile: HandCalibrationProfile) => void) | null): void {
    this.onStartTutorialCallback = cb;
  }

  attachMediaStream(stream: MediaStream | null): void {
    this.mediaStream = stream;
    if (this.videoEl) {
      this.videoEl.srcObject = stream;
      if (stream && typeof this.videoEl.play === 'function') {
        this.videoEl.play().catch(() => {});
      }
    }
  }

  show(container: HTMLElement = document.body): void {
    if (this.isOpen) return;
    this.isOpen = true;
    globalCalibrationSession.reset();

    this.lastRenderedStepId = null;
    this.lastCanvasW = 0;
    this.lastCanvasH = 0;
    this.lastPct = -1;
    this.lastFeedback = '';
    this.lastPreviewStatus = '';
    this.lastIsDone = false;

    this.element = document.createElement('div');
    this.element.id = 'calibration-modal-overlay';
    this.element.className = 'overlay-backdrop calibration-studio-overlay';
    this.element.setAttribute('role', 'dialog');
    this.element.setAttribute('aria-modal', 'true');
    this.element.setAttribute('aria-labelledby', 'calibration-modal-title');
    this.element.style.display = 'flex';
    this.element.style.alignItems = 'center';
    this.element.style.justifyContent = 'center';
    this.element.style.zIndex = '200';

    this.buildStaticDom();
    container.appendChild(this.element);
    this.attachEvents();
    this.syncStepUi();

    const stream = this.mediaStream ?? cameraService.getStream();
    if (stream) {
      this.attachMediaStream(stream);
    }

    window.addEventListener('keydown', this.onKeyDownBound);
    if (this.closeBtnEl && typeof this.closeBtnEl.focus === 'function') {
      this.closeBtnEl.focus();
    }
  }

  hide(): void {
    if (!this.isOpen) return;
    this.isOpen = false;
    window.removeEventListener('keydown', this.onKeyDownBound);

    if (this.videoEl) {
      this.videoEl.srcObject = null;
    }
    this.mediaStream = null;

    if (this.element && this.element.parentElement) {
      this.element.parentElement.removeChild(this.element);
    }

    this.element = null;
    this.videoEl = null;
    this.canvasEl = null;
    this.ctx = null;
    this.titleEl = null;
    this.stepCounterEl = null;
    this.previewStatusEl = null;
    this.closeBtnEl = null;
    this.stepPills = [];
    this.stepViewEl = null;
    this.doneViewEl = null;
    this.iconEl = null;
    this.stepTitleEl = null;
    this.stepInstructionEl = null;
    this.stepHintEl = null;
    this.progressBarEl = null;
    this.percentEl = null;
    this.feedbackEl = null;
    this.telScaleEl = null;
    this.telRatiosEl = null;
    this.telPinchesEl = null;
    this.telThumbElevEl = null;
    this.telThumbLatEl = null;
    this.telAngleEl = null;
    this.doneExtEl = null;
    this.doneCurlEl = null;
    this.doneThumbsEl = null;
    this.doneSpInEl = null;
    this.doneSpOutEl = null;
    this.donePinchEl = null;
    this.finishBtnEl = null;
    this.startTutorialBtnEl = null;
    this.resetBtnEl = null;
    this.lastRenderedStepId = null;
  }

  getIsOpen(): boolean {
    return this.isOpen;
  }

  /**
   * Feeds landmarks to the calibration session and updates skeleton + telemetry + coaching UI.
   */
  processFrame(
    landmarks: NormalizedLandmark[],
    now: number,
    videoWidth = 640,
    videoHeight = 360
  ): void {
    if (!this.isOpen || !this.element) return;

    const res = globalCalibrationSession.processFrame(landmarks, now, videoWidth, videoHeight);
    this.drawOverlay(landmarks, videoWidth, videoHeight, res.stepId);
    this.updateTelemetry(res.telemetry);
    this.updateProgress(res.progress, res.feedback, res.isAllDone, res.telemetry);
  }

  private buildStaticDom(): void {
    if (!this.element) return;
    const totalSteps = globalCalibrationSession.getTotalSteps();

    const pillsHtml = CALIBRATION_STEPS.map(
      (_, idx) => `<div class="calibration-step-pill" data-cal-step-idx="${idx}"></div>`
    ).join('');

    this.element.innerHTML = `
      <div class="calibration-card calibration-studio-card">
        <div class="calibration-header">
          <div>
            <h3 id="calibration-modal-title" class="calibration-title">Hand Calibration Sweep</h3>
            <span id="calibration-step-counter" class="calibration-step-counter mono">Step 1 of ${totalSteps}</span>
          </div>
          <button id="btn-calibration-close" type="button" style="padding: 4px 10px; font-size: 13px;">Cancel</button>
        </div>

        <div class="calibration-studio-body">
          <div class="calibration-preview-pane">
            <video id="calibration-video" class="calibration-preview-video" playsinline muted autoplay></video>
            <canvas id="calibration-canvas" class="calibration-preview-canvas"></canvas>
            <div id="calibration-preview-status" class="calibration-preview-status mono">Show hand to camera</div>
          </div>

          <div class="calibration-coach-pane">
            <div id="calibration-step-view" class="calibration-step-view">
              <div class="calibration-pills-row">${pillsHtml}</div>

              <div class="calibration-step-prompt">
                <div id="calibration-gesture-icon" class="calibration-gesture-icon"></div>
                <h4 id="calibration-step-title" class="calibration-step-title"></h4>
                <p id="calibration-step-instruction" class="calibration-step-instruction"></p>
                <span id="calibration-step-hint" class="calibration-step-hint"></span>
              </div>

              <div class="calibration-progress-block">
                <div class="calibration-progress-track">
                  <div id="calibration-progress-bar" class="calibration-progress-fill" style="width: 0%;"></div>
                </div>
                <div class="calibration-progress-meta mono">
                  <span id="calibration-feedback-msg">Position your hand in camera</span>
                  <span id="calibration-percent">0%</span>
                </div>
              </div>

              <div id="calibration-telemetry-grid" class="calibration-telemetry-grid mono">
                <div class="calibration-tel-cell">
                  <span class="calibration-tel-label">Scale</span>
                  <span id="cal-tel-scale" class="calibration-tel-val">-- px</span>
                </div>
                <div class="calibration-tel-cell">
                  <span class="calibration-tel-label">Palm Angle</span>
                  <span id="cal-tel-angle" class="calibration-tel-val">--°</span>
                </div>
                <div class="calibration-tel-cell calibration-tel-wide">
                  <span class="calibration-tel-label">Finger Ratios (I / M / R / P)</span>
                  <span id="cal-tel-ratios" class="calibration-tel-val">-- / -- / -- / --</span>
                </div>
                <div class="calibration-tel-cell calibration-tel-wide">
                  <span class="calibration-tel-label">Pinch Dist (I / M / R / P)</span>
                  <span id="cal-tel-pinches" class="calibration-tel-val">-- / -- / -- / --</span>
                </div>
                <div class="calibration-tel-cell">
                  <span class="calibration-tel-label">Thumb Elev / Ext</span>
                  <span id="cal-tel-thumb" class="calibration-tel-val">-- / --</span>
                </div>
                <div class="calibration-tel-cell">
                  <span class="calibration-tel-label">Thumb Lat / Mid</span>
                  <span id="cal-tel-thumb-lat" class="calibration-tel-val">-- / --</span>
                </div>
              </div>
            </div>

            <div id="calibration-done-view" class="calibration-done-view" style="display: none;">
              <div class="calibration-done-hero">
                <div class="calibration-done-emoji">🎯</div>
                <p class="calibration-done-summary">
                  Your personal hand proportions are now calibrated! Scale-normalized ratios will remain consistent whether your hand is close or far from the camera.
                </p>
              </div>

              <div class="calibration-done-table mono">
                <div class="calibration-done-row">
                  <span class="calibration-done-key">Extended Finger Ratio</span>
                  <span id="cal-done-ext" class="calibration-done-val">--</span>
                </div>
                <div class="calibration-done-row">
                  <span class="calibration-done-key">Curled Finger Ratio</span>
                  <span id="cal-done-curl" class="calibration-done-val">--</span>
                </div>
                <div class="calibration-done-row">
                  <span class="calibration-done-key">Thumbs Up Elev / Ext</span>
                  <span id="cal-done-thumbs" class="calibration-done-val">--</span>
                </div>
                <div class="calibration-done-row">
                  <span class="calibration-done-key">Rock-On (Thumb In)</span>
                  <span id="cal-done-sp-in" class="calibration-done-val">--</span>
                </div>
                <div class="calibration-done-row">
                  <span class="calibration-done-key">Spider-Man (Thumb Out)</span>
                  <span id="cal-done-sp-out" class="calibration-done-val">--</span>
                </div>
                <div class="calibration-done-row">
                  <span class="calibration-done-key">Pinch Engage Distance</span>
                  <span id="cal-done-pinch" class="calibration-done-val">--</span>
                </div>
              </div>

              <div class="calibration-done-actions">
                <button id="btn-calibration-reset" class="calibration-btn-reset" type="button">Reset Defaults</button>
                <button id="btn-calibration-finish" class="calibration-btn-finish" type="button"></button>
                <button id="btn-calibration-start-tutorial" class="primary calibration-btn-tutorial" type="button" hidden>Start Tutorial</button>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;

    this.videoEl = this.element.querySelector('#calibration-video') as HTMLVideoElement | null;
    this.canvasEl = this.element.querySelector('#calibration-canvas') as HTMLCanvasElement | null;
    this.ctx = this.canvasEl ? this.canvasEl.getContext('2d') : null;
    this.titleEl = this.element.querySelector('#calibration-modal-title');
    this.stepCounterEl = this.element.querySelector('#calibration-step-counter');
    this.previewStatusEl = this.element.querySelector('#calibration-preview-status');
    this.closeBtnEl = this.element.querySelector('#btn-calibration-close') as HTMLButtonElement | null;
    this.stepPills = Array.from(this.element.querySelectorAll('.calibration-step-pill'));
    this.stepViewEl = this.element.querySelector('#calibration-step-view');
    this.doneViewEl = this.element.querySelector('#calibration-done-view');
    this.iconEl = this.element.querySelector('#calibration-gesture-icon');
    this.stepTitleEl = this.element.querySelector('#calibration-step-title');
    this.stepInstructionEl = this.element.querySelector('#calibration-step-instruction');
    this.stepHintEl = this.element.querySelector('#calibration-step-hint');
    this.progressBarEl = this.element.querySelector('#calibration-progress-bar');
    this.percentEl = this.element.querySelector('#calibration-percent');
    this.feedbackEl = this.element.querySelector('#calibration-feedback-msg');
    this.telScaleEl = this.element.querySelector('#cal-tel-scale');
    this.telRatiosEl = this.element.querySelector('#cal-tel-ratios');
    this.telPinchesEl = this.element.querySelector('#cal-tel-pinches');
    this.telThumbElevEl = this.element.querySelector('#cal-tel-thumb');
    this.telThumbLatEl = this.element.querySelector('#cal-tel-thumb-lat');
    this.telAngleEl = this.element.querySelector('#cal-tel-angle');
    this.doneExtEl = this.element.querySelector('#cal-done-ext');
    this.doneCurlEl = this.element.querySelector('#cal-done-curl');
    this.doneThumbsEl = this.element.querySelector('#cal-done-thumbs');
    this.doneSpInEl = this.element.querySelector('#cal-done-sp-in');
    this.doneSpOutEl = this.element.querySelector('#cal-done-sp-out');
    this.donePinchEl = this.element.querySelector('#cal-done-pinch');
    this.resetBtnEl = this.element.querySelector('#btn-calibration-reset') as HTMLButtonElement | null;
    this.finishBtnEl = this.element.querySelector('#btn-calibration-finish') as HTMLButtonElement | null;
    this.startTutorialBtnEl = this.element.querySelector('#btn-calibration-start-tutorial') as HTMLButtonElement | null;
    this.syncDoneActionButtons();
  }

  private syncStepUi(): void {
    const currentStep = globalCalibrationSession.getCurrentStep();
    const stepIdx = globalCalibrationSession.getStepIndex();
    const totalSteps = globalCalibrationSession.getTotalSteps();

    if (!currentStep) return;

    this.lastRenderedStepId = currentStep.id;
    if (this.stepCounterEl) {
      this.stepCounterEl.textContent = `Step ${stepIdx + 1} of ${totalSteps}`;
    }
    if (this.iconEl) {
      this.iconEl.textContent = currentStep.icon;
      this.iconEl.hidden = !currentStep.icon;
    }
    if (this.stepTitleEl) this.stepTitleEl.textContent = currentStep.title;
    if (this.stepInstructionEl) this.stepInstructionEl.textContent = currentStep.instruction;
    if (this.stepHintEl) this.stepHintEl.textContent = currentStep.hint;

    for (let i = 0; i < this.stepPills.length; i++) {
      const pill = this.stepPills[i];
      pill.style.backgroundColor =
        i < stepIdx
          ? 'var(--color-deck-b)'
          : i === stepIdx
          ? 'var(--color-text)'
          : 'var(--color-surface-2)';
    }
  }

  private syncDoneActionButtons(): void {
    if (this.finishBtnEl) {
      this.finishBtnEl.textContent = this.finishButtonText;
      this.finishBtnEl.classList.toggle('primary', !this.showTutorialOffer);
    }
    if (this.startTutorialBtnEl) {
      this.startTutorialBtnEl.hidden = !this.showTutorialOffer;
    }
  }

  private syncDoneValues(): void {
    const profile = getActiveCalibrationProfile();
    if (this.doneExtEl) this.doneExtEl.textContent = profile.extendedRatio.toFixed(2);
    if (this.doneCurlEl) this.doneCurlEl.textContent = profile.curledRatio.toFixed(2);
    if (this.doneThumbsEl) {
      this.doneThumbsEl.textContent = `${profile.thumbsUpElevationRatio.toFixed(2)} / ${profile.thumbsUpExtensionRatio.toFixed(2)}`;
    }
    if (this.doneSpInEl) this.doneSpInEl.textContent = `≤ ${profile.spidermanInwardDist.toFixed(2)}s`;
    if (this.doneSpOutEl) this.doneSpOutEl.textContent = `≥ ${profile.spidermanOutwardDist.toFixed(2)}s`;
    if (this.donePinchEl) this.donePinchEl.textContent = `${profile.pinchEngageDist.toFixed(2)}s`;
  }

  private showDoneView(): void {
    if (!this.lastIsDone) {
      this.lastIsDone = true;
      if (this.stepViewEl) this.stepViewEl.style.display = 'none';
      if (this.doneViewEl) this.doneViewEl.style.display = 'flex';
      if (this.titleEl) {
        this.titleEl.textContent = '✓ Hand Ratios Locked In';
        this.titleEl.style.color = '#4FA3D1';
      }
      if (this.stepCounterEl) this.stepCounterEl.textContent = 'Complete';
      if (this.closeBtnEl) this.closeBtnEl.textContent = 'Close';
      if (this.previewStatusEl) this.previewStatusEl.textContent = 'Calibrated';
      for (let i = 0; i < this.stepPills.length; i++) {
        this.stepPills[i].style.backgroundColor = 'var(--color-deck-b)';
      }
    }
    this.syncDoneValues();
  }

  private drawOverlay(
    landmarks: NormalizedLandmark[],
    videoWidth: number,
    videoHeight: number,
    stepId: CalibrationStepId
  ): void {
    if (!this.canvasEl || !this.ctx) return;

    const drawW = this.canvasEl.clientWidth || 480;
    const drawH = this.canvasEl.clientHeight || 270;
    const dpr = window.devicePixelRatio || 1;

    if (drawW !== this.lastCanvasW || drawH !== this.lastCanvasH) {
      this.canvasEl.width = drawW * dpr;
      this.canvasEl.height = drawH * dpr;
      this.lastCanvasW = drawW;
      this.lastCanvasH = drawH;
      const ctxWithTransform = this.ctx as unknown as {
        setTransform?: (a: number, b: number, c: number, d: number, e: number, f: number) => void;
      };
      if (typeof ctxWithTransform.setTransform === 'function') {
        ctxWithTransform.setTransform(dpr, 0, 0, dpr, 0, 0);
      } else if (dpr !== 1) {
        this.ctx.scale(dpr, dpr);
      }
    }

    const ctx = this.ctx;
    ctx.clearRect(0, 0, drawW, drawH);

    if (!landmarks || landmarks.length < 21 || videoWidth <= 0 || videoHeight <= 0) {
      return;
    }

    for (let i = 0; i < 21; i++) {
      const lm = landmarks[i];
      if (!lm || !Number.isFinite(lm.x) || !Number.isFinite(lm.y)) return;
    }

    // Compute object-fit: cover transform matching videoToScreen
    const containerAspect = drawW / drawH;
    const videoAspect = videoWidth / videoHeight;
    let rw: number;
    let rh: number;
    let ox = 0;
    let oy = 0;
    if (containerAspect > videoAspect) {
      rw = drawW;
      rh = drawW / videoAspect;
      oy = (drawH - rh) / 2;
    } else {
      rh = drawH;
      rw = drawH * videoAspect;
      ox = (drawW - rw) / 2;
    }

    for (let i = 0; i < 21; i++) {
      const lm = landmarks[i];
      this.screenX[i] = (1 - lm.x) * rw + ox;
      this.screenY[i] = lm.y * rh + oy;
    }

    // 1. Skeleton connections
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.beginPath();
    for (let i = 0; i < HAND_CONNECTIONS.length; i++) {
      const [fromIdx, toIdx] = HAND_CONNECTIONS[i];
      ctx.moveTo(this.screenX[fromIdx], this.screenY[fromIdx]);
      ctx.lineTo(this.screenX[toIdx], this.screenY[toIdx]);
    }
    ctx.stroke();

    // 2. Non-tip joints batched
    ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
    ctx.beginPath();
    for (let i = 0; i < 21; i++) {
      if (i === 4 || i === 8 || i === 12 || i === 16 || i === 20) continue;
      const x = this.screenX[i];
      const y = this.screenY[i];
      ctx.moveTo(x + 2.5, y);
      ctx.arc(x, y, 2.5, 0, Math.PI * 2);
    }
    ctx.fill();

    // 3. Fingertips with step-relevant highlights
    const highlighted = getHighlightedTipsForStep(stepId);
    for (let i = 0; i < FINGERTIPS.length; i++) {
      const tipIdx = FINGERTIPS[i];
      ctx.beginPath();
      ctx.arc(this.screenX[tipIdx], this.screenY[tipIdx], highlighted.has(tipIdx) ? 5 : 3.5, 0, Math.PI * 2);
      ctx.fillStyle = highlighted.has(tipIdx) ? '#4FA3D1' : 'rgba(255, 255, 255, 0.9)';
      ctx.fill();
    }
  }

  private updateTelemetry(telemetry: CalibrationTelemetry | null): void {
    if (!telemetry) {
      if (this.telScaleEl && this.telScaleEl.textContent !== '-- px') this.telScaleEl.textContent = '-- px';
      if (this.telAngleEl && this.telAngleEl.textContent !== '--°') this.telAngleEl.textContent = '--°';
      if (this.telRatiosEl && this.telRatiosEl.textContent !== '-- / -- / -- / --') {
        this.telRatiosEl.textContent = '-- / -- / -- / --';
      }
      if (this.telPinchesEl && this.telPinchesEl.textContent !== '-- / -- / -- / --') {
        this.telPinchesEl.textContent = '-- / -- / -- / --';
      }
      if (this.telThumbElevEl && this.telThumbElevEl.textContent !== '-- / --') {
        this.telThumbElevEl.textContent = '-- / --';
      }
      if (this.telThumbLatEl && this.telThumbLatEl.textContent !== '-- / --') {
        this.telThumbLatEl.textContent = '-- / --';
      }
      return;
    }

    if (this.telScaleEl) {
      this.telScaleEl.textContent = `${Math.round(telemetry.scale)} px`;
    }
    if (this.telAngleEl) {
      const deg = Math.round(telemetry.palmAngleDeg);
      this.telAngleEl.textContent = `${deg > 0 ? '+' : ''}${deg}°`;
    }
    if (this.telRatiosEl) {
      const r = telemetry.fingerRatios;
      this.telRatiosEl.textContent = `${r.index.toFixed(2)} / ${r.middle.toFixed(2)} / ${r.ring.toFixed(2)} / ${r.pinky.toFixed(2)}`;
    }
    if (this.telPinchesEl) {
      const p = telemetry.pinchDistances;
      this.telPinchesEl.textContent = `${p.index.toFixed(2)} / ${p.middle.toFixed(2)} / ${p.ring.toFixed(2)} / ${p.pinky.toFixed(2)}`;
    }
    if (this.telThumbElevEl) {
      this.telThumbElevEl.textContent = `${telemetry.thumbElevationRatio.toFixed(2)} / ${telemetry.thumbExtensionRatio.toFixed(2)}`;
    }
    if (this.telThumbLatEl) {
      this.telThumbLatEl.textContent = `${telemetry.thumbLateral.toFixed(2)} / ${telemetry.thumbMidBaseDist.toFixed(2)}`;
    }
  }

  private updateProgress(
    progress: number,
    feedback: string,
    isAllDone: boolean,
    telemetry: CalibrationTelemetry | null
  ): void {
    if (!this.element) return;

    if (isAllDone) {
      this.showDoneView();
      return;
    }

    const currentStep = globalCalibrationSession.getCurrentStep();
    if (currentStep && currentStep.id !== this.lastRenderedStepId) {
      this.syncStepUi();
    }

    const pct = Math.round(progress * 100);
    if (this.lastPct !== pct) {
      this.lastPct = pct;
      if (this.progressBarEl) this.progressBarEl.style.width = `${pct}%`;
      if (this.percentEl) this.percentEl.textContent = `${pct}%`;
    }

    if (this.lastFeedback !== feedback) {
      this.lastFeedback = feedback;
      if (this.feedbackEl) this.feedbackEl.textContent = feedback;
    }

    const previewStatus = telemetry ? `Scale ${Math.round(telemetry.scale)} px` : feedback;
    if (this.lastPreviewStatus !== previewStatus) {
      this.lastPreviewStatus = previewStatus;
      if (this.previewStatusEl) this.previewStatusEl.textContent = previewStatus;
    }
  }

  private attachEvents(): void {
    this.closeBtnEl?.addEventListener('click', () => {
      this.hide();
    });

    this.finishBtnEl?.addEventListener('click', () => {
      if (this.onCompleteCallback) {
        this.onCompleteCallback(getActiveCalibrationProfile());
      }
      this.hide();
    });

    this.startTutorialBtnEl?.addEventListener('click', () => {
      if (this.onStartTutorialCallback) {
        this.onStartTutorialCallback(getActiveCalibrationProfile());
      }
      this.hide();
    });

    this.resetBtnEl?.addEventListener('click', () => {
      resetCalibrationProfile();
      this.syncDoneValues();
    });
  }
}
