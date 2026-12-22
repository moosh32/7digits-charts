// a11y-guard.js — Zero-dependency runtime accessibility normalizer.
// Ensures app + third-party (Vela) dynamic DOM never leaves:
//   - <button> without explicit type="button"
//   - decorative <svg> without aria-hidden="true"
//   - [role="dialog"] without aria-label or aria-labelledby

export function normalizeDomA11y(root = typeof document !== 'undefined' ? document : null) {
  if (!root || typeof root.querySelectorAll !== 'function') return { buttons: 0, svgs: 0, dialogs: 0 };
  let buttons = 0;
  let svgs = 0;
  let dialogs = 0;

  root.querySelectorAll('button:not([type])').forEach((btn) => {
    btn.setAttribute('type', 'button');
    buttons++;
  });

  root.querySelectorAll('svg:not([aria-hidden]):not([role="img"]):not([aria-label]):not([aria-labelledby])').forEach((svg) => {
    svg.setAttribute('aria-hidden', 'true');
    svgs++;
  });

  root.querySelectorAll('[role="dialog"]').forEach((dlg) => {
    const lbl = (dlg.getAttribute('aria-label') || '').trim();
    const byId = (dlg.getAttribute('aria-labelledby') || '').trim();
    if (lbl) return;
    if (byId && typeof document !== 'undefined' && document.getElementById(byId)?.textContent?.trim()) return;
    const h = dlg.querySelector('h1, h2, h3, h4, .modal-title, .cotd-title');
    if (h && h.textContent?.trim()) {
      if (!h.id) h.id = `dlg-lbl-${Math.random().toString(36).slice(2, 8)}`;
      dlg.setAttribute('aria-labelledby', h.id);
    } else {
      dlg.setAttribute('aria-label', 'Dialog');
    }
    dialogs++;
  });

  return { buttons, svgs, dialogs };
}

export function installA11yGuard() {
  if (typeof document === 'undefined' || !document.body) return () => {};
  normalizeDomA11y(document);
  let raf = 0;
  const obs = new MutationObserver(() => {
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      normalizeDomA11y(document);
    });
  });
  obs.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['role'] });
  const t1 = setTimeout(() => normalizeDomA11y(document), 500);
  const t2 = setTimeout(() => normalizeDomA11y(document), 1500);
  return () => {
    clearTimeout(t1);
    clearTimeout(t2);
    if (raf) cancelAnimationFrame(raf);
    obs.disconnect();
  };
}
