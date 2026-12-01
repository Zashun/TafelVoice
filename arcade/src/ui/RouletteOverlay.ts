import type { SoundManager } from '../core/SoundManager';

export interface RouletteEntry {
  id: string;
  label: string;
  sublabel?: string;
  accentColor: string;
  weight?: number;
}

export interface RouletteOptions {
  container: HTMLElement;
  title: string;
  subtitle: string;
  entries: RouletteEntry[];
  winnerId: string;
  seed: number;
  sound: SoundManager;
  onLand?: () => void;
  countdownSeconds?: number;
  onComplete: () => void;
}

const CARD_WIDTH = 168;
const CARD_GAP = 10;
const CARD_STEP = CARD_WIDTH + CARD_GAP;
const TOTAL_CARDS = 62;
const WINNER_INDEX = 48;
const SPIN_DURATION_MS = 4400;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Reusable CS:GO-style horizontal "Case Opening" Roulette overlay
 * with punchy SoundManager ticks, sub-bass land impact, red center line, and countdown.
 */
export class RouletteOverlay {
  private readonly options: RouletteOptions;
  private readonly rootEl: HTMLDivElement;

  private rafId: number | null = null;
  private countdownTimer: number | null = null;
  private destroyed = false;

  constructor(options: RouletteOptions) {
    this.options = options;
    this.rootEl = document.createElement('div');
    this.rootEl.className = 'ta-roulette-backdrop';
    this.options.container.appendChild(this.rootEl);

    this.mountAndSpin();
  }

  private buildWeightedPool(): RouletteEntry[] {
    const pool: RouletteEntry[] = [];
    for (const entry of this.options.entries) {
      const w = Math.max(1, Math.round(entry.weight ?? 1));
      for (let i = 0; i < w; i++) {
        pool.push(entry);
      }
    }
    return pool.length > 0 ? pool : this.options.entries;
  }

  private mountAndSpin(): void {
    const rng = mulberry32(this.options.seed);
    const pool = this.buildWeightedPool();
    const winnerEntry =
      this.options.entries.find((e) => e.id === this.options.winnerId) ?? pool[0];

    const reel: RouletteEntry[] = [];
    for (let i = 0; i < TOTAL_CARDS; i++) {
      if (i === WINNER_INDEX) {
        reel.push(winnerEntry);
      } else {
        reel.push(pool[Math.floor(rng() * pool.length)]);
      }
    }

    const cardsHtml = reel
      .map(
        (item, idx) => `
          <div class="ta-roulette-card" data-idx="${idx}" style="--r-accent:${item.accentColor}">
            <div class="ta-roulette-card-bar"></div>
            <div class="ta-roulette-card-title">${this.escapeHtml(item.label)}</div>
            ${
              item.sublabel
                ? `<div class="ta-roulette-card-sub">${this.escapeHtml(item.sublabel)}</div>`
                : ''
            }
          </div>
        `
      )
      .join('');

    this.rootEl.innerHTML = `
      <div class="ta-roulette-modal">
        <div class="ta-roulette-header">
          <span class="ta-roulette-eyebrow">${this.escapeHtml(this.options.title)}</span>
          <h2>${this.escapeHtml(this.options.subtitle)}</h2>
        </div>

        <div class="ta-roulette-viewport">
          <div class="ta-roulette-marker"></div>
          <div class="ta-roulette-track">${cardsHtml}</div>
        </div>

        <div class="ta-roulette-footer" data-roulette-status>
          Zufallsrad dreht…
        </div>
      </div>
    `;

    const viewport = this.rootEl.querySelector<HTMLElement>('.ta-roulette-viewport')!;
    const track = this.rootEl.querySelector<HTMLElement>('.ta-roulette-track')!;
    const statusEl = this.rootEl.querySelector<HTMLElement>('[data-roulette-status]')!;

    // Compute exact offset so WINNER_INDEX lands under the red center line
    const viewportCenter = (viewport.clientWidth || 720) / 2;
    const jitter = (rng() * 0.56 - 0.28) * CARD_WIDTH; // subtle authentic off-center tension
    const targetOffset =
      WINNER_INDEX * CARD_STEP + CARD_WIDTH / 2 + jitter - viewportCenter;

    const startTime = performance.now();
    let lastTickCard = -1;

    const animate = (now: number) => {
      if (this.destroyed) return;
      const t = Math.min(1, (now - startTime) / SPIN_DURATION_MS);
      // Quintic ease-out for dramatic slow-down near the red line
      const eased = 1 - Math.pow(1 - t, 4.2);
      const currentOffset = eased * targetOffset;

      track.style.transform = `translate3d(${-currentOffset}px, 0, 0)`;

      const centerPos = currentOffset + viewportCenter;
      const currentCardIdx = Math.floor(centerPos / CARD_STEP);
      if (currentCardIdx !== lastTickCard && currentCardIdx >= 0) {
        lastTickCard = currentCardIdx;
        const pitch = 0.85 + (1 - t) * 0.4;
        this.options.sound.playRouletteTick(pitch);
      }

      if (t < 1) {
        this.rafId = requestAnimationFrame(animate);
      } else {
        this.rafId = null;
        this.options.sound.playRouletteLand();
        this.options.onLand?.();
        const modal = this.rootEl.querySelector<HTMLElement>('.ta-roulette-modal');
        modal?.classList.add('is-impact');
        const winCard = track.querySelector<HTMLElement>(`[data-idx="${WINNER_INDEX}"]`);
        winCard?.classList.add('is-winner');
        this.runCountdown(winnerEntry, statusEl);
      }
    };

    this.rafId = requestAnimationFrame(animate);
  }

  private runCountdown(winner: RouletteEntry, statusEl: HTMLElement): void {
    let remaining = this.options.countdownSeconds ?? 3;
    const updateLabel = () => {
      statusEl.innerHTML = `
        <span class="ta-roulette-win-label" style="color:${winner.accentColor}">
          ★ ${this.escapeHtml(winner.label)}
        </span>
        <span class="ta-roulette-countdown">Startet in ${remaining}…</span>
      `;
    };

    updateLabel();
    this.countdownTimer = window.setInterval(() => {
      if (this.destroyed) return;
      remaining -= 1;
      if (remaining <= 0) {
        if (this.countdownTimer !== null) {
          window.clearInterval(this.countdownTimer);
          this.countdownTimer = null;
        }
        this.options.onComplete();
      } else {
        this.options.sound.playRouletteTick(1.15);
        updateLabel();
      }
    }, 1000);
  }

  private escapeHtml(str: string): string {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  public destroy(): void {
    this.destroyed = true;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.countdownTimer !== null) {
      window.clearInterval(this.countdownTimer);
      this.countdownTimer = null;
    }
    this.rootEl.remove();
  }
}
