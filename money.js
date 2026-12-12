// All money is stored as integer paise. Rupee values only exist at the UI edge.

/** Parse a rupee amount typed by a user ("1,250.50") into integer paise. Returns NaN if invalid. */
export function toPaise(input) {
  if (typeof input === 'number') return Number.isFinite(input) ? Math.round(input * 100) : NaN;
  const s = String(input ?? '').replace(/[,\s₹]/g, '');
  if (!/^-?\d*(\.\d{0,2})?$/.test(s) || s === '' || s === '-' || s === '.') return NaN;
  return Math.round(Number(s) * 100);
}

export function fromPaise(p) {
  return Math.round(p) / 100;
}

/**
 * Line total for a production entry.
 * Equivalent to Math.round(qty * rate * 100) / 100 in rupees, done in integer paise:
 * total paise = Math.round(qty * ratePaise).
 */
export function lineTotalPaise(qty, ratePaise) {
  const q = Number(qty);
  const r = Number(ratePaise);
  if (!Number.isFinite(q) || !Number.isFinite(r)) return NaN;
  // Add a tiny epsilon scaled to magnitude so 1.005-style binary artefacts round half up.
  const raw = q * r;
  return Math.round(raw + Math.sign(raw) * 1e-9);
}

export function sumPaise(list, fn = (x) => x) {
  let s = 0;
  for (const x of list) s += Math.round(fn(x) || 0);
  return s;
}

const fmtCache = new Map();
/** Format paise as ₹ with Indian digit grouping. */
export function formatINR(paise, { symbol = true, decimals = 2 } = {}) {
  const key = `${decimals}`;
  if (!fmtCache.has(key)) {
    fmtCache.set(key, new Intl.NumberFormat('en-IN', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }));
  }
  const n = fromPaise(paise || 0);
  const s = fmtCache.get(key).format(Math.abs(n));
  return `${n < 0 ? '-' : ''}${symbol ? '₹' : ''}${s}`;
}

export function formatQty(q) {
  const n = Number(q) || 0;
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
}
