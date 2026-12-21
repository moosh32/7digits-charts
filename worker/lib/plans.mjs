// plans.mjs — Manual trade plans CRUD handlers + validation (NO broker connection).
// Persisted in Store (Cloudflare KV or FileStore) under key `plans:v1`.
// Risk doctrine: riskPct (% of account equity) is primary; position size is derived
// client-side and in tests via `(accountEquity * riskPct/100) / stopDistance`.
import { sanitizeSymbol } from './market.mjs';

const PLANS_KEY = 'plans:v1';
const MAX_PLANS = 200;
const DIRECTIONS = new Set(['long', 'short']);
const STATUSES = new Set(['watching', 'triggered', 'invalidated', 'closed']);

function defaultDoc() {
  return { accountEquity: 100_000, plans: [] };
}

async function readDoc(store) {
  const d = await store.get(PLANS_KEY);
  if (!d || typeof d !== 'object') return defaultDoc();
  const equity = Number(d.accountEquity);
  return {
    accountEquity: Number.isFinite(equity) && equity > 0 ? equity : 100_000,
    plans: Array.isArray(d.plans) ? d.plans : [],
  };
}

function posNum(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function validatePlanInput(body, { partial = false, existing = null } = {}) {
  const b = body && typeof body === 'object' ? body : {};
  const symbol = b.symbol !== undefined ? sanitizeSymbol(b.symbol) : existing?.symbol;
  if (!symbol) return { error: 'Valid symbol is required' };

  const direction = b.direction !== undefined ? String(b.direction).toLowerCase() : (existing?.direction || 'long');
  if (!DIRECTIONS.has(direction)) return { error: 'direction must be long or short' };

  const entry = b.entry !== undefined ? posNum(b.entry) : existing?.entry;
  const stop = b.stop !== undefined ? posNum(b.stop) : existing?.stop;
  const riskPct = b.riskPct !== undefined ? posNum(b.riskPct) : existing?.riskPct;

  if (!partial || b.entry !== undefined) {
    if (entry == null) return { error: 'entry must be a positive number' };
  }
  if (!partial || b.stop !== undefined) {
    if (stop == null) return { error: 'stop must be a positive number' };
  }
  if (!partial || b.riskPct !== undefined) {
    if (riskPct == null || riskPct > 100) return { error: 'riskPct must be between 0 and 100' };
  }

  if (entry != null && stop != null) {
    if (direction === 'long' && stop >= entry) {
      return { error: 'For a long plan, stop must be strictly below entry trigger' };
    }
    if (direction === 'short' && stop <= entry) {
      return { error: 'For a short plan, stop must be strictly above entry trigger' };
    }
  }

  const status = b.status !== undefined ? String(b.status).toLowerCase() : (existing?.status || 'watching');
  if (!STATUSES.has(status)) return { error: 'status must be watching, triggered, invalidated, or closed' };

  let targets = existing?.targets || [];
  if (b.targets !== undefined) {
    const raw = Array.isArray(b.targets)
      ? b.targets
      : String(b.targets).split(/[\s,;]+/).filter(Boolean);
    targets = [];
    for (const t of raw.slice(0, 5)) {
      const n = posNum(t);
      if (n == null) return { error: 'targets must be positive numbers' };
      if (direction === 'long' && entry != null && n <= entry) {
        return { error: 'For a long plan, targets must be above entry trigger' };
      }
      if (direction === 'short' && entry != null && n >= entry) {
        return { error: 'For a short plan, targets must be below entry trigger' };
      }
      targets.push(+n.toFixed(4));
    }
  }

  let checklist = existing?.checklist || [];
  if (b.checklist !== undefined) {
    if (!Array.isArray(b.checklist)) return { error: 'checklist must be an array' };
    checklist = b.checklist
      .slice(0, 20)
      .map((item) => ({
        text: String(item?.text ?? item ?? '').trim().slice(0, 140),
        done: Boolean(item?.done),
      }))
      .filter((item) => item.text.length > 0);
  }

  const notes = b.notes !== undefined
    ? String(b.notes || '').trim().slice(0, 500)
    : (existing?.notes || '');

  return {
    plan: {
      symbol,
      direction,
      entry: +entry.toFixed(4),
      stop: +stop.toFixed(4),
      targets,
      riskPct: +riskPct.toFixed(4),
      notes,
      status,
      checklist,
    },
  };
}

export async function hPlansGet(deps) {
  return { status: 200, body: await readDoc(deps.store) };
}

export async function hPlansSettingsPut(body, deps) {
  const eq = posNum(body?.accountEquity);
  if (eq == null || eq > 1e11) return { status: 400, body: { error: 'accountEquity must be a positive number' } };
  const doc = await readDoc(deps.store);
  doc.accountEquity = +eq.toFixed(2);
  await deps.store.set(PLANS_KEY, doc);
  return { status: 200, body: { accountEquity: doc.accountEquity } };
}

export async function hPlansCreate(body, deps) {
  const doc = await readDoc(deps.store);
  if (doc.plans.length >= MAX_PLANS) return { status: 400, body: { error: `max ${MAX_PLANS} plans` } };
  const res = validatePlanInput(body);
  if (res.error) return { status: 400, body: { error: res.error } };
  const now = new Date().toISOString();
  const plan = { id: crypto.randomUUID(), ...res.plan, createdAt: now, updatedAt: now };
  doc.plans.push(plan);
  await deps.store.set(PLANS_KEY, doc);
  return { status: 200, body: plan };
}

export async function hPlansUpdate(id, body, deps) {
  const doc = await readDoc(deps.store);
  const idx = doc.plans.findIndex((p) => p.id === id);
  if (idx < 0) return { status: 404, body: { error: 'unknown plan' } };
  const existing = doc.plans[idx];
  const res = validatePlanInput(body, { partial: true, existing });
  if (res.error) return { status: 400, body: { error: res.error } };
  const updated = {
    ...existing,
    ...res.plan,
    id: existing.id,
    createdAt: existing.createdAt,
    updatedAt: new Date().toISOString(),
  };
  doc.plans[idx] = updated;
  await deps.store.set(PLANS_KEY, doc);
  return { status: 200, body: updated };
}

export async function hPlansDelete(id, deps) {
  const doc = await readDoc(deps.store);
  const before = doc.plans.length;
  doc.plans = doc.plans.filter((p) => p.id !== id);
  if (doc.plans.length === before) return { status: 404, body: { error: 'unknown plan' } };
  await deps.store.set(PLANS_KEY, doc);
  return { status: 200, body: { ok: true } };
}
