import { appStore, DeckId } from '../store.ts';
import { tutorialController } from '../tutorial.ts';
import { ScreenComponent } from '../router.ts';
import { AUDIO_CONFIG } from '../../config.ts';
import { audioEngine } from '../../audio/engine.ts';
import { CalibrationModal } from '../../ui/calibration-modal.ts';
import { HandOverlayRenderer } from '../../ui/hand-overlay.ts';
import { getActiveCalibrationProfile } from '../../vision/calibration.ts';
import { cameraService } from '../../vision/camera.ts';
import { trackerClient } from '../../vision/tracker-client.ts';

export class SetupScreen implements ScreenComponent {
  private element: HTMLElement | null = null;
  private unsubscribe: (() => void) | null = null;
  private calibrationModal: CalibrationModal | null = null;
  private cameraHandOverlay: HandOverlayRenderer | null = null;
  private isTrackingInSetup = false;
  private isMounted = false;
  private lastCamActionsKey = '';
  private calibrationLeadsToStage = false;
  private calibratedThisSession = false;

  mount(container: HTMLElement): void {
    this.isMounted = true;
    this.lastCamActionsKey = '';
    this.element = document.createElement('div');
    this.element.className = 'screen screen-setup';

    this.render();
    container.appendChild(this.element);

    this.unsubscribe = appStore.subscribe(() => {
      this.updateView();
    });
  }

  private render() {
    if (!this.element) return;
    this.element.innerHTML = `
      <div class="setup-container">
        <h2 class="setup-heading">Set up.</h2>
        <div class="setup-panels">
          <!-- Left Panel: Camera -->
          <div class="setup-panel" id="camera-panel">
            <h3 class="setup-panel-title">Camera</h3>
            <div class="camera-preview-box" id="camera-preview-box">
              <video class="camera-preview-video" id="camera-video" playsinline muted autoplay></video>
              <canvas class="camera-preview-canvas" id="camera-canvas"></canvas>
              <div class="camera-status-msg" id="camera-status-msg">
                Digimixer needs your webcam to see your hands. Video is processed here and never uploaded.
              </div>
            </div>
            <div class="camera-actions" id="camera-actions">
              <button class="primary" id="btn-allow-camera">Allow camera</button>
            </div>
          </div>

          <!-- Right Panel: Tracks -->
          <div class="setup-panel" id="tracks-panel">
            <h3 class="setup-panel-title">Tracks</h3>
            <div class="track-drop-areas">
              <!-- Deck A Box -->
              <div class="track-drop-box" id="drop-box-a">
                <div class="track-box-header">
                  <span class="deck-tag deck-tag-a">A</span>
                  <div class="track-box-actions" id="track-actions-a">
                    <button id="btn-choose-file-a">Choose file</button>
                    <input type="file" id="file-input-a" accept="audio/*,.mp3,.wav,.m4a" style="display: none;">
                  </div>
                </div>
                <div class="track-content" id="track-content-a">
                  <span class="camera-status-msg">Drop a file or choose one</span>
                </div>
              </div>

              <!-- Deck B Box -->
              <div class="track-drop-box" id="drop-box-b">
                <div class="track-box-header">
                  <span class="deck-tag deck-tag-b">B</span>
                  <div class="track-box-actions" id="track-actions-b">
                    <button id="btn-choose-file-b">Choose file</button>
                    <input type="file" id="file-input-b" accept="audio/*,.mp3,.wav,.m4a" style="display: none;">
                  </div>
                </div>
                <div class="track-content" id="track-content-b">
                  <span class="camera-status-msg">Drop a file or choose one</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- Footer & Calibrate / Continue button -->
        <div class="setup-footer">
          <button class="primary" id="btn-open-mixer" disabled>Calibrate & Continue</button>
          <div class="setup-missing-text" id="setup-missing-lines"></div>
        </div>
      </div>
    `;

    const camCanvas = this.element.querySelector('#camera-canvas') as HTMLCanvasElement | null;
    if (camCanvas) {
      this.cameraHandOverlay = new HandOverlayRenderer(camCanvas);
      this.cameraHandOverlay.resize(camCanvas.clientWidth || 440, camCanvas.clientHeight || 240);
    }

    this.attachEvents();
    this.updateView();
  }

  private attachEvents() {
    if (!this.element) return;

    // Camera button
    const btnAllowCamera = this.element.querySelector('#btn-allow-camera') as HTMLButtonElement | null;
    if (btnAllowCamera) {
      btnAllowCamera.addEventListener('click', () => this.handleRequestCamera());
    }

    // Open Mixer button
    const btnOpenMixer = this.element.querySelector('#btn-open-mixer') as HTMLButtonElement;
    btnOpenMixer.addEventListener('click', () => {
      if (!btnOpenMixer.disabled) {
        this.handleStartMixer();
      }
    });

    // Deck file inputs & drop targets
    this.setupFileSelection('A');
    this.setupFileSelection('B');
  }

  private setupFileSelection(deckId: DeckId) {
    if (!this.element) return;
    const dropBox = this.element.querySelector(`#drop-box-${deckId.toLowerCase()}`) as HTMLElement;
    const btnChoose = this.element.querySelector(`#btn-choose-file-${deckId.toLowerCase()}`) as HTMLButtonElement;
    const fileInput = this.element.querySelector(`#file-input-${deckId.toLowerCase()}`) as HTMLInputElement;

    btnChoose.addEventListener('click', () => {
      fileInput.click();
    });

    fileInput.addEventListener('change', () => {
      const file = fileInput.files?.[0];
      if (file) {
        this.processFile(deckId, file);
      }
    });

    dropBox.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropBox.classList.add('drag-over');
    });

    dropBox.addEventListener('dragleave', () => {
      dropBox.classList.remove('drag-over');
    });

    dropBox.addEventListener('drop', (e) => {
      e.preventDefault();
      dropBox.classList.remove('drag-over');
      const file = e.dataTransfer?.files?.[0];
      if (file) {
        this.processFile(deckId, file);
      }
    });
  }

  private async processFile(deckId: DeckId, file: File) {
    // Safety check 1: Reject > 200MB
    if (file.size > AUDIO_CONFIG.MAX_FILE_SIZE_BYTES) {
      this.showFileError(deckId);
      return;
    }

    // Safety check 2: audio type
    const isAudio = file.type.startsWith('audio/') || /\.(mp3|wav|m4a|ogg|aac|flac)$/i.test(file.name);
    if (!isAudio) {
      this.showFileError(deckId);
      return;
    }

    try {
      await audioEngine.loadTrackFile(deckId, file);
    } catch {
      this.showFileError(deckId);
    }
  }

  private showFileError(deckId: DeckId) {
    const content = this.element?.querySelector(`#track-content-${deckId.toLowerCase()}`);
    if (content) {
      content.innerHTML = `<span class="track-error-msg">Could not read file — try MP3, WAV or M4A.</span>`;
    }
  }

  private async handleRequestCamera() {
    const video = this.element?.querySelector('#camera-video') as HTMLVideoElement | null;
    if (!video) return;

    try {
      const stream = await cameraService.startCamera(video);
      if (!this.isMounted) {
        cameraService.stopCamera();
        return;
      }

      video.srcObject = stream;
      video.style.display = 'block';
      appStore.setCameraPermission('granted');
      appStore.setCameraStreamActive(true);
    } catch (err: unknown) {
      const error = err as { name?: string };
      if (error && (error.name === 'NotAllowedError' || error.name === 'PermissionDeniedError')) {
        appStore.setCameraPermission('denied');
      } else if (error && (error.name === 'NotFoundError' || error.name === 'DevicesNotFoundError')) {
        appStore.setCameraPermission('not-found');
      } else {
        appStore.setCameraPermission('denied');
      }
    }
  }

  private updateView() {
    if (!this.element) return;
    const state = appStore.getState();

    // Camera panel update
    const camStatusMsg = this.element.querySelector('#camera-status-msg') as HTMLElement;
    const camActions = this.element.querySelector('#camera-actions') as HTMLElement;
    const camVideo = this.element.querySelector('#camera-video') as HTMLVideoElement;

    const profile = getActiveCalibrationProfile();
    const actionsKey = `${state.camera.permission}:${profile.isCalibrated}`;

    if (state.camera.permission === 'granted') {
      camStatusMsg.style.display = 'none';
      const existingStream = cameraService.getStream();
      if (existingStream) {
        if (camVideo.srcObject !== existingStream) {
          camVideo.srcObject = existingStream;
          camVideo.play().catch(() => {});
        }
        camVideo.style.display = 'block';
        this.ensureSetupTracking();
      }

      if (this.lastCamActionsKey !== actionsKey) {
        this.lastCamActionsKey = actionsKey;
        camActions.innerHTML = `
          <div class="camera-on-row">
            <span class="camera-on-label">Camera on.</span>
            <button id="btn-setup-calibrate" class="camera-calibrate-btn">
              ${profile.isCalibrated ? '✓ Recalibrate' : 'Calibrate gestures'}
            </button>
          </div>
        `;

        this.element.querySelector('#btn-setup-calibrate')?.addEventListener('click', () => {
          this.startCalibrationFlow(false);
        });
      }
    } else if (state.camera.permission === 'denied') {
      camVideo.style.display = 'none';
      camStatusMsg.style.display = 'block';
      camStatusMsg.textContent = "The camera is blocked. Allow it in your browser's site settings, or continue with the mouse.";
      if (this.lastCamActionsKey !== actionsKey) {
        this.lastCamActionsKey = actionsKey;
        camActions.innerHTML = `
          <button id="btn-camera-try-again">Try again</button>
          <button id="btn-camera-mouse-instead">Use the mouse instead</button>
        `;
        this.element.querySelector('#btn-camera-try-again')?.addEventListener('click', () => this.handleRequestCamera());
        this.element.querySelector('#btn-camera-mouse-instead')?.addEventListener('click', () => {
          appStore.setCameraPermission('mouse-only');
        });
      }
    } else if (state.camera.permission === 'not-found') {
      camVideo.style.display = 'none';
      camStatusMsg.style.display = 'block';
      camStatusMsg.textContent = 'No camera found.';
      if (this.lastCamActionsKey !== actionsKey) {
        this.lastCamActionsKey = actionsKey;
        camActions.innerHTML = `<button id="btn-camera-mouse-instead">Use the mouse instead</button>`;
        this.element.querySelector('#btn-camera-mouse-instead')?.addEventListener('click', () => {
          appStore.setCameraPermission('mouse-only');
        });
      }
    } else if (state.camera.permission === 'mouse-only') {
      camVideo.style.display = 'none';
      camStatusMsg.style.display = 'block';
      camStatusMsg.textContent = 'Operating with mouse controls.';
      if (this.lastCamActionsKey !== actionsKey) {
        this.lastCamActionsKey = actionsKey;
        camActions.innerHTML = `<button id="btn-camera-try-again">Allow camera</button>`;
        this.element.querySelector('#btn-camera-try-again')?.addEventListener('click', () => this.handleRequestCamera());
      }
    } else {
      // prompt state
      camVideo.style.display = 'none';
      camStatusMsg.style.display = 'block';
      camStatusMsg.textContent = 'Digimixer needs your webcam to see your hands. Video is processed here and never uploaded.';
      if (this.lastCamActionsKey !== actionsKey) {
        this.lastCamActionsKey = actionsKey;
        camActions.innerHTML = `<button class="primary" id="btn-allow-camera">Allow camera</button>`;
        this.element.querySelector('#btn-allow-camera')?.addEventListener('click', () => this.handleRequestCamera());
      }
    }

    // Tracks panel update
    this.updateTrackBox('A');
    this.updateTrackBox('B');

    // Missing requirements & Open Mixer button
    const hasCamera = state.camera.permission === 'granted' || state.camera.permission === 'mouse-only';
    const hasTracks = !!state.decks.A.file && !!state.decks.B.file;

    const btnOpenMixer = this.element.querySelector('#btn-open-mixer') as HTMLButtonElement;
    const missingLines = this.element.querySelector('#setup-missing-lines') as HTMLElement;

    const missing: string[] = [];
    if (!hasTracks) {
      missing.push('Load both tracks to continue.');
    }
    if (!hasCamera) {
      missing.push('Allow the camera or choose the mouse to continue.');
    }

    if (missing.length === 0) {
      btnOpenMixer.disabled = false;

      if (state.camera.permission === 'granted') {
        if (!this.calibratedThisSession) {
          btnOpenMixer.textContent = 'Calibrate & Continue';
          missingLines.textContent = '';
          const note = document.createElement('span');
          note.className = 'setup-missing-text';
          note.textContent = profile.isCalibrated
            ? 'Next: confirm hand signs, then tutorial (saved ratios loaded)'
            : 'Next: configure each hand sign, then tutorial';
          missingLines.appendChild(note);
        } else {
          btnOpenMixer.textContent = 'Open the mixer';
          missingLines.textContent = '';
          const note = document.createElement('span');
          note.className = 'setup-missing-text';
          note.textContent = 'Hand signs calibrated';
          missingLines.appendChild(note);
        }
      } else {
        btnOpenMixer.textContent = 'Open the mixer';
        missingLines.textContent = '';
      }
    } else {
      btnOpenMixer.disabled = true;
      btnOpenMixer.textContent =
        state.camera.permission === 'mouse-only' ? 'Open the mixer' : 'Calibrate & Continue';
      missingLines.textContent = '';
      for (const m of missing) {
        const line = document.createElement('div');
        line.textContent = m;
        missingLines.appendChild(line);
      }
    }
  }

  private handleStartMixer() {
    const state = appStore.getState();

    // Always walk through hand-sign configuration once per session when camera is granted,
    // which then offers Start Tutorial (with Exit/Skip) or Skip to Mixer.
    if (state.camera.permission === 'granted' && !this.calibratedThisSession) {
      this.startCalibrationFlow(true);
      return;
    }

    // Otherwise (mouse-only or already calibrated this session), proceed directly to stage
    appStore.setScreen('stage');
  }

  private startCalibrationFlow(leadsToStage = false) {
    this.calibrationLeadsToStage = leadsToStage;
    this.ensureSetupTracking();

    if (!this.calibrationModal) {
      this.calibrationModal = new CalibrationModal(() => {
        this.calibratedThisSession = true;
        this.updateView();
        if (this.calibrationLeadsToStage) {
          appStore.setScreen('stage');
        }
      });
    }

    this.calibrationModal.setFinishButtonText(leadsToStage ? 'Skip to Mixer' : 'Done');
    this.calibrationModal.setShowTutorialOffer(leadsToStage);
    this.calibrationModal.setOnStartTutorial(
      leadsToStage
        ? () => {
            this.calibratedThisSession = true;
            this.updateView();
            appStore.setScreen('stage');
            void tutorialController.start();
          }
        : null
    );
    this.calibrationModal.attachMediaStream(cameraService.getStream());
    this.ensureSetupTracking();
    this.calibrationModal.show();
  }

  private ensureSetupTracking(): void {
    const camVideo = this.element?.querySelector('#camera-video') as HTMLVideoElement | null;
    const camCanvas = this.element?.querySelector('#camera-canvas') as HTMLCanvasElement | null;
    if (!this.cameraHandOverlay && camCanvas) {
      this.cameraHandOverlay = new HandOverlayRenderer(camCanvas);
      this.cameraHandOverlay.resize(camCanvas.clientWidth || 440, camCanvas.clientHeight || 240);
    }

    if (!this.isTrackingInSetup && camVideo) {
      this.isTrackingInSetup = true;
      trackerClient.start(camVideo, (hands, vw, vh) => {
        const cw = camCanvas?.clientWidth || 440;
        const ch = camCanvas?.clientHeight || 240;
        this.cameraHandOverlay?.resize(cw, ch);
        this.cameraHandOverlay?.render(hands, vw, vh, cw, ch);

        if (this.calibrationModal?.getIsOpen()) {
          this.calibrationModal.processFrame(
            hands[0]?.rawLandmarks ?? [],
            performance.now(),
            vw,
            vh
          );
        }
      });
    }
  }

  private updateTrackBox(deckId: DeckId) {
    if (!this.element) return;
    const state = appStore.getState();
    const deck = state.decks[deckId];
    const content = this.element.querySelector(`#track-content-${deckId.toLowerCase()}`) as HTMLElement;
    if (!content) return;

    if (deck.file) {
      const mins = Math.floor(deck.file.durationSec / 60);
      const secs = Math.floor(deck.file.durationSec % 60);
      const durStr = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;

      let tempoStr = '';
      if (deck.isAnalyzingBpm) {
        tempoStr = 'Analyzing tempo';
      } else if (deck.baseBpm !== null) {
        tempoStr = `${Math.round(deck.baseBpm)} BPM`;
      } else if (deck.bpmDetectionFailed) {
        tempoStr = 'Tempo not found. Type a BPM to enable Sync.';
      }

      content.textContent = '';

      const infoEl = document.createElement('div');
      infoEl.className = 'track-file-info';

      const nameEl = document.createElement('div');
      nameEl.className = 'track-name';
      nameEl.textContent = deck.file.name;
      infoEl.appendChild(nameEl);

      const metaEl = document.createElement('div');
      metaEl.className = 'track-meta';

      if (deck.file.durationSec > 0) {
        const durEl = document.createElement('span');
        durEl.textContent = durStr;
        metaEl.appendChild(durEl);
      }

      const tempoEl = document.createElement('span');
      tempoEl.textContent = tempoStr;
      metaEl.appendChild(tempoEl);

      infoEl.appendChild(metaEl);
      content.appendChild(infoEl);
    }
  }

  unmount(): void {
    if (!this.isMounted && !this.element) return;
    this.isMounted = false;
    this.lastCamActionsKey = '';
    this.calibrationLeadsToStage = false;

    if (this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = null;
    }
    if (this.calibrationModal) {
      this.calibrationModal.hide();
      this.calibrationModal = null;
    }
    if (this.cameraHandOverlay) {
      this.cameraHandOverlay.clear();
      this.cameraHandOverlay = null;
    }

    const nextScreen = appStore.getState().currentScreen;
    if (this.isTrackingInSetup) {
      this.isTrackingInSetup = false;
      if (nextScreen !== 'stage') {
        trackerClient.stop();
      }
    }
    // Keep camera stream active if moving to Stage, or stop if unmounting completely
    if (nextScreen !== 'stage') {
      const hadStream = cameraService.getStream() !== null;
      cameraService.stopCamera();
      if (hadStream && appStore.getState().camera.isStreamActive) {
        queueMicrotask(() => {
          if (!cameraService.getStream() && appStore.getState().camera.isStreamActive) {
            appStore.setCameraStreamActive(false);
          }
        });
      }
    }

    if (this.element && this.element.parentElement) {
      this.element.parentElement.removeChild(this.element);
    }
    this.element = null;
  }
}
