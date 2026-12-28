// minja-cloud/frontend/src/utils/formatters.ts
// Utilitas format tanggal WIB (UTC+7), sanitasi Instagram handle, dan resolusi URL aset backend

/**
 * Mengembalikan tanggal YYYY-MM-DD dalam zona waktu WIB (Asia/Jakarta, UTC+7)
 * Mencegah bug mundur 1 hari pada pukul 00:00-06:59 WIB dibanding toISOString().slice(0, 10)
 */
export function getWibDateString(date: Date = new Date()): string {
  const safe = Number.isNaN(date.getTime()) ? new Date() : date;
  const wib = new Date(safe.getTime() + 7 * 3600 * 1000);
  const y = wib.getUTCFullYear();
  const m = String(wib.getUTCMonth() + 1).padStart(2, '0');
  const d = String(wib.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Mengembalikan bulan YYYY-MM dalam zona waktu WIB (Asia/Jakarta, UTC+7)
 */
export function getWibMonthString(date: Date = new Date()): string {
  return getWibDateString(date).slice(0, 7);
}

/**
 * Mengembalikan tanggal YYYY-MM-DD WIB dengan pergeseran hari (mis. -7 untuk 7 hari lalu, +30 untuk 30 hari ke depan)
 */
export function getWibDateOffsetString(daysOffset: number, baseDate: Date = new Date()): string {
  const shifted = new Date(baseDate.getTime() + daysOffset * 86_400_000);
  return getWibDateString(shifted);
}

/**
 * Membersihkan input Instagram handle (baik "@minjabooth", "minjabooth", maupun URL penuh "https://instagram.com/minjabooth?igsh=...")
 * agar selalu menghasilkan username valid tanpa double-URL rusak.
 */
export function sanitizeInstagramHandle(raw?: string | null): {
  username: string;
  displayHandle: string;
  url: string;
} {
  const fallback = 'minjabooth';
  const cleaned = String(raw || '')
    .trim()
    .replace(/^https?:\/\/(?:www\.)?(?:instagram\.com|instagr\.am)\//i, '')
    .replace(/^@+/, '')
    .split(/[/?#]/)[0]
    .replace(/[^a-zA-Z0-9._]/g, '');

  const username = cleaned || fallback;
  return {
    username,
    displayHandle: `@${username}`,
    url: `https://instagram.com/${encodeURIComponent(username)}`,
  };
}
