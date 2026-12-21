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

export function wireShortcuts(ctx) {
  const help = document.getElementById('help-modal');
  document.addEventListener('keydown', (e) => {
    const inInput = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '');
    const modK = (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k';
    if (modK) { e.preventDefault(); ctx.search.open(); return; }
    if (e.key === 'Escape') {
      if (ctx.search.isOpen) { ctx.search.close(); return; }
      const wlMenu = document.getElementById('wl-menu-popover');
      if (wlMenu && !wlMenu.hidden) {
        wlMenu.hidden = true;
        const mb = document.getElementById('wl-menu-btn');
        if (mb) { mb.classList.remove('active'); mb.setAttribute('aria-expanded', 'false'); }
        return;
      }
      if (!document.getElementById('pine-modal').hidden) { ctx.pine.close(); return; }
      if (ctx.alerts.isOpen) { ctx.alerts.close(); return; }
      if (!help.hidden) { help.hidden = true; return; }
      if (ctx.shell?.activeView === 'workspace') {
        ctx.chart.deselect();
        ctx.chart.armTool('select');
      }
      return;
    }
    if (inInput || document.activeElement?.isContentEditable) return;
    if (document.querySelector('.modal:not([hidden])')) return;

    // Platform navigation shortcuts (Alt+1..7) work from any view
    if (e.altKey && VIEW_KEYS[e.key] && ctx.shell) {
      e.preventDefault();
      ctx.shell.setView(VIEW_KEYS[e.key]);
      return;
    }
    if (e.key === '?') { help.hidden = !help.hidden; return; }

    // Chart/tab/watchlist shortcuts apply only while Workspace is active
    const inWorkspace = ctx.shell ? ctx.shell.activeView === 'workspace' : document.getElementById('scan-view').hidden;
    if (!inWorkspace) return;

    if (!e.altKey && !e.ctrlKey && !e.metaKey) {
      if (e.key === 'ArrowDown' && ctx.wl) { e.preventDefault(); ctx.wl.stepSymbol(1); return; }
      if (e.key === 'ArrowUp' && ctx.wl) { e.preventDefault(); ctx.wl.stepSymbol(-1); return; }
      const key = e.key.toLowerCase();
      const tf = { d: 'D', w: 'W', m: 'M' }[key];
      if (tf) { e.preventDefault(); ctx.tabs.setTimeframe(tf); return; }
      const tool = { t: 'trendline', h: 'hline', f: 'fibretracement' }[key];
      if (tool) { e.preventDefault(); ctx.chart.armTool(tool); return; }
    }
    if (e.altKey && (e.code === 'KeyA' || e.key.toLowerCase() === 'a')) { e.preventDefault(); ctx.alerts.openAtCursor(); }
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
  document.getElementById('btn-help').onclick = () => { help.hidden = !help.hidden; };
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
