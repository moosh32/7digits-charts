// indicators.js — Built-in indicator catalog (Pine sources, verified to
// compile/run on the PineTS engine) + paste-import normalization.
// Pure data/helpers: imported by chart.js (rendering) and indicators-ui.js
// (picker). Custom user indicators live in the saved Pine list
// (7d.pine.scripts.v1) and are added to the chart as Pine sources.

const ind = (id, name, category, overlay, body) => ({
  id, name, category, overlay,
  source: `//@version=6\nindicator("${name}", overlay=${overlay})\n${body}`,
});

export const INDICATOR_CATEGORIES = ['Trend', 'Momentum', 'Volatility', 'Volume'];

export const INDICATOR_CATALOG = Object.freeze([
  // ── Trend ──
  ind('sma10', 'SMA 10', 'Trend', true, 'plot(ta.sma(close, 10), "SMA10", color.new(#38bdf8, 0), 1)'),
  ind('ma20', 'SMA 20', 'Trend', true, 'plot(ta.sma(close, 20), "SMA20", color.new(#3b82f6, 0), 2)'),
  ind('ma50', 'SMA 50', 'Trend', true, 'plot(ta.sma(close, 50), "SMA50", color.new(#f59e0b, 0), 2)'),
  ind('sma200', 'SMA 200', 'Trend', true, 'plot(ta.sma(close, 200), "SMA200", color.new(#ef4444, 0), 2)'),
  ind('ema9', 'EMA 9', 'Trend', true, 'plot(ta.ema(close, 9), "EMA9", color.new(#38bdf8, 0), 1)'),
  ind('ema20', 'EMA 20', 'Trend', true, 'plot(ta.ema(close, 20), "EMA20", color.new(#f59e0b, 0), 2)'),
  ind('ema21', 'EMA 21', 'Trend', true, 'plot(ta.ema(close, 21), "EMA21", color.new(#a78bfa, 0), 2)'),
  ind('ema50', 'EMA 50', 'Trend', true, 'plot(ta.ema(close, 50), "EMA50", color.new(#22c55e, 0), 2)'),
  ind('vwap', 'VWAP', 'Trend', true, 'plot(ta.vwap(hlc3), "VWAP", color.new(#e879f9, 0), 2)'),
  ind('supertrend', 'Supertrend (3, 10)', 'Trend', true,
    '[st, dir] = ta.supertrend(3, 10)\nplot(st, "Supertrend", dir < 0 ? color.new(#22c55e, 0) : color.new(#ef4444, 0), 2)'),
  ind('donchian20', 'Donchian 20', 'Trend', true,
    'plot(ta.highest(high, 20), "Upper", color.new(#3b82f6, 20), 1)\nplot(ta.lowest(low, 20), "Lower", color.new(#3b82f6, 20), 1)'),
  ind('adx', 'ADX / DMI 14', 'Trend', false,
    '[plus, minus, adx] = ta.dmi(14, 14)\nplot(adx, "ADX", color.new(#f59e0b, 0), 2)\nplot(plus, "+DI", color.new(#22c55e, 0), 1)\nplot(minus, "-DI", color.new(#ef4444, 0), 1)\nhline(25, "Trend", color.new(#8b949e, 40))'),
  // ── Momentum ──
  ind('rsi14', 'RSI 14', 'Momentum', false,
    'r = ta.rsi(close, 14)\nplot(r, "RSI", color.new(#3b82f6, 0), 2)\nhline(70, "Overbought", color.new(#ef4444, 40))\nhline(50, "Mid", color.new(#8b949e, 60))\nhline(30, "Oversold", color.new(#22c55e, 40))'),
  ind('macd', 'MACD (12, 26, 9)', 'Momentum', false,
    '[m, s, h] = ta.macd(close, 12, 26, 9)\nplot(h, "Hist", h >= 0 ? color.new(#22c55e, 40) : color.new(#ef4444, 40), 1, plot.style_columns)\nplot(m, "MACD", color.new(#3b82f6, 0), 2)\nplot(s, "Signal", color.new(#f59e0b, 0), 1)'),
  ind('stoch', 'Stochastic (14, 3, 3)', 'Momentum', false,
    'k = ta.sma(ta.stoch(close, high, low, 14), 3)\nd = ta.sma(k, 3)\nplot(k, "%K", color.new(#3b82f6, 0), 2)\nplot(d, "%D", color.new(#f59e0b, 0), 1)\nhline(80, "Overbought", color.new(#ef4444, 40))\nhline(20, "Oversold", color.new(#22c55e, 40))'),
  ind('cci20', 'CCI 20', 'Momentum', false,
    'plot(ta.cci(hlc3, 20), "CCI", color.new(#3b82f6, 0), 2)\nhline(100, "Upper", color.new(#ef4444, 40))\nhline(-100, "Lower", color.new(#22c55e, 40))'),
  ind('willr14', 'Williams %R 14', 'Momentum', false,
    'plot(ta.wpr(14), "W%R", color.new(#a78bfa, 0), 2)\nhline(-20, "Overbought", color.new(#ef4444, 40))\nhline(-80, "Oversold", color.new(#22c55e, 40))'),
  ind('roc12', 'ROC 12', 'Momentum', false,
    'plot(ta.roc(close, 12), "ROC", color.new(#38bdf8, 0), 2)\nhline(0, "Zero", color.new(#8b949e, 40))'),
  ind('mom10', 'Momentum 10', 'Momentum', false,
    'plot(ta.mom(close, 10), "Mom", color.new(#38bdf8, 0), 2)\nhline(0, "Zero", color.new(#8b949e, 40))'),
  ind('mfi14', 'MFI 14', 'Momentum', false,
    'plot(ta.mfi(hlc3, 14), "MFI", color.new(#22c55e, 0), 2)\nhline(80, "Overbought", color.new(#ef4444, 40))\nhline(20, "Oversold", color.new(#22c55e, 40))'),
  // ── Volatility ──
  ind('bbands', 'Bollinger Bands (20, 2)', 'Volatility', true,
    'basis = ta.sma(close, 20)\ndev = 2.0 * ta.stdev(close, 20)\nplot(basis + dev, "Upper", color.new(#3b82f6, 20), 1)\nplot(basis, "Basis", color.new(#8b949e, 0), 1)\nplot(basis - dev, "Lower", color.new(#3b82f6, 20), 1)'),
  ind('keltner', 'Keltner Channels (20, 2)', 'Volatility', true,
    'basis = ta.ema(close, 20)\nr = ta.atr(10)\nplot(basis + 2 * r, "Upper", color.new(#a78bfa, 20), 1)\nplot(basis, "Basis", color.new(#8b949e, 0), 1)\nplot(basis - 2 * r, "Lower", color.new(#a78bfa, 20), 1)'),
  ind('atr14', 'ATR 14', 'Volatility', false, 'plot(ta.atr(14), "ATR", color.new(#f59e0b, 0), 2)'),
  // ── Volume ──
  ind('volume', 'Volume + SMA 50', 'Volume', false,
    'plot(volume, "Volume", close >= open ? color.new(#22c55e, 25) : color.new(#ef4444, 25), 1, plot.style_columns)\nplot(ta.sma(volume, 50), "Vol SMA50", color.new(#3b82f6, 0), 1)'),
  ind('obv', 'OBV', 'Volume', false, 'plot(ta.obv, "OBV", color.new(#38bdf8, 0), 2)'),
]);

export const INDICATOR_BY_ID = Object.freeze(
  Object.fromEntries(INDICATOR_CATALOG.map((i) => [i.id, i])),
);

export function searchIndicators(query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return [...INDICATOR_CATALOG];
  return INDICATOR_CATALOG.filter((i) =>
    i.name.toLowerCase().includes(q) || i.id.includes(q) || i.category.toLowerCase().includes(q));
}

// Normalize pasted Pine so it can be imported directly: add the version
// pragma and an indicator() declaration when the paste lacks them (common
// when copying a snippet). Throws on empty / non-Pine input.
export function normalizePineImport(raw, name) {
  let code = String(raw ?? '').trim();
  if (!code) throw new Error('Paste Pine code first.');
  if (!/\b(plot|hline|plotshape|plotchar|bgcolor|barcolor|fill)\s*\(/.test(code)) {
    throw new Error('No plot/hline found — this does not look like a Pine indicator.');
  }
  const title = String(name || 'My Indicator').trim().slice(0, 48) || 'My Indicator';
  if (!/^\s*\/\/@version=/.test(code)) code = `//@version=6\n${code}`;
  if (!/\b(indicator|strategy)\s*\(/.test(code)) {
    code = code.replace(/^(\/\/@version=\d+\s*\n)/, `$1indicator("${title.replace(/"/g, '')}", overlay=true)\n`);
  }
  return code;
}

// Name for a pasted script: explicit name wins, else indicator("…") title.
export function pineImportName(raw, name) {
  const explicit = String(name || '').trim().slice(0, 48);
  if (explicit) return explicit;
  const m = String(raw ?? '').match(/\b(?:indicator|strategy)\s*\(\s*["']([^"']+)["']/);
  return (m ? m[1].trim().slice(0, 48) : '') || 'My Indicator';
}
