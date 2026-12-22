// indicators-ui.js — Indicators picker: search + categories (built-in
// catalog), My Indicators (saved Pine scripts), and paste-code import.
// Owner flow: describe indicator -> get Pine code -> paste here -> it is
// saved to My Indicators and added to the chart in one click.
import { INDICATOR_CATEGORIES, searchIndicators, normalizePineImport, pineImportName } from './indicators.js';
import { loadSavedPineScripts, savePineScript, deletePineScript } from './pine.js';
import { toast } from './tabs.js';

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export class IndicatorsUI {
  // deps: c7 (chart proxy), tabs (TabsUI), getTab, saveTab
  constructor({ c7, tabs, getTab, saveTab }) {
    this.c7 = c7; this.tabs = tabs; this.getTab = getTab; this.saveTab = saveTab;
    this.modal = document.getElementById('indicators-modal');
    this.searchEl = document.getElementById('ind-search');
    this.listEl = document.getElementById('indp-list');
    this.myEl = document.getElementById('ind-my-list');
    this.errEl = document.getElementById('ind-error');
    this.importName = document.getElementById('ind-import-name');
    this.importCode = document.getElementById('ind-import-code');
  }

  wire() {
    document.getElementById('btn-indicators')?.addEventListener('click', () => this.open());
    this.searchEl?.addEventListener('input', () => this.renderCatalog());
    document.getElementById('ind-import-btn')?.addEventListener('click', () => this.importPasted());
    this.modal?.addEventListener('click', (e) => { if (e.target === this.modal) this.close(); });
  }

  open() {
    if (!this.modal) return;
    this._prevFocus = document.activeElement;
    this.modal._closeModal = () => this.close();
    this.modal.hidden = false;
    this.errEl.hidden = true;
    this.renderCatalog();
    this.renderMine();
    setTimeout(() => this.searchEl?.focus(), 30);
  }
  close() {
    if (!this.modal || this.modal.hidden) return;
    this.modal.hidden = true;
    this._prevFocus?.focus?.();
    this._prevFocus = null;
  }
  fail(msg) { this.errEl.textContent = msg; this.errEl.hidden = false; }

  renderCatalog() {
    const t = this.getTab();
    const active = t?.indicators || {};
    const found = searchIndicators(this.searchEl?.value || '');
    if (!found.length) {
      this.listEl.innerHTML = '<div class="indp-empty">No indicators match. Paste Pine code below to import your own.</div>';
      return;
    }
    this.listEl.innerHTML = INDICATOR_CATEGORIES.map((cat) => {
      const rows = found.filter((i) => i.category === cat);
      if (!rows.length) return '';
      return `<div class="indp-cat">${esc(cat)} <span class="num">(${rows.length})</span></div>` + rows.map((i) => `
        <div class="indp-row">
          <span class="indp-name">${esc(i.name)}</span>
          <span class="indp-kind">${i.overlay ? 'Overlay' : 'Pane'}</span>
          <button type="button" class="btn-ghost indp-toggle${active[i.id] ? ' on' : ''}" data-ind-id="${i.id}" aria-pressed="${!!active[i.id]}">${active[i.id] ? 'On chart' : 'Add'}</button>
        </div>`).join('');
    }).join('');
    this.listEl.querySelectorAll('[data-ind-id]').forEach((b) => {
      b.onclick = async () => {
        const id = b.dataset.indId;
        const on = !this.getTab()?.indicators?.[id];
        await this.tabs.setIndicatorToggle(id, on);
        this.renderCatalog();
      };
    });
  }

  renderMine() {
    const t = this.getTab();
    const onChart = new Set(t?.pine || []);
    const mine = loadSavedPineScripts();
    if (!mine.length) {
      this.myEl.innerHTML = '<div class="indp-empty">Nothing saved yet — paste Pine code below and import it.</div>';
      return;
    }
    this.myEl.innerHTML = mine.map((s) => `
      <div class="indp-row">
        <span class="indp-name">${esc(s.name)}</span>
        <span class="indp-kind">Pine</span>
        <button type="button" class="btn-ghost indp-toggle${onChart.has(s.code) ? ' on' : ''}" data-my-add="${esc(s.name)}" aria-pressed="${onChart.has(s.code)}">${onChart.has(s.code) ? 'On chart' : 'Add'}</button>
        <button type="button" class="btn-ghost indp-del" data-my-del="${esc(s.name)}" aria-label="Delete ${esc(s.name)}">Delete</button>
      </div>`).join('');
    this.myEl.querySelectorAll('[data-my-add]').forEach((b) => {
      b.onclick = () => this.toggleCustom(b.dataset.myAdd);
    });
    this.myEl.querySelectorAll('[data-my-del]').forEach((b) => {
      b.onclick = async () => {
        const name = b.dataset.myDel;
        const script = loadSavedPineScripts().find((s) => s.name === name);
        deletePineScript(name);
        const tab = this.getTab();
        if (script && tab?.pine?.includes(script.code)) {
          tab.pine = tab.pine.filter((src) => src !== script.code);
          this.saveTab();
          await this.tabs.loadTab(tab);
        }
        toast(`Deleted indicator: ${name}`);
        this.renderMine();
      };
    });
  }

  async toggleCustom(name) {
    const script = loadSavedPineScripts().find((s) => s.name === name);
    const t = this.getTab();
    if (!script || !t) return;
    this.errEl.hidden = true;
    if ((t.pine || []).includes(script.code)) {
      t.pine = t.pine.filter((src) => src !== script.code);
      this.saveTab();
      await this.tabs.loadTab(t); // rebuild panes without it (exact removal)
    } else {
      try {
        const h = this.c7.runPine(script.code);
        this.c7.trackPine('custom-' + Date.now().toString(36), h);
        t.pine = [...(t.pine || []), script.code];
        this.saveTab();
        toast(`Indicator added: ${name}`);
      } catch (e) {
        this.fail('Pine error: ' + (e?.message || e));
        return;
      }
    }
    this.renderMine();
  }

  importPasted() {
    this.errEl.hidden = true;
    try {
      const name = pineImportName(this.importCode.value, this.importName.value);
      const code = normalizePineImport(this.importCode.value, name);
      savePineScript(name, code);
      this.importName.value = '';
      this.importCode.value = '';
      this.renderMine();
      // Import = save + add to chart immediately (owner flow).
      const t = this.getTab();
      if (t && !(t.pine || []).includes(code)) {
        const h = this.c7.runPine(code);
        this.c7.trackPine('custom-' + Date.now().toString(36), h);
        t.pine = [...(t.pine || []), code];
        this.saveTab();
        this.renderMine();
      }
      toast(`Imported indicator: ${name}`);
    } catch (e) {
      this.fail(e?.message || 'Import failed');
    }
  }
}
