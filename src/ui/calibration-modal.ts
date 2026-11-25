import {
  CALIBRATION_STEPS,
  globalCalibrationSession,
  HandCalibrationProfile,
  getActiveCalibrationProfile,
  resetCalibrationProfile
} from '../vision/calibration.ts';
import { NormalizedLandmark } from '../vision/landmarks.ts';

export class CalibrationModal {
  private element: HTMLElement | null = null;
  private onCompleteCallback: ((profile: HandCalibrationProfile) => void) | null = null;
  private isOpen = false;
  private finishButtonText = 'Done';

  constructor(onComplete?: (profile: HandCalibrationProfile) => void) {
    if (onComplete) {
      this.onCompleteCallback = onComplete;
    }
  }

  setFinishButtonText(text: string): void {
    this.finishButtonText = text;
  }

  show(container: HTMLElement = document.body): void {
    if (this.isOpen) return;
    this.isOpen = true;
    globalCalibrationSession.reset();

    this.element = document.createElement('div');
    this.element.id = 'calibration-modal-overlay';
    this.element.className = 'overlay-backdrop';
    this.element.style.display = 'flex';
    this.element.style.alignItems = 'center';
    this.element.style.justifyContent = 'center';
    this.element.style.zIndex = '200';

    this.render();
    container.appendChild(this.element);
    this.attachEvents();
  }

  hide(): void {
    if (!this.isOpen) return;
    this.isOpen = false;
    if (this.element && this.element.parentElement) {
      this.element.parentElement.removeChild(this.element);
    }
    this.element = null;
  }

  getIsOpen(): boolean {
    return this.isOpen;
  }

  /**
   * Feeds landmarks to the calibration session when a frame arrives.
   */
  processFrame(
    landmarks: NormalizedLandmark[],
    now: number,
    videoWidth = 640,
    videoHeight = 360
  ): void {
    if (!this.isOpen || !this.element) return;

    const res = globalCalibrationSession.processFrame(landmarks, now, videoWidth, videoHeight);
    this.updateProgress(res.progress, res.feedback, res.isAllDone);
  }

  private render(): void {
    if (!this.element) return;

    const currentStep = globalCalibrationSession.getCurrentStep();
    const stepIdx = globalCalibrationSession.getStepIndex();
    const totalSteps = globalCalibrationSession.getTotalSteps();
    const isDone = globalCalibrationSession.isComplete();

    if (isDone) {
      this.renderDoneView();
      return;
    }

    if (!currentStep) return;

    this.element.innerHTML = `
      <div class="calibration-card" style="
        background-color: var(--color-surface-1);
        border: var(--border-hairline-strong);
        border-radius: var(--radius-panel);
        padding: var(--space-32);
        max-width: 480px;
        width: 90%;
        display: flex;
        flex-direction: column;
        gap: var(--space-20);
        box-shadow: 0 16px 40px rgba(0, 0, 0, 0.6);
        animation: fadeIn 0.15s ease-out;
      ">
        <!-- Header -->
        <div style="display: flex; justify-content: space-between; align-items: center; border-bottom: var(--border-hairline); padding-bottom: var(--space-12);">
          <div>
            <h3 style="font-size: 16px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.08em; margin: 0;">
              Hand Calibration Sweep
            </h3>
            <span style="font-size: 12px; color: var(--color-text-dim);">Step ${stepIdx + 1} of ${totalSteps}</span>
          </div>
          <button id="btn-calibration-close" style="padding: 4px 10px; font-size: 13px;">Cancel</button>
        </div>

        <!-- Step Indicator Pills -->
        <div style="display: flex; gap: 6px; justify-content: center;">
          ${CALIBRATION_STEPS.map((_, idx) => `
            <div style="
              flex: 1;
              height: 4px;
              border-radius: 2px;
              background-color: ${
                idx < stepIdx
                  ? 'var(--color-deck-b)'
                  : idx === stepIdx
                  ? 'var(--color-text)'
                  : 'var(--color-surface-2)'
              };
            "></div>
          `).join('')}
        </div>

        <!-- Gesture Icon & Title -->
        <div style="display: flex; flex-direction: column; align-items: center; text-align: center; gap: var(--space-8); padding: var(--space-12) 0;">
          <div id="calibration-gesture-icon" style="font-size: 56px; line-height: 1; user-select: none;">
            ${currentStep.icon}
          </div>
          <h4 id="calibration-step-title" style="font-size: 18px; font-weight: 600; margin: 0;">
            ${currentStep.title}
          </h4>
          <p id="calibration-step-instruction" style="font-size: 14px; color: var(--color-text); margin: 0;">
            ${currentStep.instruction}
          </p>
          <span id="calibration-step-hint" style="font-size: 12px; color: var(--color-text-dim);">
            ${currentStep.hint}
          </span>
        </div>

        <!-- Progress Bar & Feedback -->
        <div style="display: flex; flex-direction: column; gap: var(--space-8);">
          <div style="
            width: 100%;
            height: 8px;
            background-color: var(--color-surface-2);
            border-radius: 4px;
            overflow: hidden;
          ">
            <div id="calibration-progress-bar" style="
              width: 0%;
              height: 100%;
              background: linear-gradient(90deg, var(--color-deck-b), var(--color-deck-a));
              transition: width 0.08s ease-out;
            "></div>
          </div>
          <div style="display: flex; justify-content: space-between; font-size: 12px; color: var(--color-text-dim);" class="mono">
            <span id="calibration-feedback-msg">Position your hand in camera</span>
            <span id="calibration-percent">0%</span>
          </div>
        </div>
      </div>
    `;
  }

  private renderDoneView(): void {
    if (!this.element) return;
    const profile = getActiveCalibrationProfile();

    this.element.innerHTML = `
      <div class="calibration-card" style="
        background-color: var(--color-surface-1);
        border: var(--border-hairline-strong);
        border-radius: var(--radius-panel);
        padding: var(--space-32);
        max-width: 480px;
        width: 90%;
        display: flex;
        flex-direction: column;
        gap: var(--space-20);
        box-shadow: 0 16px 40px rgba(0, 0, 0, 0.6);
        animation: fadeIn 0.15s ease-out;
      ">
        <!-- Header -->
        <div style="display: flex; justify-content: space-between; align-items: center; border-bottom: var(--border-hairline); padding-bottom: var(--space-12);">
          <h3 style="font-size: 16px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.08em; margin: 0; color: #4FA3D1;">
            ✓ Hand Ratios Locked In
          </h3>
          <button id="btn-calibration-close" style="padding: 4px 10px; font-size: 13px;">Close</button>
        </div>

        <!-- Success Message -->
        <div style="text-align: center; display: flex; flex-direction: column; align-items: center; gap: 8px;">
          <div style="font-size: 48px;">🎯</div>
          <p style="font-size: 14px; color: var(--color-text); margin: 0;">
            Your personal hand proportions are now calibrated! Scale-normalized ratios will remain consistent whether your hand is close or far from the camera.
          </p>
        </div>

        <!-- Locked Ratios Table -->
        <div style="background-color: var(--color-surface-2); border-radius: var(--radius-control); padding: var(--space-12); display: flex; flex-direction: column; gap: 8px; font-size: 13px;" class="mono">
          <div style="display: flex; justify-content: space-between;">
            <span style="color: var(--color-text-dim);">Extended Finger Ratio</span>
            <span style="color: var(--color-text); font-weight: 600;">${profile.extendedRatio.toFixed(2)}</span>
          </div>
          <div style="display: flex; justify-content: space-between;">
            <span style="color: var(--color-text-dim);">Curled Finger Ratio</span>
            <span style="color: var(--color-text); font-weight: 600;">${profile.curledRatio.toFixed(2)}</span>
          </div>
          <div style="display: flex; justify-content: space-between;">
            <span style="color: var(--color-text-dim);">Spider-Man Inward (Thumb In)</span>
            <span style="color: var(--color-text); font-weight: 600;">≤ ${profile.spidermanInwardDist.toFixed(2)}s</span>
          </div>
          <div style="display: flex; justify-content: space-between;">
            <span style="color: var(--color-text-dim);">Spider-Man Outward (Thumb Out)</span>
            <span style="color: var(--color-text); font-weight: 600;">≥ ${profile.spidermanOutwardDist.toFixed(2)}s</span>
          </div>
          <div style="display: flex; justify-content: space-between;">
            <span style="color: var(--color-text-dim);">Pinch Engage Distance</span>
            <span style="color: var(--color-text); font-weight: 600;">${profile.pinchEngageDist.toFixed(2)}s</span>
          </div>
        </div>

        <!-- Actions -->
        <div style="display: flex; justify-content: flex-end; gap: var(--space-12); margin-top: var(--space-8);">
          <button id="btn-calibration-reset" style="padding: 6px 14px;">Reset Defaults</button>
          <button class="primary" id="btn-calibration-finish" style="padding: 6px 20px;">${this.finishButtonText}</button>
        </div>
      </div>
    `;

    this.attachEvents();
  }

  private updateProgress(progress: number, feedback: string, isAllDone: boolean): void {
    if (!this.element) return;

    if (isAllDone) {
      this.renderDoneView();
      return;
    }

    const currentStep = globalCalibrationSession.getCurrentStep();

    // Check if step changed
    const iconEl = this.element.querySelector('#calibration-gesture-icon');
    if (iconEl && currentStep && iconEl.textContent?.trim() !== currentStep.icon) {
      this.render();
      return;
    }

    const barEl = this.element.querySelector('#calibration-progress-bar') as HTMLElement | null;
    const percentEl = this.element.querySelector('#calibration-percent');
    const feedbackEl = this.element.querySelector('#calibration-feedback-msg');

    const pct = Math.round(progress * 100);
    if (barEl) barEl.style.width = `${pct}%`;
    if (percentEl) percentEl.textContent = `${pct}%`;
    if (feedbackEl) feedbackEl.textContent = feedback;
  }

  private attachEvents(): void {
    if (!this.element) return;

    this.element.querySelector('#btn-calibration-close')?.addEventListener('click', () => {
      this.hide();
    });

    this.element.querySelector('#btn-calibration-finish')?.addEventListener('click', () => {
      if (this.onCompleteCallback) {
        this.onCompleteCallback(getActiveCalibrationProfile());
      }
      this.hide();
    });

    this.element.querySelector('#btn-calibration-reset')?.addEventListener('click', () => {
      resetCalibrationProfile();
      this.renderDoneView();
    });
  }
}
