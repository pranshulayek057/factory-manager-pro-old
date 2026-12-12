// Chart.js wrapper: loads the self-hosted library on first use and replaces old charts on re-render.
import { loadScript } from './components.js';

const charts = new Map();
const PALETTE = ['#2563eb', '#16a34a', '#f59e0b', '#dc2626', '#7c3aed', '#0891b2', '#db2777', '#65a30d', '#ea580c', '#475569'];

export async function chart(canvasId, type, labels, datasets, opts = {}) {
  const canvas = document.getElementById(canvasId);
  if (!canvas) return;
  try {
    await loadScript('./chart.umd.min.js');
  } catch {
    canvas.replaceWith(Object.assign(document.createElement('p'), { className: 'muted', textContent: 'Chart library could not load.' }));
    return;
  }
  if (charts.has(canvasId)) charts.get(canvasId).destroy();
  const dark = document.documentElement.dataset.theme === 'dark';
  const grid = dark ? 'rgba(255,255,255,.08)' : 'rgba(0,0,0,.06)';
  const text = dark ? '#cbd5e1' : '#334155';
  const pie = type === 'doughnut' || type === 'pie';
  const ds = datasets.map((d, i) => ({
    borderWidth: pie ? 0 : 2,
    tension: 0.25,
    ...d,
    backgroundColor: d.backgroundColor || (pie ? labels.map((_, j) => PALETTE[j % PALETTE.length]) : PALETTE[i % PALETTE.length] + (type === 'line' ? '33' : 'cc')),
    borderColor: d.borderColor || (pie ? undefined : PALETTE[i % PALETTE.length]),
    fill: type === 'line' ? !!d.fill : undefined,
  }));
  const c = new window.Chart(canvas, {
    type,
    data: { labels, datasets: ds },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      plugins: { legend: { display: pie || datasets.length > 1, labels: { color: text } }, tooltip: { callbacks: opts.tooltip ? { label: opts.tooltip } : {} } },
      scales: pie ? {} : {
        x: { ticks: { color: text, maxRotation: 45 }, grid: { color: grid }, stacked: !!opts.stacked },
        y: { ticks: { color: text, callback: opts.yFormat }, grid: { color: grid }, beginAtZero: true, stacked: !!opts.stacked },
      },
      indexAxis: opts.horizontal ? 'y' : 'x',
    },
  });
  charts.set(canvasId, c);
}

export function destroyAll() {
  for (const c of charts.values()) c.destroy();
  charts.clear();
}
