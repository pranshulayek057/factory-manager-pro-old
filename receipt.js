// Receipt rendering: vector PDF (jsPDF), PNG/JPG (Canvas API), print, WhatsApp and Web Share.
// The receipt is a read-only view of one payment; generating it never writes to the ledger.

import { formatINR } from './money.js';
import { getJsPDF, download, toast } from './components.js';
import { t } from './i18n.js';
import { modeLabel } from './common.js';

const rs = (p) => formatINR(p).replace('₹', 'Rs. '); // jsPDF core fonts have no ₹ glyph

function rows(d) {
  return [
    [t('receipt_no'), d.receiptNo],
    [t('worker'), `${d.workerName} (${d.workerCode})`],
    [t('department'), d.department || '-'],
    [t('payment_date'), d.paymentDate],
    [t('type'), d.type === 'advance' ? t('advance') : t('payment')],
    [t('work_period'), `${d.periodFrom} → ${d.periodTo}`],
    [t('total_earnings'), d.totalEarningsPaise],
    [t('previous_payments'), d.previousPaymentsPaise],
    [t('current_payment'), d.currentPaymentPaise],
    [t('remaining_balance'), d.remainingPaise],
    [t('payment_mode'), modeLabel(d.mode)],
    [t('notes'), d.notes || '-'],
  ];
}

/** English-only labels for the PDF: jsPDF's built-in fonts cannot draw Devanagari. */
function pdfRows(d) {
  return [
    ['Receipt No.', d.receiptNo],
    ['Worker', `${d.workerName} (${d.workerCode})`],
    ['Department', d.department || '-'],
    ['Payment Date', d.paymentDate],
    ['Type', d.type === 'advance' ? 'Advance' : 'Payment'],
    ['Work Period', `${d.periodFrom} to ${d.periodTo}`],
    ['Total Earnings', d.totalEarningsPaise],
    ['Previous Payments', d.previousPaymentsPaise],
    ['Current Payment', d.currentPaymentPaise],
    ['Remaining Balance', d.remainingPaise],
    ['Payment Mode', d.mode],
    ['Notes', d.notes || '-'],
  ];
}

export async function receiptPDF(d) {
  const JsPDF = await getJsPDF();
  const doc = new JsPDF({ unit: 'mm', format: 'a5' });
  const W = doc.internal.pageSize.getWidth();
  let y = 14;
  if (d.logo) {
    try { doc.addImage(d.logo, 'JPEG', 10, 8, 18, 18); } catch { /* bad logo: skip */ }
  }
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text(d.factoryName, W / 2, y, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  y += 5;
  if (d.factoryAddress) { doc.text(d.factoryAddress, W / 2, y, { align: 'center', maxWidth: W - 40 }); y += 4.5; }
  if (d.factoryPhone) { doc.text(`Phone: ${d.factoryPhone}`, W / 2, y, { align: 'center' }); y += 4.5; }
  y += 3;
  doc.setFillColor(37, 99, 235);
  doc.rect(10, y, W - 20, 8, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('WORKER PAYMENT RECEIPT', W / 2, y + 5.5, { align: 'center' });
  doc.setTextColor(20, 20, 20);
  y += 14;
  doc.setFontSize(10);
  for (const [label, val] of pdfRows(d)) {
    const isMoney = typeof val === 'number';
    const strong = label === 'Current Payment' || label === 'Remaining Balance';
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(90, 90, 90);
    doc.text(label, 12, y);
    doc.setTextColor(20, 20, 20);
    doc.setFont('helvetica', strong ? 'bold' : 'normal');
    const text = isMoney ? rs(val) : String(val);
    const lines = doc.splitTextToSize(text, W - 70);
    doc.text(lines, W - 12, y, { align: 'right' });
    y += 6.2 * lines.length;
    doc.setDrawColor(230, 230, 230);
    doc.line(12, y - 3.6, W - 12, y - 3.6);
  }
  if (d.status === 'reversed') {
    doc.setTextColor(220, 38, 38);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(28);
    doc.text('REVERSED', W / 2, 105, { align: 'center', angle: 20 });
    doc.setFontSize(9);
    doc.text(`Reason: ${d.reversalReason}`, 12, y + 2, { maxWidth: W - 24 });
    doc.setTextColor(20, 20, 20);
    y += 8;
  }
  y += 14;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.line(12, y, 62, y);
  doc.line(W - 62, y, W - 12, y);
  doc.text('Worker signature', 12, y + 4);
  doc.text('Authorised signatory', W - 12, y + 4, { align: 'right' });
  doc.setFontSize(7);
  doc.setTextColor(120, 120, 120);
  doc.text(`Txn ${d.txnId} · Generated ${new Date().toLocaleString('en-IN')} · Factory Manager Pro`, W / 2, doc.internal.pageSize.getHeight() - 6, { align: 'center' });
  return doc;
}

export function receiptCanvas(d) {
  const W = 760;
  const lineH = 46;
  const list = rows(d);
  const H = 250 + list.length * lineH + (d.status === 'reversed' ? 60 : 0) + 120;
  const c = document.createElement('canvas');
  const scale = 2;
  c.width = W * scale;
  c.height = H * scale;
  const g = c.getContext('2d');
  g.scale(scale, scale);
  const font = (w, s) => `${w} ${s}px "Noto Sans Devanagari", "Segoe UI", Roboto, Arial, sans-serif`;
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, W, H);
  g.strokeStyle = '#e2e8f0';
  g.lineWidth = 2;
  g.strokeRect(10, 10, W - 20, H - 20);
  g.fillStyle = '#0f172a';
  g.textAlign = 'center';
  g.font = font('700', 30);
  g.fillText(d.factoryName, W / 2, 70);
  g.font = font('400', 17);
  g.fillStyle = '#475569';
  let y = 98;
  if (d.factoryAddress) { g.fillText(d.factoryAddress.slice(0, 80), W / 2, y); y += 24; }
  if (d.factoryPhone) { g.fillText(d.factoryPhone, W / 2, y); y += 24; }
  y += 10;
  g.fillStyle = '#2563eb';
  g.fillRect(30, y, W - 60, 46);
  g.fillStyle = '#ffffff';
  g.font = font('700', 20);
  g.fillText(t('receipt_title'), W / 2, y + 30);
  y += 80;
  for (const [label, val] of list) {
    const strong = label === t('current_payment') || label === t('remaining_balance');
    g.textAlign = 'left';
    g.fillStyle = '#64748b';
    g.font = font('400', 18);
    g.fillText(label, 44, y);
    g.textAlign = 'right';
    g.fillStyle = '#0f172a';
    g.font = font(strong ? '700' : '500', strong ? 21 : 18);
    const text = typeof val === 'number' ? formatINR(val) : String(val);
    g.fillText(text.length > 48 ? text.slice(0, 47) + '…' : text, W - 44, y);
    g.strokeStyle = '#f1f5f9';
    g.beginPath();
    g.moveTo(44, y + 16);
    g.lineTo(W - 44, y + 16);
    g.stroke();
    y += lineH;
  }
  if (d.status === 'reversed') {
    g.save();
    g.translate(W / 2, H / 2);
    g.rotate(-0.35);
    g.fillStyle = 'rgba(220,38,38,.25)';
    g.font = font('800', 90);
    g.textAlign = 'center';
    g.fillText(t('reversed').toUpperCase(), 0, 0);
    g.restore();
    g.textAlign = 'left';
    g.fillStyle = '#dc2626';
    g.font = font('500', 16);
    g.fillText(`${t('reason')}: ${d.reversalReason}`.slice(0, 80), 44, y + 10);
    y += 60;
  }
  y += 50;
  g.strokeStyle = '#94a3b8';
  g.beginPath(); g.moveTo(44, y); g.lineTo(290, y); g.moveTo(W - 290, y); g.lineTo(W - 44, y); g.stroke();
  g.fillStyle = '#475569';
  g.font = font('400', 15);
  g.textAlign = 'left';
  g.fillText(t('worker_signature'), 44, y + 24);
  g.textAlign = 'right';
  g.fillText(t('authorised_signatory'), W - 44, y + 24);
  g.textAlign = 'center';
  g.fillStyle = '#94a3b8';
  g.font = font('400', 12);
  g.fillText(`Txn ${d.txnId}`, W / 2, H - 22);
  return c;
}

function canvasBlob(c, type) {
  return new Promise((res) => c.toBlob(res, type, 0.92));
}

export async function receiptFiles(d) {
  return {
    pdf: async () => new Blob([(await receiptPDF(d)).output('arraybuffer')], { type: 'application/pdf' }),
    png: () => canvasBlob(receiptCanvas(d), 'image/png'),
    jpg: () => canvasBlob(receiptCanvas(d), 'image/jpeg'),
  };
}

export function whatsappText(d) {
  return [
    `*${d.factoryName}*`,
    `${t('receipt_title')}: ${d.receiptNo}`,
    `${t('worker')}: ${d.workerName} (${d.workerCode})`,
    `${t('payment_date')}: ${d.paymentDate}`,
    `${t('work_period')}: ${d.periodFrom} → ${d.periodTo}`,
    `${t('total_earnings')}: ${formatINR(d.totalEarningsPaise)}`,
    `${t('previous_payments')}: ${formatINR(d.previousPaymentsPaise)}`,
    `*${t('current_payment')}: ${formatINR(d.currentPaymentPaise)}* (${modeLabel(d.mode)})`,
    `${t('remaining_balance')}: ${formatINR(d.remainingPaise)}`,
    d.status === 'reversed' ? `*${t('reversed').toUpperCase()}*: ${d.reversalReason}` : '',
    '',
    t('wa_attach_hint'),
  ].filter((x) => x !== null).join('\n');
}

export function whatsappLink(d, mobile) {
  const digits = String(mobile || '').replace(/\D/g, '');
  const phone = digits.length === 10 ? `91${digits}` : digits;
  return `https://wa.me/${phone}?text=${encodeURIComponent(whatsappText(d))}`;
}

export async function receiptAction(action, d, mobile) {
  const files = await receiptFiles(d);
  const base = `${d.receiptNo}_${d.workerName.replace(/[^\w]+/g, '_')}`;
  if (action === 'pdf') return download(`${base}.pdf`, await files.pdf());
  if (action === 'png') return download(`${base}.png`, await files.png());
  if (action === 'jpg') return download(`${base}.jpg`, await files.jpg());
  if (action === 'print') {
    const blob = await files.pdf();
    const url = URL.createObjectURL(blob);
    const w = window.open(url, '_blank');
    if (!w) download(`${base}.pdf`, blob);
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    return;
  }
  if (action === 'whatsapp') {
    window.open(whatsappLink(d, mobile), '_blank', 'noopener');
    return;
  }
  if (action === 'share') {
    const png = await files.png();
    const file = new File([png], `${base}.png`, { type: 'image/png' });
    const data = { title: d.receiptNo, text: whatsappText(d), files: [file] };
    if (navigator.canShare && navigator.canShare(data)) {
      try { await navigator.share(data); } catch (e) { if (e.name !== 'AbortError') toast(t('share_failed'), 'error'); }
    } else if (navigator.share) {
      try { await navigator.share({ title: d.receiptNo, text: whatsappText(d) }); } catch { /* cancelled */ }
    } else {
      download(`${base}.png`, png);
      toast(t('share_unsupported'), 'info', 5000);
    }
  }
}

/** Generic paginated table PDF used by reports (attendance, cashbook, payables). */
export async function tablePDF({ title, subtitle = '', headers, rows: body, filename, landscape = false, factoryName = '' }) {
  const JsPDF = await getJsPDF();
  const doc = new JsPDF({ unit: 'mm', format: 'a4', orientation: landscape ? 'landscape' : 'portrait' });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const margin = 10;
  const colW = (W - margin * 2) / headers.length;
  let y = 14;
  const head = () => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setFillColor(241, 245, 249);
    doc.rect(margin, y - 4.5, W - margin * 2, 7, 'F');
    headers.forEach((h, i) => doc.text(String(h).slice(0, 28), margin + 1.5 + i * colW, y));
    y += 6;
    doc.setFont('helvetica', 'normal');
  };
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text(title, margin, y);
  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  y += 5;
  doc.text([factoryName, subtitle].filter(Boolean).join(' · '), margin, y);
  y += 8;
  head();
  doc.setFontSize(8);
  for (const r of body) {
    if (y > H - 14) {
      doc.addPage();
      y = 14;
      head();
      doc.setFontSize(8);
    }
    r.forEach((c, i) => doc.text(String(c ?? '').replace(/₹/g, 'Rs.').slice(0, Math.floor(colW * 0.55)), margin + 1.5 + i * colW, y));
    doc.setDrawColor(235, 235, 235);
    doc.line(margin, y + 1.8, W - margin, y + 1.8);
    y += 5.5;
  }
  const pages = doc.internal.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    doc.setFontSize(7);
    doc.setTextColor(130, 130, 130);
    doc.text(`Page ${p}/${pages} · Generated ${new Date().toLocaleString('en-IN')} · Factory Manager Pro`, W / 2, H - 5, { align: 'center' });
    doc.setTextColor(0, 0, 0);
  }
  download(filename, new Blob([doc.output('arraybuffer')], { type: 'application/pdf' }));
}
