import * as THREE from 'three';
import type { AvatarAppearance, EyeStyle, HostBridge } from '../core/HostBridge';
import type { EconomyStore } from '../core/EconomyStore';
import { animateAvatarRig, buildAvatarRig, type AvatarRig } from '../core/AvatarBuilder';
import { disposeObject3D } from '../core/ProceduralUtils';

const BODY_COLORS = [
  '#4da6ff', // Sky Blue
  '#00f0ff', // Neon Cyan
  '#00ff9d', // Mint
  '#a6ff00', // Lime
  '#ffb800', // Amber
  '#ff5e3a', // Coral
  '#ff2e93', // Magenta
  '#9d5cff', // Violet
  '#e2e8f0', // Silver White
  '#2b3654', // Dark Slate
];

const ACCENT_COLORS = [
  '#00f0ff',
  '#ff2e93',
  '#00ff9d',
  '#ffb800',
  '#a6ff00',
  '#b97aff',
  '#ff385c',
  '#ffffff',
];

const EYE_STYLES: Array<{ id: EyeStyle; label: string }> = [
  { id: 'cyber-visor', label: 'Cyber-Visor' },
  { id: 'round-eyes', label: 'Runde Augen' },
  { id: 'angry-eyes', label: 'Wut-Augen' },
];

export interface CharacterEditorOptions {
  container: HTMLElement;
  bridge: HostBridge;
  economy: EconomyStore;
  isInitialSetup: boolean;
  onClose: () => void;
}

/**
 * Compact 3D Character Editor with a live rotating Three.js avatar preview.
 * Lets players freely customize Nickname, Body Color, Accent/Visor Color, and Eye Style.
 */
export class CharacterEditorOverlay {
  private readonly options: CharacterEditorOptions;
  private readonly rootEl: HTMLDivElement;

  private draftName: string;
  private draftAppearance: AvatarAppearance;

  // Mini Three.js preview
  private previewRenderer: THREE.WebGLRenderer | null = null;
  private previewScene: THREE.Scene | null = null;
  private previewCamera: THREE.PerspectiveCamera | null = null;
  private previewRig: AvatarRig | null = null;
  private rafId: number | null = null;
  private elapsed = 0;
  private dragRotY = 0.25;
  private isDragging = false;
  private lastDragX = 0;

  constructor(options: CharacterEditorOptions) {
    this.options = options;
    const local = options.bridge.getLocalPlayer();
    this.draftName = local.name;
    this.draftAppearance = { ...local.appearance };

    this.rootEl = document.createElement('div');
    this.rootEl.className = 'ta-editor-backdrop';
    this.options.container.appendChild(this.rootEl);

    this.render();
    this.initPreview3D();
  }

  private render(): void {
    const isStandalone = this.options.bridge.mode === 'standalone';

    const bodySwatches = BODY_COLORS.map(
      (col) => `
        <button
          type="button"
          class="ta-swatch ${this.draftAppearance.bodyColor.toLowerCase() === col ? 'is-active' : ''}"
          style="background:${col}"
          data-body-color="${col}"
          title="${col}"
        ></button>
      `
    ).join('');

    const accentSwatches = ACCENT_COLORS.map(
      (col) => `
        <button
          type="button"
          class="ta-swatch ${this.draftAppearance.accentColor.toLowerCase() === col ? 'is-active' : ''}"
          style="background:${col}"
          data-accent-color="${col}"
          title="${col}"
        ></button>
      `
    ).join('');

    const eyeBtns = EYE_STYLES.map(
      (st) => `
        <button
          type="button"
          class="ta-eye-btn ${this.draftAppearance.eyeStyle === st.id ? 'is-active' : ''}"
          data-eye-style="${st.id}"
        >${st.label}</button>
      `
    ).join('');

    this.rootEl.innerHTML = `
      <div class="ta-editor-modal">
        <div class="ta-editor-preview-col">
          <div class="ta-editor-canvas-wrap">
            <canvas class="ta-editor-canvas"></canvas>
            <span class="ta-editor-drag-hint">Ziehen zum Drehen</span>
          </div>
        </div>

        <div class="ta-editor-controls-col">
          <span class="ta-roulette-eyebrow">TAFELARCADE · AVATAR-EDITOR</span>
          <h2>${this.options.isInitialSetup ? 'Erstelle deinen Charakter' : 'Charakter anpassen'}</h2>

          <div class="ta-editor-field">
            <label>Nickname</label>
            ${
              isStandalone
                ? `<input type="text" maxlength="18" value="${this.escapeHtml(this.draftName)}" data-editor-name />`
                : `<div class="ta-editor-readonly">${this.escapeHtml(this.draftName)} <span>(von TafelVoice)</span></div>`
            }
          </div>

          <div class="ta-editor-field">
            <label>Körper-Hauptfarbe</label>
            <div class="ta-swatch-row">${bodySwatches}</div>
          </div>

          <div class="ta-editor-field">
            <label>Akzent- & Visier-Farbe</label>
            <div class="ta-swatch-row">${accentSwatches}</div>
          </div>

          <div class="ta-editor-field">
            <label>Augen- / Visier-Form</label>
            <div class="ta-eye-row">${eyeBtns}</div>
          </div>

          <div class="ta-editor-actions">
            ${
              this.options.isInitialSetup
                ? ''
                : '<button type="button" class="ta-btn ta-btn-ghost" data-editor-cancel>Abbrechen</button>'
            }
            <button type="button" class="ta-btn ta-btn-primary" data-editor-save>
              ${this.options.isInitialSetup ? 'In die Lobby →' : 'Speichern'}
            </button>
          </div>
        </div>
      </div>
    `;

    this.bindControls();
  }

  private bindControls(): void {
    const nameInput = this.rootEl.querySelector<HTMLInputElement>('[data-editor-name]');
    if (nameInput) {
      nameInput.addEventListener('keydown', (e) => e.stopPropagation());
      nameInput.addEventListener('input', () => {
        this.draftName = nameInput.value;
      });
    }

    this.rootEl.querySelectorAll<HTMLButtonElement>('[data-body-color]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const col = btn.dataset.bodyColor;
        if (!col) return;
        this.draftAppearance.bodyColor = col;
        this.refreshActiveButtons();
        this.rebuildPreviewRig();
      });
    });

    this.rootEl.querySelectorAll<HTMLButtonElement>('[data-accent-color]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const col = btn.dataset.accentColor;
        if (!col) return;
        this.draftAppearance.accentColor = col;
        this.refreshActiveButtons();
        this.rebuildPreviewRig();
      });
    });

    this.rootEl.querySelectorAll<HTMLButtonElement>('[data-eye-style]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const style = btn.dataset.eyeStyle as EyeStyle | undefined;
        if (!style) return;
        this.draftAppearance.eyeStyle = style;
        this.refreshActiveButtons();
        this.rebuildPreviewRig();
      });
    });

    const saveBtn = this.rootEl.querySelector<HTMLButtonElement>('[data-editor-save]');
    saveBtn?.addEventListener('click', () => {
      const cleanName =
        this.options.bridge.mode === 'standalone'
          ? this.draftName.trim() || this.options.bridge.getLocalPlayer().name
          : undefined;
      this.options.economy.saveCharacterCustomization(cleanName, this.draftAppearance);
      this.options.onClose();
    });

    const cancelBtn = this.rootEl.querySelector<HTMLButtonElement>('[data-editor-cancel]');
    cancelBtn?.addEventListener('click', () => {
      this.options.onClose();
    });
  }

  private refreshActiveButtons(): void {
    this.rootEl.querySelectorAll<HTMLButtonElement>('[data-body-color]').forEach((btn) => {
      btn.classList.toggle(
        'is-active',
        btn.dataset.bodyColor?.toLowerCase() === this.draftAppearance.bodyColor.toLowerCase()
      );
    });
    this.rootEl.querySelectorAll<HTMLButtonElement>('[data-accent-color]').forEach((btn) => {
      btn.classList.toggle(
        'is-active',
        btn.dataset.accentColor?.toLowerCase() === this.draftAppearance.accentColor.toLowerCase()
      );
    });
    this.rootEl.querySelectorAll<HTMLButtonElement>('[data-eye-style]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.eyeStyle === this.draftAppearance.eyeStyle);
    });
  }

  private initPreview3D(): void {
    const canvas = this.rootEl.querySelector<HTMLCanvasElement>('.ta-editor-canvas');
    if (!canvas) return;

    const width = 260;
    const height = 340;

    this.previewRenderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
    });
    this.previewRenderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.previewRenderer.setSize(width, height, false);

    this.previewScene = new THREE.Scene();
    this.previewCamera = new THREE.PerspectiveCamera(42, width / height, 0.1, 50);
    this.previewCamera.position.set(0, 1.55, 4.1);
    this.previewCamera.lookAt(0, 1.15, 0);

    this.previewScene.add(new THREE.HemisphereLight('#a8f0ff', '#1e1240', 1.2));
    const key = new THREE.DirectionalLight('#ffffff', 1.4);
    key.position.set(3, 5, 4);
    this.previewScene.add(key);

    const rim = new THREE.PointLight('#00f0ff', 2.0, 10);
    rim.position.set(-2.5, 2.2, -2);
    this.previewScene.add(rim);

    // Neon pedestal
    const ped = new THREE.Mesh(
      new THREE.CylinderGeometry(0.95, 1.1, 0.18, 16),
      new THREE.MeshStandardMaterial({
        color: '#141d3a',
        emissive: '#00f0ff',
        emissiveIntensity: 0.25,
        metalness: 0.7,
        roughness: 0.3,
      })
    );
    ped.position.y = -0.09;
    this.previewScene.add(ped);

    this.rebuildPreviewRig();

    // Pointer drag to rotate avatar 360°
    canvas.addEventListener('pointerdown', (e) => {
      this.isDragging = true;
      this.lastDragX = e.clientX;
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!this.isDragging) return;
      const dx = e.clientX - this.lastDragX;
      this.lastDragX = e.clientX;
      this.dragRotY += dx * 0.014;
    });
    canvas.addEventListener('pointerup', () => {
      this.isDragging = false;
    });

    let lastTs = performance.now();
    const tick = (now: number) => {
      this.rafId = requestAnimationFrame(tick);
      const dt = Math.min((now - lastTs) / 1000, 0.05);
      lastTs = now;
      this.elapsed += dt;

      if (!this.isDragging) {
        this.dragRotY += dt * 0.45;
      }
      if (this.previewRig) {
        this.previewRig.root.rotation.y = this.dragRotY;
        animateAvatarRig(this.previewRig, dt, this.elapsed, 0, 2.2);
      }
      if (this.previewRenderer && this.previewScene && this.previewCamera) {
        this.previewRenderer.render(this.previewScene, this.previewCamera);
      }
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private rebuildPreviewRig(): void {
    if (!this.previewScene) return;
    if (this.previewRig) {
      this.previewScene.remove(this.previewRig.root);
      disposeObject3D(this.previewRig.root);
      this.previewRig = null;
    }
    const cosmetics = this.options.economy.getState().equippedCosmetics;
    this.previewRig = buildAvatarRig(this.draftAppearance, cosmetics, true);
    this.previewRig.root.rotation.y = this.dragRotY;
    this.previewScene.add(this.previewRig.root);
  }

  private escapeHtml(str: string): string {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  public destroy(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.previewRig && this.previewScene) {
      this.previewScene.remove(this.previewRig.root);
      disposeObject3D(this.previewRig.root);
    }
    this.previewRenderer?.dispose();
    this.previewRenderer = null;
    this.previewScene = null;
    this.previewCamera = null;
    this.rootEl.remove();
  }
}
