import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FakeElement,
  installBrowserShims,
  teardownBrowserShims
} from './e2e/helpers/browser-shim.ts';

let storeMod: typeof import('../src/app/store.ts');
let tutorialMod: typeof import('../src/app/tutorial.ts');
let tutorialOverlayMod: typeof import('../src/ui/tutorial-overlay.ts');
let helpMod: typeof import('../src/app/help-overlay.ts');
let calModalMod: typeof import('../src/ui/calibration-modal.ts');

beforeAll(async () => {
  installBrowserShims();
  vi.resetModules();

  storeMod = await import('../src/app/store.ts');
  tutorialMod = await import('../src/app/tutorial.ts');
  tutorialOverlayMod = await import('../src/ui/tutorial-overlay.ts');
  helpMod = await import('../src/app/help-overlay.ts');
  calModalMod = await import('../src/ui/calibration-modal.ts');
});

afterAll(() => {
  teardownBrowserShims();
});

describe('Tutorial UI & Integration', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    storeMod.appStore.exitTutorial();
    storeMod.appStore.setGesturesOverlay(false);
  });

  it('TutorialOverlay mounts hidden by default and renders active step without inline styles', () => {
    const container = document.createElement('div') as unknown as FakeElement;
    document.body.appendChild(container as unknown as Node);

    const overlay = new tutorialOverlayMod.TutorialOverlay();
    overlay.mount(container as unknown as HTMLElement);

    const card = container.querySelector('#tutorial-coach-card') as unknown as HTMLElement;
    expect(card).toBeTruthy();
    expect(card.hidden).toBe(true);

    overlay.update(
      {
        isActive: true,
        stepIndex: 0,
        totalSteps: tutorialMod.TUTORIAL_STEPS.length,
        isComplete: false,
        completionReason: null
      },
      tutorialMod.TUTORIAL_STEPS[0]
    );

    expect(card.hidden).toBe(false);
    expect(container.querySelector('#tutorial-step-counter')?.textContent).toBe('01 / 14');
    expect(container.querySelector('#tutorial-step-title')?.textContent).toBe(
      tutorialMod.TUTORIAL_STEPS[0].title
    );
    expect(container.querySelector('#btn-tutorial-skip')).toBeTruthy();
    expect(container.querySelector('#btn-tutorial-exit')).toBeTruthy();

    const nodesWithInlineStyle = [card, ...Array.from(card.querySelectorAll('*'))].filter((el) =>
      el.hasAttribute('style')
    );
    expect(nodesWithInlineStyle).toEqual([]);

    overlay.unmount();
  });

  it('HelpGesturesOverlay renders Try Tutorial button in header and triggers tutorialController.start()', () => {
    const startSpy = vi.spyOn(tutorialMod.tutorialController, 'start').mockResolvedValue();
    storeMod.appStore.setGesturesOverlay(true);

    const container = document.createElement('div') as unknown as FakeElement;
    document.body.appendChild(container as unknown as Node);

    const help = new helpMod.HelpGesturesOverlay();
    help.mount(container as unknown as HTMLElement);

    const btn = container.querySelector('.overlay-header #btn-overlay-tutorial') as unknown as FakeElement;
    expect(btn).toBeTruthy();
    expect(btn.hasAttribute('style')).toBe(false);
    expect(btn.textContent?.trim()).toBe('Try Tutorial');

    btn.click();

    expect(storeMod.appStore.getState().overlays.showGestures).toBe(false);
    expect(startSpy).toHaveBeenCalledTimes(1);

    startSpy.mockRestore();
    help.unmount();
  });

  it('CalibrationModal shows both Start Tutorial and Skip to Mixer when showTutorialOffer is enabled', () => {
    const onComplete = vi.fn();
    const onStartTutorial = vi.fn();

    const modal = new calModalMod.CalibrationModal(onComplete);
    modal.setFinishButtonText('Skip to Mixer');
    modal.setShowTutorialOffer(true);
    modal.setOnStartTutorial(onStartTutorial);
    modal.show(document.body);

    const startBtn = document.querySelector('#btn-calibration-start-tutorial') as unknown as HTMLButtonElement;
    const finishBtn = document.querySelector('#btn-calibration-finish') as unknown as HTMLButtonElement;
    expect(startBtn).toBeTruthy();
    expect(finishBtn).toBeTruthy();
    expect(startBtn.hidden).toBe(false);
    expect(startBtn.hasAttribute('style')).toBe(false);
    expect(finishBtn.hasAttribute('style')).toBe(false);
    expect(finishBtn.textContent).toBe('Skip to Mixer');

    startBtn.click();
    expect(onStartTutorial).toHaveBeenCalledTimes(1);
    expect(modal.getIsOpen()).toBe(false);
  });
});
