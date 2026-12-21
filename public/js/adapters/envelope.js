// adapters/envelope.js — Standardized data-adapter response envelopes.
// Every market/breadth/alert/calendar payload carries explicit provenance:
// { ok, status, data, asOf, source, delayed, delayMinutes, missingSource, reason }.
// Never fabricate values; panels without a real source return status: 'pending'.

export function makeEnvelope({
  data,
  asOf = null,
  source = 'Unknown',
  delayed = true,
  delayMinutes = null,
  status = 'live',
  reason = null,
}) {
  return {
    ok: true,
    status,
    data,
    asOf: asOf || null,
    source,
    delayed: Boolean(delayed),
    delayMinutes: typeof delayMinutes === 'number' && Number.isFinite(delayMinutes) ? delayMinutes : null,
    missingSource: null,
    reason,
  };
}

export function pendingEnvelope(missingSource, reason = 'Data provider not yet connected.') {
  return {
    ok: false,
    status: 'pending',
    data: null,
    asOf: null,
    source: 'Source pending',
    delayed: true,
    delayMinutes: null,
    missingSource,
    reason,
  };
}

export function errorEnvelope(source, reason = 'Upstream request failed.') {
  return {
    ok: false,
    status: 'error',
    data: null,
    asOf: null,
    source,
    delayed: true,
    delayMinutes: null,
    missingSource: null,
    reason,
  };
}
