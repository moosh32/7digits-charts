// theme-ui.js — Quick theme switcher popover & Settings Appearance panel.
import { iconSvg } from './icons.js';
import {
  THEME_LIST,
  ACCENT_PRESETS,
  themeStore,
  getThemeDef,
} from './theme-store.js';

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

function renderSwatchCard(t, activeId, accentHexOverride) {
  const active = t.id === activeId;
  const accent = accentHexOverride && active ? accentHexOverride : t.tokens['--accent'];
  return `
    <button type="button" class="th-pick-card${active ? ' active' : ''}" data-pick-theme="${esc(t.id)}" aria-pressed="${active ? 'true' : 'false'}">
      <span class="th-swatch" style="background:${t.tokens['--bg']};border-color:${t.tokens['--border']}">
        <span class="th-sw-rail" style="background:${t.tokens['--panel']};border-right-color:${t.tokens['--border']}"></span>
        <span class="th-sw-body">
          <span class="th-sw-bar" style="background:${t.tokens['--panel2']}"></span>
          <span class="th-sw-candles">
            <i style="background:${t.tokens['--up']};height:58%"></i>
            <i style="background:${t.tokens['--down']};height:42%"></i>
            <i style="background:${t.tokens['--up']};height:78%"></i>
            <i style="background:${accent};height:36%"></i>
          </span>
        </span>
      </span>
      <span class="th-pick-meta">
        <span class="th-pick-name">${esc(t.name)}${active ? ` <span class="th-pick-chk">${iconSvg('check', { size: 12 })}</span>` : ''}</span>
        <span class="th-pick-desc">${esc(t.desc)}</span>
      </span>
    </button>
  `;
}

function renderAccentDots(activeAccentId, themeMode) {
  return ACCENT_PRESETS.map((a) => {
    const active = a.id === activeAccentId;
    const swatchBg = a.id === 'theme'
      ? (themeMode === 'light' ? 'linear-gradient(135deg,#2563EB 50%,#0891B2 50%)' : 'linear-gradient(135deg,#3B82F6 50%,#22D3EE 50%)')
      : (themeMode === 'light' ? a.light : a.dark);
    return `
      <button type="button" class="th-acc-btn${active ? ' active' : ''}" data-pick-accent="${esc(a.id)}"
        title="${esc(a.name)}" aria-label="Accent: ${esc(a.name)}" aria-pressed="${active ? 'true' : 'false'}">
        <span class="th-acc-dot" style="background:${swatchBg}"></span>
        <span class="th-acc-lbl">${esc(a.id === 'theme' ? 'Default' : a.name.replace('Brand ', ''))}</span>
      </button>
    `;
  }).join('');
}

export function renderThemeControlsHtml({ compact = false } = {}) {
  const prefs = themeStore.getPrefs();
  const resolved = themeStore.getResolved();
  const activeTheme = getThemeDef(prefs.themeId);
  return `
    <div class="th-ctrl${compact ? ' is-compact' : ''}">
      <div class="th-ctrl-sec">
        <div class="th-ctrl-lbl">Color Theme</div>
        <div class="th-pick-grid${compact ? ' compact' : ''}">
          ${THEME_LIST.map((t) => renderSwatchCard(t, prefs.themeId, resolved.accentHex)).join('')}
        </div>
      </div>
      <div class="th-ctrl-sec">
        <div class="th-ctrl-lbl">Accent Color <span class="th-ctrl-hint">(${esc(activeTheme.mode === 'light' ? 'Daylight tuned' : 'Dark tuned')})</span></div>
        <div class="th-acc-row">
          ${renderAccentDots(prefs.accentId, activeTheme.mode)}
        </div>
      </div>
      <div class="th-ctrl-sec th-ctrl-row">
        <div>
          <div class="th-ctrl-lbl" style="margin:0">Table Density</div>
          <span class="th-ctrl-hint">${prefs.density === 'compact' ? '28px rows' : '34px rows'}</span>
        </div>
        <div class="th-seg" role="group" aria-label="Table density">
          <button type="button" class="th-seg-btn${prefs.density === 'comfortable' ? ' active' : ''}" data-pick-density="comfortable" aria-pressed="${prefs.density === 'comfortable'}">Comfortable</button>
          <button type="button" class="th-seg-btn${prefs.density === 'compact' ? ' active' : ''}" data-pick-density="compact" aria-pressed="${prefs.density === 'compact'}">Compact</button>
        </div>
      </div>
      <div class="th-ctrl-foot">
        <span class="th-ctrl-hint">Instant apply · saved in browser</span>
        <button type="button" class="btn-ghost th-reset-btn" data-pick-reset="1">Reset Default</button>
      </div>
    </div>
  `;
}

export function bindThemeControls(container, { onUpdate = null } = {}) {
  if (!container) return;
  container.querySelectorAll('[data-pick-theme]').forEach((btn) => {
    btn.onclick = () => {
      themeStore.setTheme(btn.dataset.pickTheme);
      if (onUpdate) onUpdate();
    };
  });
  container.querySelectorAll('[data-pick-accent]').forEach((btn) => {
    btn.onclick = () => {
      themeStore.setAccent(btn.dataset.pickAccent);
      if (onUpdate) onUpdate();
    };
  });
  container.querySelectorAll('[data-pick-density]').forEach((btn) => {
    btn.onclick = () => {
      themeStore.setDensity(btn.dataset.pickDensity);
      if (onUpdate) onUpdate();
    };
  });
  const reset = container.querySelector('[data-pick-reset]');
  if (reset) {
    reset.onclick = () => {
      themeStore.reset();
      if (onUpdate) onUpdate();
    };
  }
}

export class ThemeSwitcherPopover {
  constructor(opts = {}) {
    this.btn = opts.button || document.getElementById('btn-theme');
    this.onDensityChange = opts.onDensityChange || null;
    this.pop = null;
    this.isOpen = false;
    this._prevFocus = null;
    this._onDocClick = (e) => {
      if (!this.isOpen) return;
      if (this.pop?.contains(e.target) || this.btn?.contains(e.target)) return;
      this.close();
    };
    this._onKeyDown = (e) => {
      if (e.key === 'Escape' && this.isOpen) {
        e.preventDefault();
        e.stopPropagation();
        this.close();
      }
    };
  }

  wire() {
    if (!this.btn) return;
    this.btn.setAttribute('aria-haspopup', 'dialog');
    this.btn.setAttribute('aria-expanded', 'false');
    this.btn.onclick = (e) => {
      e.stopPropagation();
      if (this.isOpen) this.close();
      else this.open();
    };
    document.addEventListener('click', this._onDocClick);
    document.addEventListener('keydown', this._onKeyDown);
  }

  open() {
    if (!this.btn) return;
    this._prevFocus = document.activeElement;
    if (!this.pop) {
      this.pop = document.createElement('div');
      this.pop.id = 'theme-popover';
      this.pop.className = 'th-popover';
      this.pop.setAttribute('role', 'dialog');
      this.pop.setAttribute('aria-label', 'Appearance and color theme');
      document.body.appendChild(this.pop);
    }
    this.render();
    this.pop.hidden = false;
    this.isOpen = true;
    this.btn.classList.add('active');
    this.btn.setAttribute('aria-expanded', 'true');
    this._position();
    this.pop.querySelector('[data-pick-theme]')?.focus();
  }

  close() {
    if (!this.isOpen) return;
    this.isOpen = false;
    if (this.pop) this.pop.hidden = true;
    if (this.btn) {
      this.btn.classList.remove('active');
      this.btn.setAttribute('aria-expanded', 'false');
    }
    if (this._prevFocus && typeof this._prevFocus.focus === 'function') {
      try { this._prevFocus.focus(); } catch { /* ignore */ }
    }
    this._prevFocus = null;
  }

  _position() {
    if (!this.pop || !this.btn) return;
    const r = this.btn.getBoundingClientRect();
    const popW = 328;
    const margin = 8;
    const left = Math.max(margin, Math.min(window.innerWidth - popW - margin, r.right - popW));
    const top = Math.min(window.innerHeight - 120, r.bottom + 6);
    this.pop.style.left = `${left}px`;
    this.pop.style.top = `${top}px`;
    this.pop.style.width = `${popW}px`;
    this.pop.style.maxHeight = `${Math.max(220, window.innerHeight - top - margin)}px`;
  }

  render() {
    if (!this.pop) return;
    this.pop.innerHTML = `
      <div class="th-pop-head">
        <span>Appearance &amp; Theme</span>
        <button type="button" class="icon-btn th-pop-close" aria-label="Close theme switcher">${iconSvg('close', { size: 13 })}</button>
      </div>
      ${renderThemeControlsHtml({ compact: true })}
    `;
    this.pop.querySelector('.th-pop-close')?.addEventListener('click', () => this.close());
    bindThemeControls(this.pop, {
      onUpdate: () => {
        this.render();
        this._position();
        if (this.onDensityChange) this.onDensityChange(themeStore.getPrefs().density);
      },
    });
  }
}
