// shortcuts.js — global keyboard: type-anywhere symbol search, Ctrl+K, Alt+1..7, Esc, Delete, ?.
import { isTypeAnywhereKey } from './owner-ui.js';
const VIEW_KEYS = {
  '1': 'game-plan',
  '2': 'workspace',
  '3': 'screener',
  '4': 'themes',
  '5': 'calendar',
  '6': 'market-env',
  '7': 'settings',
};

export function wireShortcuts(ctx) {
  const help = document.getElementById('help-modal');
  const closeHelp = () => {
    if (!help || help.hidden) return;
    help.hidden = true;
    if (help._prevFocus && typeof help._prevFocus.focus === 'function') {
      try { help._prevFocus.focus(); } catch { /* ignore */ }
    }
    help._prevFocus = null;
  };
  const openHelp = () => {
    if (!help) return;
    if (!help.hidden) { closeHelp(); return; }
    help._prevFocus = document.activeElement;
    help.hidden = false;
    help.querySelector('.modal-close')?.focus();
  };
  if (help) {
    help._closeModal = closeHelp;
    help.addEventListener('click', (e) => { if (e.target === help) closeHelp(); });
  }
  document.addEventListener('keydown', (e) => {
    const inInput = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '');
    const modK = (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k';
    if (modK) { e.preventDefault(); ctx.search.open(); return; }
    if (e.key === 'Escape') {
      if (ctx.themeSwitcher?.isOpen) { ctx.themeSwitcher.close(); return; }
      if (ctx.search.isOpen) { ctx.search.close(); return; }
      const wlMenu = document.getElementById('wl-menu-popover');
      if (wlMenu && !wlMenu.hidden) {
        wlMenu.hidden = true;
        const mb = document.getElementById('wl-menu-btn');
        if (mb) { mb.classList.remove('active'); mb.setAttribute('aria-expanded', 'false'); mb.focus(); }
        return;
      }
      const tokenModal = document.getElementById('token-modal');
      if (tokenModal && !tokenModal.hidden) {
        if (typeof tokenModal._closeModal === 'function') tokenModal._closeModal();
        else tokenModal.hidden = true;
        return;
      }
      if (!document.getElementById('pine-modal').hidden) { ctx.pine.close(); return; }
      if (ctx.alerts.isOpen) { ctx.alerts.close(); return; }
      if (help && !help.hidden) { closeHelp(); return; }
      if (document.body.classList.contains('clean-chart')) {
        ctx.toggleCleanChart?.(false);
        return;
      }
      if (ctx.shell?.activeView === 'workspace') {
        ctx.chart.deselect();
        ctx.chart.armTool('select');
      }
      return;
    }
    if (inInput || document.activeElement?.isContentEditable) return;
    if (document.querySelector('.modal:not([hidden])')) return;

    // Type-ahead search anywhere with `/`
    if (!e.altKey && !e.ctrlKey && !e.metaKey && e.key === '/') {
      e.preventDefault();
      ctx.search.open();
      return;
    }

    // Platform navigation shortcuts (Alt+1..7) work from any view
    if (e.altKey && VIEW_KEYS[e.key] && ctx.shell) {
      e.preventDefault();
      ctx.shell.setView(VIEW_KEYS[e.key]);
      return;
    }
    if (e.key === '?') { openHelp(); return; }

    // Ticket 20: type anywhere -> symbol search opens prefilled (zero clicks).
    // Plain letters/digits only; never in inputs/textareas/Pine/modal (checked above).
    if (isTypeAnywhereKey(e, { inInput, isContentEditable: document.activeElement?.isContentEditable, searchOpen: ctx.search.isOpen })) {
      e.preventDefault();
      ctx.search.open(e.key.toUpperCase());
      return;
    }

    // Screener keyboard navigation (Arrows + Enter open chart)
    const activeView = ctx.shell ? ctx.shell.activeView : (document.getElementById('scan-view').hidden ? 'workspace' : 'screener');
    if (activeView === 'screener' && ctx.scanNav) {
      if (!e.altKey && !e.ctrlKey && !e.metaKey && e.key === 'ArrowDown') { e.preventDefault(); ctx.scanNav.step(1); return; }
      if (!e.altKey && !e.ctrlKey && !e.metaKey && e.key === 'ArrowUp') { e.preventDefault(); ctx.scanNav.step(-1); return; }
      if (!e.altKey && !e.ctrlKey && !e.metaKey && e.key === 'Enter') { e.preventDefault(); ctx.scanNav.openActive(); return; }
      return;
    }

    // Chart/tab/watchlist shortcuts apply only while Workspace is active
    const inWorkspace = activeView === 'workspace';
    if (!inWorkspace) return;

    if (!e.altKey && !e.ctrlKey && !e.metaKey) {
      if (e.key === 'ArrowDown' && ctx.wl) { e.preventDefault(); ctx.wl.stepSymbol(1); return; }
      if (e.key === 'ArrowUp' && ctx.wl) { e.preventDefault(); ctx.wl.stepSymbol(-1); return; }
      const key = e.key.toLowerCase();
      if (key === 'f' && ctx.toggleCleanChart) { e.preventDefault(); ctx.toggleCleanChart(); return; }
      const tf = { d: 'D', w: 'W', m: 'M' }[key];
      if (tf) { e.preventDefault(); ctx.tabs.setTimeframe(tf); return; }
      const tool = { t: 'trendline', h: 'hline' }[key];
      if (tool) { e.preventDefault(); ctx.chart.armTool(tool); return; }
    }
    if (e.altKey && e.key.toLowerCase() === 'f') { e.preventDefault(); ctx.chart.armTool('fibretracement'); }
    else if (e.altKey && (e.code === 'KeyA' || e.key.toLowerCase() === 'a')) { e.preventDefault(); ctx.alerts.openAtCursor(); }
    else if (e.altKey && e.key.toLowerCase() === 't') { e.preventDefault(); ctx.tabs.add(); }
    else if (e.altKey && e.key.toLowerCase() === 'w') { e.preventDefault(); ctx.tabs.close(ctx.activeTabId()); }
    else if (e.altKey && e.key === '[') { e.preventDefault(); ctx.tabs.step(-1); }
    else if (e.altKey && e.key === ']') { e.preventDefault(); ctx.tabs.step(1); }
    else if (e.key === 'Delete' || e.key === 'Backspace') {
      // delete the selected drawing, if any
      try {
        const id = selectedId(ctx);
        if (id) ctx.chart.chart.drawings.remove(id);
      } catch { /* */ }
    }
  });
  document.getElementById('btn-help').onclick = () => openHelp();
}

// best-effort: find the currently selected drawing id via the drawings store
function selectedId(ctx) {
  try {
    const d = ctx.chart.chart.drawings;
    if (typeof d.all === 'function') {
      const all = d.all();
      const sel = all.find((x) => x.selected);
      return sel ? sel.id : null;
    }
  } catch { /* */ }
  return null;
}
