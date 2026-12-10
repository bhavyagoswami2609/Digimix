import { AUDIO_CONFIG } from '../config.ts';
import { appStore, DeckId, DeckState } from '../app/store.ts';
import { audioEngine } from '../audio/engine.ts';
import { calculateBeatPhase } from '../audio/beatgrid.ts';
import { tempoCurve } from '../audio/curves.ts';
import { computeMatchReadout } from '../audio/sync.ts';

function getEffectivePlaybackRate(deckId: DeckId, deck: DeckState): number {
  const node = audioEngine.getDeck(deckId);
  if (node) {
    return node.getActualPlaybackRate();
  }
  let rate = tempoCurve(deck.tempo).playbackRate;
  if (deck.isNudgingSlower) rate *= AUDIO_CONFIG.NUDGE_MULTIPLIER_SLOWER;
  if (deck.isNudgingFaster) rate *= AUDIO_CONFIG.NUDGE_MULTIPLIER_FASTER;
  return rate;
}

export class MatchReadoutUI {
  private container: HTMLElement;
  private intervalId: number | null = null;

  constructor(container: HTMLElement) {
    this.container = container;
    this.render();
    this.startLoop();
  }

  private startLoop() {
    // 15 Hz is every ~66.6 ms
    const scheduleInterval =
      typeof window !== 'undefined' && typeof window.setInterval === 'function'
        ? window.setInterval.bind(window)
        : setInterval;
    this.intervalId = scheduleInterval(() => {
      this.render();
    }, 1000 / 15) as unknown as number;
  }

  public render(): void {
    const state = appStore.getState();
    const isBothPlaying = state.decks.A.isPlaying && state.decks.B.isPlaying;
    const baseBpmA = state.decks.A.baseBpm;
    const baseBpmB = state.decks.B.baseBpm;

    if (!baseBpmA || !baseBpmB) {
      this.container.innerHTML = `
        <span id="match-tempo-diff">Tempo diff --</span>
        <span id="match-beat-offset">Beat offset --</span>
      `;
      return;
    }

    const displayedBpmA = baseBpmA * getEffectivePlaybackRate('A', state.decks.A);
    const displayedBpmB = baseBpmB * getEffectivePlaybackRate('B', state.decks.B);

    if (!isBothPlaying) {
      if (!state.tutorial.isActive) {
        this.container.innerHTML = `
          <span id="match-tempo-diff">Tempo diff --</span>
          <span id="match-beat-offset">Beat offset --</span>
        `;
        return;
      }

      const tempoDiffBpm = displayedBpmA - displayedBpmB;
      if (Math.abs(tempoDiffBpm) <= AUDIO_CONFIG.MATCH_TOLERANCE.BPM_DIFF) {
        this.container.innerHTML = `<span class="match-matched">Matched</span>`;
      } else {
        const signTempo = tempoDiffBpm >= 0 ? '+' : '';
        this.container.innerHTML = `
          <span id="match-tempo-diff">Tempo diff ${signTempo}${tempoDiffBpm.toFixed(1)} BPM</span>
          <span id="match-beat-offset">Beat offset --</span>
        `;
      }
      return;
    }

    const nodeA = audioEngine.getDeck('A');
    const nodeB = audioEngine.getDeck('B');
    const posA = nodeA ? nodeA.getCurrentPosition() : state.decks.A.currentPositionSec;
    const posB = nodeB ? nodeB.getCurrentPosition() : state.decks.B.currentPositionSec;

    const phaseA = calculateBeatPhase(posA, baseBpmA, state.decks.A.firstBeatOffsetSec);
    const phaseB = calculateBeatPhase(posB, baseBpmB, state.decks.B.firstBeatOffsetSec);

    const match = computeMatchReadout(displayedBpmA, displayedBpmB, phaseA, phaseB);

    if (match.isMatched) {
      this.container.innerHTML = `<span class="match-matched">Matched</span>`;
    } else {
      this.container.innerHTML = `
        <span id="match-tempo-diff">Tempo diff ${match.tempoDiffStr}</span>
        <span id="match-beat-offset">Beat offset ${match.beatOffsetStr}</span>
      `;
    }
  }

  destroy() {
    if (this.intervalId !== null) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
  }
}
