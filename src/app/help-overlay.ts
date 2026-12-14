import { appStore } from './store.ts';
import { tutorialController } from './tutorial.ts';
import { HandGestureVisualStateCompat } from '../ui/pose-chip.ts';

const PARAM_TO_GESTURE: Record<string, string> = {
  VOL: 'Volume',
  BASS: 'Bass',
  MID: 'Mid',
  TREBLE: 'Treble',
  TEMPO: 'Tempo',
  XFADE: 'Crossfader',
  'PLAY/PAUSE': 'Play_Pause',
  RESTART: 'Restart',
  CUE: 'Cue_Paused',
  LOOP: 'Loop',
  RESET: 'Reset'
};

const VALID_GESTURE_ATTRS = new Set([
  'Volume',
  'Bass',
  'Mid',
  'Treble',
  'Tempo',
  'Crossfader',
  'Play_Pause',
  'Set_HotCue',
  'Jump_HotCue',
  'Loop',
  'Restart',
  'Cue_Paused',
  'Reset',
  'This list'
]);

export class HelpGesturesOverlay {
  private element: HTMLElement | null = null;
  private unsubscribe: (() => void) | null = null;

  mount(container: HTMLElement): void {
    this.element = document.createElement('div');
    this.element.className = 'overlay-backdrop';

    this.render();
    container.appendChild(this.element);

    this.attachEvents();
    this.unsubscribe = appStore.subscribe(() => {
      // Re-check overlay visibility
    });
  }

  private render() {
    if (!this.element) return;

    this.element.innerHTML = `
      <div class="gestures-overlay-panel">
        <div class="overlay-header">
          <h2 class="overlay-title">Gestures</h2>
          <div class="overlay-header-actions">
            <button id="btn-overlay-tutorial" type="button">Try Tutorial</button>
            <button id="btn-overlay-close" type="button">Close</button>
          </div>
        </div>

        <table class="gestures-table" id="gestures-table">
          <thead>
            <tr>
              <th>Gesture</th>
              <th>How</th>
              <th>Result</th>
            </tr>
          </thead>
          <tbody>
            <tr data-gesture="Volume">
              <td>Volume</td>
              <td>Thumb pinches index fingertip (other fingers open)</td>
              <td>Grabs immediately (0 ms); move up or down</td>
            </tr>
            <tr data-gesture="Bass">
              <td>Bass</td>
              <td>Thumb pinches middle fingertip (other fingers open)</td>
              <td>Grabs immediately (0 ms); move up or down</td>
            </tr>
            <tr data-gesture="Mid">
              <td>Mid</td>
              <td>Thumb pinches ring fingertip (other fingers open)</td>
              <td>Grabs immediately (0 ms); move up or down</td>
            </tr>
            <tr data-gesture="Treble">
              <td>Treble</td>
              <td>Thumb pinches pinky fingertip (other fingers open)</td>
              <td>Grabs immediately (0 ms); move up or down</td>
            </tr>
            <tr data-gesture="Tempo">
              <td>Tempo</td>
              <td>Peace sign, index and middle fingers up</td>
              <td>Move up to speed up, down to slow down</td>
            </tr>
            <tr data-gesture="Crossfader">
              <td>Crossfader</td>
              <td>Point with one finger, either hand</td>
              <td>Slide left or right</td>
            </tr>
            <tr data-gesture="Play_Pause">
              <td>Play or pause</td>
              <td>Thumbs up (four fingers curled, thumb straight up)</td>
              <td>Starts or pauses immediately (0 ms delay)</td>
            </tr>
            <tr data-gesture="Set_HotCue">
              <td>Set Hot Cue</td>
              <td>Rock-On sign (index &amp; pinky up, thumb tucked inward)</td>
              <td>Places Hot Cue 1 at current beat</td>
            </tr>
            <tr data-gesture="Jump_HotCue">
              <td>Jump to Hot Cue</td>
              <td>Spider-Man sign (index &amp; pinky up, thumb pointed outward)</td>
              <td>Jumps to Hot Cue 1 and plays</td>
            </tr>
            <tr data-gesture="Loop">
              <td>Loop (In / Out / Exit)</td>
              <td>Shaka sign (thumb &amp; pinky out)</td>
              <td>Hold for loop duration, drop to start looping; show again to exit</td>
            </tr>
            <tr data-gesture="Restart">
              <td>Restart</td>
              <td>Deliberate open-hand tilt left (≥ 55°, while paused)</td>
              <td>Returns to 0:00 and stays paused</td>
            </tr>
            <tr data-gesture="Cue_Paused">
              <td>Cue (paused)</td>
              <td>Deliberate open-hand tilt right (≥ 55°, while paused)</td>
              <td>Jumps to Hot Cue and stays paused</td>
            </tr>
            <tr data-gesture="Reset">
              <td>Reset</td>
              <td>Make the same pose twice, quickly, without moving</td>
              <td>That control returns to its default</td>
            </tr>
            <tr data-gesture="This list">
              <td>This list</td>
              <td>Raise both open palms, hold</td>
              <td>Shows or hides it</td>
            </tr>
          </tbody>
        </table>

        <div class="overlay-notes">
          <div>Sync matches tempo and lines up the beats. It works best on steady electronic tracks.</div>
          <div>Changing tempo also changes pitch.</div>
          <div>Releasing a pinch briefly guards transport actions so letting go never pauses or restarts.</div>
        </div>

        <div style="margin-top: var(--space-8);">
          <h3 style="font-size: 15px; font-weight: 500; margin-bottom: var(--space-12);">Keyboard</h3>
          <table class="gestures-table" style="max-width: 600px;">
            <thead>
              <tr>
                <th style="width: 80px;">Key</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              <tr><td class="mono">1</td><td>Sync deck A</td></tr>
              <tr><td class="mono">2</td><td>Sync deck B</td></tr>
              <tr><td class="mono">Q</td><td>Deck A slower</td></tr>
              <tr><td class="mono">W</td><td>Deck A faster</td></tr>
              <tr><td class="mono">E</td><td>Deck A Hot Cue (Shift+E to set)</td></tr>
              <tr><td class="mono">I</td><td>Deck B Hot Cue (Shift+I to set)</td></tr>
              <tr><td class="mono">O</td><td>Deck B slower</td></tr>
              <tr><td class="mono">P</td><td>Deck B faster</td></tr>
              <tr><td class="mono">M</td><td>Mute or unmute</td></tr>
              <tr><td class="mono">R</td><td>Start or stop recording</td></tr>
              <tr><td class="mono">T</td><td>Tuning</td></tr>
              <tr><td class="mono">H</td><td>This list</td></tr>
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  private attachEvents() {
    if (!this.element) return;
    this.element.querySelector('#btn-overlay-tutorial')?.addEventListener('click', () => {
      appStore.setGesturesOverlay(false);
      void tutorialController.start();
    });

    this.element.querySelector('#btn-overlay-close')?.addEventListener('click', () => {
      appStore.setGesturesOverlay(false);
    });

    this.element.addEventListener('click', (e) => {
      if (e.target === this.element) {
        appStore.setGesturesOverlay(false);
      }
    });
  }

  updateLiveHighlighting(visuals: HandGestureVisualStateCompat[]) {
    if (!this.element) return;
    const rows = this.element.querySelectorAll('#gestures-table tbody tr');

    rows.forEach((r) => {
      r.classList.remove('active-deck-a', 'active-deck-b');
    });

    for (const v of visuals) {
      const p = v.poseName ?? '';
      let targetAttr = '';
      if (p === 'Play' || p === 'Pause' || p === 'Playing' || p === 'Paused') {
        targetAttr = 'Play_Pause';
      } else if (p.startsWith('Set Cue') || p === 'Cue Set') {
        targetAttr = 'Set_HotCue';
      } else if (p === 'Hot Cue' || p === 'Cue Jumped') {
        targetAttr = 'Jump_HotCue';
      } else if (p === 'Cue') {
        targetAttr = 'Cue_Paused';
      } else if (p === 'Matched') {
        targetAttr = 'Tempo';
      } else if (VALID_GESTURE_ATTRS.has(p)) {
        targetAttr = p;
      } else if (p !== 'Guarded' && v.activeParameterLabel && PARAM_TO_GESTURE[v.activeParameterLabel]) {
        targetAttr = PARAM_TO_GESTURE[v.activeParameterLabel];
      }

      if (!targetAttr || !VALID_GESTURE_ATTRS.has(targetAttr)) continue;

      const row = this.element.querySelector(`[data-gesture="${targetAttr}"]`);
      if (row) {
        row.classList.add(v.deckId === 'A' ? 'active-deck-a' : 'active-deck-b');
      }
    }
  }

  unmount(): void {
    if (this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = null;
    }
    if (this.element && this.element.parentElement) {
      this.element.parentElement.removeChild(this.element);
    }
    this.element = null;
  }
}
