import { TutorialState } from '../app/store.ts';
import { tutorialController, TutorialStepDef } from '../app/tutorial.ts';

export class TutorialOverlay {
  private element: HTMLElement | null = null;
  private counterEl: HTMLElement | null = null;
  private titleEl: HTMLElement | null = null;
  private gestureEl: HTMLElement | null = null;
  private instructionEl: HTMLElement | null = null;
  private hintEl: HTMLElement | null = null;

  mount(container: HTMLElement): void {
    this.element = document.createElement('aside');
    this.element.id = 'tutorial-coach-card';
    this.element.className = 'tutorial-coach-card';
    this.element.hidden = true;
    this.element.setAttribute('aria-live', 'polite');

    this.element.innerHTML = `
      <div class="tutorial-coach-header">
        <span id="tutorial-step-title" class="tutorial-step-title"></span>
        <span id="tutorial-step-counter" class="tutorial-step-counter mono"></span>
      </div>
      <div id="tutorial-step-gesture" class="tutorial-step-gesture mono"></div>
      <p id="tutorial-step-instruction" class="tutorial-step-instruction"></p>
      <div id="tutorial-step-hint" class="tutorial-step-hint mono"></div>
      <div class="tutorial-coach-actions">
        <button id="btn-tutorial-skip" type="button">Skip step</button>
        <button id="btn-tutorial-exit" type="button">Exit tutorial</button>
      </div>
    `;

    container.appendChild(this.element);

    this.counterEl = this.element.querySelector('#tutorial-step-counter');
    this.titleEl = this.element.querySelector('#tutorial-step-title');
    this.gestureEl = this.element.querySelector('#tutorial-step-gesture');
    this.instructionEl = this.element.querySelector('#tutorial-step-instruction');
    this.hintEl = this.element.querySelector('#tutorial-step-hint');

    this.element.querySelector('#btn-tutorial-skip')?.addEventListener('click', () => {
      tutorialController.skipStep();
    });

    this.element.querySelector('#btn-tutorial-exit')?.addEventListener('click', () => {
      tutorialController.exit();
    });
  }

  update(tutState: TutorialState, step: TutorialStepDef | null): void {
    if (!this.element) return;

    if (!tutState.isActive || !step) {
      this.element.hidden = true;
      return;
    }

    this.element.hidden = false;

    const total = Math.max(1, tutState.totalSteps);
    const numStr = String(step.stepNumber).padStart(2, '0');
    const totalStr = String(total).padStart(2, '0');

    if (this.counterEl) this.counterEl.textContent = `${numStr} / ${totalStr}`;
    if (this.titleEl) this.titleEl.textContent = step.title;
    if (this.gestureEl) this.gestureEl.textContent = step.gesture;
    if (this.instructionEl) this.instructionEl.textContent = step.instruction;
    if (this.hintEl) this.hintEl.textContent = step.hint;
  }

  unmount(): void {
    if (this.element && this.element.parentElement) {
      this.element.parentElement.removeChild(this.element);
    }
    this.element = null;
    this.counterEl = null;
    this.titleEl = null;
    this.gestureEl = null;
    this.instructionEl = null;
    this.hintEl = null;
  }
}
