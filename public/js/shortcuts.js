// shortcuts.js — global keyboard: Ctrl+K, Alt+1..7, Alt+T/W/[/]/A, D/W/M, T/H/F, Esc, Delete, ?.
const VIEW_KEYS = {
  '1': 'game-plan',
  '2': 'workspace',
  '3': 'screener',
  '4': 'themes',
  '5': 'calendar',
  '6': 'market-env',
  '7': 'settings',
};

export function isEditableTarget(el) {
  if (!el) return false;
  const tag = String(el.tagName || '').toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (el.isContentEditable) return true;
  if (typeof el.closest === 'function' && el.closest('[contenteditable="true"], [contenteditable=""]')) return true;
  return false;
}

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
    const inInput = isEditableTarget(document.activeElement) || isEditableTarget(e.target);
    const modK = (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k';
    if (modK) { e.preventDefault(); ctx.search.open(); return; }
    if (e.key === 'Escape') {
      // Strict top-to-bottom single-layer Escape stack (restores focus on every layer).
      if (ctx.search.isOpen) { e.preventDefault(); ctx.search.close(); return; }
      if (ctx.themeSwitcher?.isOpen) { e.preventDefault(); ctx.themeSwitcher.close(); return; }
      if (ctx.closeOverflowMenu?.()) { e.preventDefault(); return; }
      if (ctx.rightPanel?.closeMenu?.(true)) { e.preventDefault(); return; }
      const wlMenu = document.getElementById('wl-menu-popover');
      if (wlMenu && !wlMenu.hidden) {
        e.preventDefault();
        wlMenu.hidden = true;
        const mb = document.getElementById('wl-menu-btn');
        if (mb) { mb.classList.remove('active'); mb.setAttribute('aria-expanded', 'false'); mb.focus(); }
        return;
      }
      const tokenModal = document.getElementById('token-modal');
      if (tokenModal && !tokenModal.hidden) {
        e.preventDefault();
        if (typeof tokenModal._closeModal === 'function') tokenModal._closeModal();
        else tokenModal.hidden = true;
        return;
      }
      const pineModal = document.getElementById('pine-modal');
      if (pineModal && !pineModal.hidden) { e.preventDefault(); ctx.pine.close(); return; }
      if (ctx.alerts.isOpen) { e.preventDefault(); ctx.alerts.close(); return; }
      if (help && !help.hidden) { e.preventDefault(); closeHelp(); return; }
      if (ctx.cotDrawer?.isOpen) { e.preventDefault(); ctx.cotDrawer.close(); return; }
      if (ctx.rotationDrawer?.isOpen) { e.preventDefault(); ctx.rotationDrawer.close(); return; }
      if (ctx.closeRail?.()) { e.preventDefault(); return; }
      const wlPanel = document.getElementById('watchlist-panel');
      if (wlPanel && wlPanel.classList.contains('open') && window.matchMedia?.('(max-width: 1279px)')?.matches) {
        e.preventDefault();
        ctx.rightPanel?.toggleCollapse?.();
        document.getElementById('btn-wl')?.focus?.();
        return;
      }
      if (document.body.classList.contains('clean-chart')) {
        e.preventDefault();
        ctx.toggleCleanChart?.(false);
        return;
      }
      if (inInput && typeof document.activeElement?.blur === 'function') {
        e.preventDefault();
        document.activeElement.blur();
        return;
      }
      if (ctx.shell?.activeView === 'workspace') {
        ctx.chart.deselect();
        ctx.chart.armTool('select');
      }
      return;
    }
    if (inInput) return;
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

    // Screener keyboard navigation (Arrows + Enter open chart)
    const activeView = ctx.shell ? ctx.shell.activeView : (document.getElementById('scan-view').hidden ? 'workspace' : 'screener');
    if (activeView === 'screener' && ctx.scanNav) {
      if (!e.altKey && !e.ctrlKey && !e.metaKey && e.key === 'ArrowDown') { e.preventDefault(); ctx.scanNav.step(1); return; }
      if (!e.altKey && !e.ctrlKey && !e.metaKey && e.key === 'ArrowUp') { e.preventDefault(); ctx.scanNav.step(-1); return; }
      if (!e.altKey && !e.ctrlKey && !e.metaKey && e.key === 'Enter') {
        const tag = String(document.activeElement?.tagName || '').toUpperCase();
        if (tag === 'BUTTON' || tag === 'A' || tag === 'SUMMARY') return;
        e.preventDefault();
        ctx.scanNav.openActive();
        return;
      }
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
