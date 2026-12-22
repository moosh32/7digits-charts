// theme-store.js — User-selectable color themes, accent overrides, and density.
// Pure helpers exported for Node unit tests (zero DOM required).
// All component colors flow through CSS custom properties set by this module.

export const LS_THEME_KEY = '7d.ui.theme.v1';
export const LS_DENSITY_KEY = '7d.scan.density.v1'; // preserves existing Screener key

const FONT_SANS = 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif';

export const THEME_LIST = Object.freeze([
  {
    id: 'midnight',
    name: 'Midnight',
    desc: 'Default deep slate-black',
    mode: 'dark',
    tokens: {
      '--bg': '#0B0E11',
      '--bg-elev': '#11151A',
      '--panel': '#11151A',
      '--panel2': '#171C23',
      '--panel-hover': '#1C222B',
      '--panel-sel': '#222A35',
      '--border': '#1E242D',
      '--border-strong': '#2A323E',
      '--text': '#E6EDF3',
      '--muted': '#8B949E',
      '--subtle': '#58616D',
      '--up': '#22C55E',
      '--up-soft': '#86EFAC',
      '--down': '#EF4444',
      '--down-soft': '#FCA5A5',
      '--warn': '#F59E0B',
      '--warn-soft': '#FCD34D',
      '--warn-alt': '#FBBF24',
      '--danger': '#EF4444',
      '--info-soft': '#60A5FA',
      '--dot-yellow': '#EAB308',
      '--accent': '#3B82F6',
      '--accent-dim': 'rgba(59, 130, 246, 0.45)',
      '--accent-soft': 'rgba(59, 130, 246, 0.12)',
      '--accent-ink': '#FFFFFF',
      '--scrollbar-thumb': '#2A323E',
      '--scrollbar-hover': '#3A4454',
      '--watermark': 'rgba(230, 237, 243, 0.04)',
      '--overlay-bg': 'rgba(11, 14, 17, 0.88)',
      '--modal-backdrop': 'rgba(0, 0, 0, 0.68)',
      '--hud-shadow': '0 1px 2px rgba(11, 14, 17, 0.95)',
      '--hud-scrim': 'rgba(0, 0, 0, 0.72)',
      '--row-divider': 'rgba(30, 36, 45, 0.72)',
      '--grid-chart': '#161B22',
      '--color-scheme': 'dark',
    },
  },
  {
    id: 'graphite',
    name: 'Graphite',
    desc: 'Neutral cool gray studio',
    mode: 'dark',
    tokens: {
      '--bg': '#121316',
      '--bg-elev': '#181A1F',
      '--panel': '#181A1F',
      '--panel2': '#202329',
      '--panel-hover': '#262A32',
      '--panel-sel': '#2E333D',
      '--border': '#292D35',
      '--border-strong': '#383E49',
      '--text': '#ECEEF2',
      '--muted': '#9BA1AD',
      '--subtle': '#6B7280',
      '--up': '#22C55E',
      '--up-soft': '#86EFAC',
      '--down': '#F87171',
      '--down-soft': '#FCA5A5',
      '--warn': '#F59E0B',
      '--warn-soft': '#FCD34D',
      '--warn-alt': '#FBBF24',
      '--danger': '#F87171',
      '--info-soft': '#60A5FA',
      '--dot-yellow': '#EAB308',
      '--accent': '#3B82F6',
      '--accent-dim': 'rgba(59, 130, 246, 0.45)',
      '--accent-soft': 'rgba(59, 130, 246, 0.14)',
      '--accent-ink': '#FFFFFF',
      '--scrollbar-thumb': '#343944',
      '--scrollbar-hover': '#464D5B',
      '--watermark': 'rgba(236, 238, 242, 0.045)',
      '--overlay-bg': 'rgba(18, 19, 22, 0.88)',
      '--modal-backdrop': 'rgba(0, 0, 0, 0.65)',
      '--hud-shadow': '0 1px 2px rgba(18, 19, 22, 0.95)',
      '--hud-scrim': 'rgba(0, 0, 0, 0.72)',
      '--row-divider': 'rgba(41, 45, 53, 0.8)',
      '--grid-chart': '#1D2026',
      '--color-scheme': 'dark',
    },
  },
  {
    id: 'tv-obsidian',
    name: 'Obsidian Cyan',
    desc: 'Near-black TradingView feel',
    mode: 'dark',
    tokens: {
      '--bg': '#0D0E12',
      '--bg-elev': '#131722',
      '--panel': '#131722',
      '--panel2': '#1E222D',
      '--panel-hover': '#242936',
      '--panel-sel': '#2A3142',
      '--border': '#252A36',
      '--border-strong': '#363C4E',
      '--text': '#D1D4DC',
      '--muted': '#8E95A5',
      '--subtle': '#5D6678',
      '--up': '#26A69A',
      '--up-soft': '#6EE7B7',
      '--down': '#EF5350',
      '--down-soft': '#FCA5A5',
      '--warn': '#F59E0B',
      '--warn-soft': '#FCD34D',
      '--warn-alt': '#FBBF24',
      '--danger': '#EF5350',
      '--info-soft': '#67E8F9',
      '--dot-yellow': '#EAB308',
      '--accent': '#22D3EE',
      '--accent-dim': 'rgba(34, 211, 238, 0.45)',
      '--accent-soft': 'rgba(34, 211, 238, 0.12)',
      '--accent-ink': '#091116',
      '--scrollbar-thumb': '#2E3444',
      '--scrollbar-hover': '#40485C',
      '--watermark': 'rgba(209, 212, 220, 0.04)',
      '--overlay-bg': 'rgba(13, 14, 18, 0.90)',
      '--modal-backdrop': 'rgba(0, 0, 0, 0.72)',
      '--hud-shadow': '0 1px 2px rgba(13, 14, 18, 0.95)',
      '--hud-scrim': 'rgba(0, 0, 0, 0.72)',
      '--row-divider': 'rgba(37, 42, 54, 0.75)',
      '--grid-chart': '#171C28',
      '--color-scheme': 'dark',
    },
  },
  {
    id: 'deep-navy',
    name: 'Deep Navy',
    desc: 'Institutional night desk',
    mode: 'dark',
    tokens: {
      '--bg': '#08111E',
      '--bg-elev': '#0E1A2B',
      '--panel': '#0E1A2B',
      '--panel2': '#14243B',
      '--panel-hover': '#192E4A',
      '--panel-sel': '#203A5C',
      '--border': '#1F3350',
      '--border-strong': '#2C466B',
      '--text': '#E3ECF7',
      '--muted': '#8CA5C4',
      '--subtle': '#5B7699',
      '--up': '#22C55E',
      '--up-soft': '#86EFAC',
      '--down': '#F87171',
      '--down-soft': '#FCA5A5',
      '--warn': '#F59E0B',
      '--warn-soft': '#FCD34D',
      '--warn-alt': '#FBBF24',
      '--danger': '#F87171',
      '--info-soft': '#7DD3FC',
      '--dot-yellow': '#EAB308',
      '--accent': '#38BDF8',
      '--accent-dim': 'rgba(56, 189, 248, 0.45)',
      '--accent-soft': 'rgba(56, 189, 248, 0.13)',
      '--accent-ink': '#061321',
      '--scrollbar-thumb': '#264063',
      '--scrollbar-hover': '#355682',
      '--watermark': 'rgba(227, 236, 247, 0.04)',
      '--overlay-bg': 'rgba(8, 17, 30, 0.90)',
      '--modal-backdrop': 'rgba(3, 8, 16, 0.74)',
      '--hud-shadow': '0 1px 2px rgba(8, 17, 30, 0.95)',
      '--hud-scrim': 'rgba(0, 0, 0, 0.72)',
      '--row-divider': 'rgba(31, 51, 80, 0.75)',
      '--grid-chart': '#112036',
      '--color-scheme': 'dark',
    },
  },
  {
    id: 'light',
    name: 'Light',
    desc: 'High-contrast daylight desk',
    mode: 'light',
    tokens: {
      '--bg': '#F3F5F8',
      '--bg-elev': '#FFFFFF',
      '--panel': '#FFFFFF',
      '--panel2': '#EAEFF5',
      '--panel-hover': '#E1E7F0',
      '--panel-sel': '#D6E2F5',
      '--border': '#D4DCE6',
      '--border-strong': '#B8C4D4',
      '--text': '#111827',
      '--muted': '#4B5563',
      '--subtle': '#6B7280',
      '--up': '#15803D',
      '--up-soft': '#166534',
      '--down': '#DC2626',
      '--down-soft': '#B91C1C',
      '--warn': '#B45309',
      '--warn-soft': '#92400E',
      '--warn-alt': '#B45309',
      '--danger': '#DC2626',
      '--info-soft': '#1D4ED8',
      '--dot-yellow': '#CA8A04',
      '--accent': '#2563EB',
      '--accent-dim': 'rgba(37, 99, 235, 0.42)',
      '--accent-soft': 'rgba(37, 99, 235, 0.10)',
      '--accent-ink': '#FFFFFF',
      '--scrollbar-thumb': '#BDC8D6',
      '--scrollbar-hover': '#9AA8BC',
      '--watermark': 'rgba(17, 24, 39, 0.045)',
      '--overlay-bg': 'rgba(243, 245, 248, 0.90)',
      '--modal-backdrop': 'rgba(15, 23, 42, 0.42)',
      '--hud-shadow': 'none',
      '--hud-scrim': 'rgba(255, 255, 255, 0.86)',
      '--row-divider': 'rgba(212, 220, 230, 0.85)',
      '--grid-chart': '#E5EBF2',
      '--color-scheme': 'light',
    },
  },
]);

export const ACCENT_PRESETS = Object.freeze([
  { id: 'theme', name: 'Theme Default', dark: null, light: null },
  { id: 'blue', name: 'Blue', dark: '#3B82F6', light: '#2563EB', inkDark: '#FFFFFF', inkLight: '#FFFFFF' },
  { id: 'cyan', name: 'Cyan', dark: '#22D3EE', light: '#0891B2', inkDark: '#091116', inkLight: '#FFFFFF' },
  { id: 'emerald', name: 'Emerald', dark: '#10B981', light: '#059669', inkDark: '#041911', inkLight: '#FFFFFF' },
  { id: 'violet', name: 'Violet', dark: '#8B5CF6', light: '#7C3AED', inkDark: '#FFFFFF', inkLight: '#FFFFFF' },
  { id: 'gold', name: 'Brand Gold', dark: '#C9A227', light: '#9A7410', inkDark: '#11100B', inkLight: '#FFFFFF' },
]);

export const DEFAULT_THEME_ID = 'midnight';
export const DEFAULT_ACCENT_ID = 'theme';
export const DEFAULT_DENSITY = 'comfortable';

export function getThemeDef(themeId) {
  return THEME_LIST.find((t) => t.id === themeId) || THEME_LIST[0];
}

export function getAccentDef(accentId) {
  return ACCENT_PRESETS.find((a) => a.id === accentId) || ACCENT_PRESETS[0];
}

export function hexToRgba(hex, alpha) {
  const clean = String(hex || '').replace('#', '');
  if (clean.length !== 6) return `rgba(59, 130, 246, ${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) {
    return `rgba(59, 130, 246, ${alpha})`;
  }
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function normalizeThemePrefs(raw = {}) {
  const themeId = THEME_LIST.some((t) => t.id === raw?.themeId) ? raw.themeId : DEFAULT_THEME_ID;
  const accentId = ACCENT_PRESETS.some((a) => a.id === raw?.accentId) ? raw.accentId : DEFAULT_ACCENT_ID;
  const density = raw?.density === 'compact' || raw?.density === 'comfortable' ? raw.density : DEFAULT_DENSITY;
  return { themeId, accentId, density };
}

export function resolveThemeTokens(prefs = {}) {
  const { themeId, accentId, density } = normalizeThemePrefs(prefs);
  const theme = getThemeDef(themeId);
  const accentPreset = getAccentDef(accentId);
  const tokens = { ...theme.tokens };
  if (accentPreset.id !== 'theme') {
    const hex = theme.mode === 'light' ? accentPreset.light : accentPreset.dark;
    const ink = theme.mode === 'light' ? accentPreset.inkLight : accentPreset.inkDark;
    tokens['--accent'] = hex;
    tokens['--accent-dim'] = hexToRgba(hex, 0.45);
    tokens['--accent-soft'] = hexToRgba(hex, theme.mode === 'light' ? 0.11 : 0.14);
    tokens['--accent-ink'] = ink;
  }
  return {
    themeId,
    accentId,
    density,
    mode: theme.mode,
    name: theme.name,
    tokens,
    accentHex: tokens['--accent'],
  };
}

export function buildVelaTheme(prefs = {}) {
  const r = resolveThemeTokens(prefs);
  return {
    background: r.tokens['--bg'],
    textColor: r.tokens['--text'],
    gridColor: r.tokens['--grid-chart'],
    borderColor: r.tokens['--border'],
    upColor: r.tokens['--up'],
    downColor: r.tokens['--down'],
    fontFamily: FONT_SANS,
  };
}

export function loadThemePrefs(storage = null) {
  const s = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
  if (!s) return normalizeThemePrefs({});
  let parsed = {};
  try {
    const raw = s.getItem(LS_THEME_KEY);
    if (raw) parsed = JSON.parse(raw) || {};
  } catch { parsed = {}; }
  let density = parsed.density;
  if (density !== 'compact' && density !== 'comfortable') {
    try {
      const legacyDens = s.getItem(LS_DENSITY_KEY);
      if (legacyDens === 'compact' || legacyDens === 'comfortable') density = legacyDens;
    } catch { /* ignore */ }
  }
  return normalizeThemePrefs({ ...parsed, density });
}

export function saveThemePrefs(prefs, storage = null) {
  const clean = normalizeThemePrefs(prefs);
  const s = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
  if (s) {
    try { s.setItem(LS_THEME_KEY, JSON.stringify(clean)); } catch { /* ignore */ }
    try { s.setItem(LS_DENSITY_KEY, clean.density); } catch { /* ignore */ }
  }
  return clean;
}

class ThemeStore {
  constructor() {
    this.prefs = normalizeThemePrefs({});
    this._listeners = new Set();
  }

  init() {
    this.prefs = loadThemePrefs();
    return this.apply();
  }

  getPrefs() {
    return { ...this.prefs };
  }

  getResolved() {
    return resolveThemeTokens(this.prefs);
  }

  getVelaTheme() {
    return buildVelaTheme(this.prefs);
  }

  setTheme(themeId) {
    return this.update({ themeId });
  }

  setAccent(accentId) {
    return this.update({ accentId });
  }

  setDensity(density) {
    return this.update({ density });
  }

  reset() {
    return this.update({
      themeId: DEFAULT_THEME_ID,
      accentId: DEFAULT_ACCENT_ID,
      density: DEFAULT_DENSITY,
    });
  }

  update(patch = {}) {
    this.prefs = saveThemePrefs({ ...this.prefs, ...patch });
    const resolved = this.apply();
    for (const fn of this._listeners) {
      try { fn(resolved, this.getVelaTheme()); } catch { /* ignore */ }
    }
    return resolved;
  }

  apply() {
    const resolved = resolveThemeTokens(this.prefs);
    if (typeof document !== 'undefined') {
      const root = document.documentElement;
      root.dataset.theme = resolved.themeId;
      root.dataset.density = resolved.density;
      root.dataset.themeMode = resolved.mode;
      root.style.colorScheme = resolved.mode;
      for (const [k, v] of Object.entries(resolved.tokens)) {
        root.style.setProperty(k, v);
      }
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute('content', resolved.tokens['--bg']);
    }
    return resolved;
  }

  onChange(fn) {
    this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  }
}

export const themeStore = new ThemeStore();
