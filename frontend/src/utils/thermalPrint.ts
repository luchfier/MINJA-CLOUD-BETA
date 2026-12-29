/**
 * Utilitas pencetakan struk thermal terisolasi (58mm / 80mm).
 * Menggunakan iframe tersembunyi + konversi <canvas> QR menjadi PNG sementara
 * agar hasil cetak monokrom tajam tanpa terganggu CSS layout dashboard atau dark mode.
 */

export function formatPassValidityLabel(createdAt?: string, expiresAt?: string): string {
  if (!expiresAt) return 'Masa aktif: 24 Jam';
  const endMs = new Date(expiresAt).getTime();
  const startMs = createdAt ? new Date(createdAt).getTime() : Date.now();
  if (Number.isNaN(endMs) || Number.isNaN(startMs)) return 'Masa aktif: 24 Jam';

  const diffMinutes = Math.max(1, Math.round((endMs - startMs) / (60 * 1000)));
  if (diffMinutes < 60) {
    return `Masa aktif: ${diffMinutes} Menit`;
  }
  const diffHours = Math.round(diffMinutes / 60);
  if (diffHours >= 24 && diffHours % 24 === 0) {
    const days = diffHours / 24;
    return `Masa aktif: ${days} Hari (${diffHours} Jam)`;
  }
  return `Masa aktif: ${diffHours} Jam`;
}

export async function printThermalReceiptElement(
  sourceElement: HTMLElement | null,
  paperWidthMm: 58 | 80 = 58,
  documentTitle = 'Struk Thermal Minja'
): Promise<{ ok: boolean; error?: string }> {
  if (typeof document === 'undefined' || !sourceElement) {
    return { ok: false, error: 'Elemen struk belum siap dicetak.' };
  }

  const printableWidthMm = paperWidthMm === 80 ? 72 : 48;
  const clone = sourceElement.cloneNode(true) as HTMLElement;

  // Salin bitmap semua <canvas> (mis. QRCodeCanvas) ke elemen <img> di node hasil clone
  const origCanvases = Array.from(sourceElement.querySelectorAll('canvas'));
  const clonedCanvases = Array.from(clone.querySelectorAll('canvas'));
  clonedCanvases.forEach((clonedCanvas, idx) => {
    const orig = origCanvases[idx];
    if (!orig) return;
    try {
      const img = document.createElement('img');
      img.src = orig.toDataURL('image/png');
      img.alt = 'QR Verifikasi';
      img.className = 'tr-qr-img';
      img.style.width = `${orig.width || 96}px`;
      img.style.height = `${orig.height || 96}px`;
      img.style.display = 'block';
      img.style.margin = '0 auto';
      clonedCanvas.replaceWith(img);
    } catch {
      // Abaikan jika canvas gagal diserialisasi
    }
  });

  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.style.opacity = '0';
  iframe.style.pointerEvents = 'none';
  document.body.appendChild(iframe);

  let cleaned = false;
  let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
  const removeIframe = () => {
    if (cleaned) return;
    cleaned = true;
    if (fallbackTimer) {
      clearTimeout(fallbackTimer);
      fallbackTimer = null;
    }
    if (iframe.parentNode) {
      iframe.parentNode.removeChild(iframe);
    }
  };
  const scheduleSafeFallbackCleanup = () => {
    if (fallbackTimer) clearTimeout(fallbackTimer);
    // Jaga iframe tetap hidup hingga dialog print selesai (onafterprint), dengan batas aman 60 detik
    fallbackTimer = setTimeout(removeIframe, 60_000);
  };

  try {
    const doc = iframe.contentDocument || iframe.contentWindow?.document;
    const win = iframe.contentWindow;
    if (!doc || !win) {
      removeIframe();
      return { ok: false, error: 'Browser memblokir jendela cetak sementara.' };
    }

    const safeTitle = documentTitle.replace(/[<>&"]/g, '');
    const html = `<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <title>${safeTitle}</title>
  <style>
    @page {
      size: ${paperWidthMm}mm auto;
      margin: 0mm;
    }
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    html, body {
      margin: 0;
      padding: 0;
      width: ${paperWidthMm}mm;
      background: #ffffff;
      color: #000000;
      font-family: ui-monospace, 'Cascadia Mono', 'Courier New', Courier, monospace;
      font-size: ${paperWidthMm === 80 ? '11.5px' : '10px'};
      line-height: 1.35;
    }
    .tr-sheet {
      width: ${printableWidthMm}mm;
      max-width: 100%;
      margin: 0 auto;
      padding: 3mm 2mm 6mm 2mm;
      background: #ffffff;
      color: #000000;
    }
    .tr-center { text-align: center; }
    .tr-logo-wrap { text-align: center; padding-bottom: 4px; }
    .tr-logo-img {
      display: block;
      margin: 0 auto;
      object-fit: contain;
      filter: grayscale(100%) contrast(180%);
      max-height: 56px;
    }
    .tr-header {
      margin: 0;
      font-weight: 900;
      font-size: ${paperWidthMm === 80 ? '14px' : '12.5px'};
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }
    .tr-tagline { margin: 2px 0 0 0; font-size: 9px; font-style: italic; }
    .tr-branch { margin: 2px 0 0 0; font-size: 9.5px; font-weight: 700; }
    .tr-sub { margin: 1px 0 0 0; font-size: 8.5px; line-height: 1.25; }
    .tr-divider-dashed { margin: 6px 0; border-bottom: 1px dashed #000000; }
    .tr-divider-dotted { margin: 6px 0; border-bottom: 1px dotted #000000; }
    .tr-divider-solid { margin: 6px 0; border-bottom: 1.5px solid #000000; }
    .tr-divider-stars {
      margin: 6px 0;
      text-align: center;
      font-size: 9px;
      letter-spacing: 0.14em;
      overflow: hidden;
      white-space: nowrap;
    }
    .tr-rows { width: 100%; }
    .tr-row {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 6px;
      margin: 2px 0;
      font-size: ${paperWidthMm === 80 ? '10.5px' : '9.5px'};
    }
    .tr-row span:last-child { text-align: right; word-break: break-word; }
    .tr-bold { font-weight: 700; }
    .tr-total-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-weight: 900;
      font-size: ${paperWidthMm === 80 ? '13px' : '11.5px'};
      margin: 3px 0;
    }
    .tr-pass-box {
      margin: 7px 0;
      padding: 6px 4px;
      border: 1.5px dashed #000000;
      text-align: center;
      background: #ffffff;
    }
    .tr-pass-title {
      display: block;
      font-size: 8px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }
    .tr-pass-code {
      margin: 3px 0;
      font-size: ${paperWidthMm === 80 ? '20px' : '17px'};
      font-weight: 900;
      letter-spacing: 0.14em;
    }
    .tr-pass-exp { display: block; font-size: 8px; }
    .tr-qr-wrap {
      margin: 6px 0;
      padding: 4px 0;
      text-align: center;
      border-top: 1px dashed #999999;
      border-bottom: 1px dashed #999999;
    }
    .tr-qr-img { display: block; margin: 0 auto; width: 84px !important; height: 84px !important; }
    .tr-qr-caption { display: block; margin-top: 3px; font-size: 8px; }
    .tr-footer { text-align: center; font-size: 8.5px; line-height: 1.3; margin-top: 4px; }
    .tr-policy {
      margin-top: 4px;
      padding-top: 4px;
      border-top: 1px dotted #000000;
      font-size: 8px;
      font-style: italic;
    }
    .tr-watermark { margin-top: 5px; font-size: 7.5px; opacity: 0.8; }
    .tr-pre { white-space: pre-line; margin: 0; }
  </style>
</head>
<body></body>
</html>`;

    doc.open();
    doc.write(html);
    doc.close();

    doc.body.appendChild(clone);

    // Tunggu seluruh gambar (logo + QR PNG) siap di-render sebelum memanggil print()
    const imgs = Array.from(doc.querySelectorAll('img'));
    await Promise.all(
      imgs.map(
        (img) =>
          new Promise<void>((resolve) => {
            if (img.complete) return resolve();
            const timer = setTimeout(resolve, 1500);
            img.onload = () => {
              clearTimeout(timer);
              resolve();
            };
            img.onerror = () => {
              clearTimeout(timer);
              resolve();
            };
          })
      )
    );

    win.addEventListener?.('afterprint', removeIframe, { once: true });
    win.onafterprint = removeIframe;
    scheduleSafeFallbackCleanup();
    win.focus();
    win.print();
    return { ok: true };
  } catch (err: any) {
    removeIframe();
    return { ok: false, error: err?.message || 'Gagal membuka dialog cetak printer thermal.' };
  }
}

