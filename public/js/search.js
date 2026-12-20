// search.js — global symbol search modal (Ctrl+K), keyboard navigation.
import { api } from './api.js';

export class SearchUI {
  constructor(onPick) {
    this.onPick = onPick;
    this.modal = document.getElementById('search-modal');
    this.input = document.getElementById('search-input');
    this.list = document.getElementById('search-results');
    this.items = [];
    this.sel = 0;
    this._t = null;
    this.recent = JSON.parse(localStorage.getItem('7d.recent') || '[]');
  }

  open() {
    this.modal.hidden = false;
    this.input.value = '';
    this.renderRecent();
    setTimeout(() => this.input.focus(), 30);
  }
  close() { this.modal.hidden = true; }
  get isOpen() { return !this.modal.hidden; }

  renderRecent() {
    this.items = this.recent.map((s) => ({ symbol: s, name: 'Recent', exchange: '' }));
    this.draw();
  }

  draw() {
    this.list.innerHTML = '';
    const q = this.input.value.trim().toUpperCase();
    if (!this.items.length) {
      if (/^[A-Z0-9.\-^=]{1,12}$/.test(q)) {
        const li = document.createElement('li');
        li.className = 'sel';
        li.innerHTML = `<span class="s">${q}</span><span class="n">Open symbol on demand</span><span class="e">DIRECT</span>`;
        li.onclick = () => { this.items = [{ symbol: q }]; this.pick(0); };
        this.list.appendChild(li);
      } else {
        this.list.innerHTML = '<li class="skel">No matches — type any US ticker or company name (13,274 listed symbols).</li>';
      }
      return;
    }
    this.items.forEach((r, i) => {
      const li = document.createElement('li');
      if (i === this.sel) li.classList.add('sel');
      const typeTag = r.type && r.type !== 'stock' ? `<span class="sr-type">${r.type.toUpperCase()}</span>` : '';
      li.innerHTML = `<span class="s">${r.symbol}</span><span class="n">${r.name || ''}</span>${typeTag}<span class="e">${r.exchange || ''}</span>`;
      li.onclick = () => this.pick(i);
      li.onmousemove = () => { this.sel = i; this.draw(); };
      this.list.appendChild(li);
    });
  }

  pick(i) {
    const r = this.items[i ?? this.sel];
    const q = this.input.value.trim().toUpperCase();
    const sym = r?.symbol || (/^[A-Z0-9.\-^=]{1,12}$/.test(q) ? q : null);
    if (!sym) return;
    this.recent = [sym, ...this.recent.filter((s) => s !== sym)].slice(0, 8);
    localStorage.setItem('7d.recent', JSON.stringify(this.recent));
    this.close();
    this.onPick && this.onPick(sym);
  }

  wire() {
    this.input.addEventListener('input', () => {
      clearTimeout(this._t);
      const q = this.input.value.trim();
      if (!q) { this.renderRecent(); return; }
      this._t = setTimeout(async () => {
        try {
          this.items = await api.search(q, 12);
          this.sel = 0; this.draw();
        } catch { this.items = []; this.draw(); }
      }, 180);
    });
    this.input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); this.sel = Math.min(this.sel + 1, this.items.length - 1); this.draw(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); this.sel = Math.max(this.sel - 1, 0); this.draw(); }
      else if (e.key === 'Enter') { e.preventDefault(); this.pick(); }
      else if (e.key === 'Escape') this.close();
    });
    this.modal.addEventListener('click', (e) => { if (e.target === this.modal) this.close(); });
    document.getElementById('btn-search').onclick = () => this.open();
  }
}
