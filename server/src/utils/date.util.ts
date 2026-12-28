// server/src/utils/date.util.ts
// Utilitas terpusat untuk rentang tanggal WIB (Asia/Jakarta, UTC+7) dan parsing query numerik aman

export function formatWibDateYmd(date: Date = new Date()): string {
  const safe = Number.isNaN(date.getTime()) ? new Date() : date;
  const wib = new Date(safe.getTime() + 7 * 3600 * 1000);
  const y = wib.getUTCFullYear();
  const m = String(wib.getUTCMonth() + 1).padStart(2, '0');
  const d = String(wib.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseYmdParts(raw?: string): [number, number, number] | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  const ymdMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (ymdMatch) {
    const year = Number(ymdMatch[1]);
    const month = Number(ymdMatch[2]);
    const day = Number(ymdMatch[3]);
    if (year >= 2000 && month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return [year, month, day];
    }
  }
  const parsed = new Date(trimmed);
  if (!Number.isNaN(parsed.getTime())) {
    const wib = new Date(parsed.getTime() + 7 * 3600 * 1000);
    return [wib.getUTCFullYear(), wib.getUTCMonth() + 1, wib.getUTCDate()];
  }
  return null;
}

export function calculateWibDateRange(
  period: string = 'today',
  customStartDate?: string,
  customEndDate?: string
): { rangeStart: Date; rangeEnd: Date; periodLabel: string } {
  const wibNow = new Date(Date.now() + 7 * 3600 * 1000);
  const y = wibNow.getUTCFullYear();
  const m = wibNow.getUTCMonth();
  const d = wibNow.getUTCDate();

  // Helper untuk membuat Date UTC yang setara dengan jam WIB
  const makeWibDate = (
    year: number,
    month: number,
    day: number,
    hours: number,
    minutes: number,
    seconds: number,
    ms: number
  ) => {
    return new Date(Date.UTC(year, month, day, hours, minutes, seconds, ms) - 7 * 3600 * 1000);
  };

  const startOfTodayWib = makeWibDate(y, m, d, 0, 0, 0, 0);
  const endOfTodayWib = makeWibDate(y, m, d, 23, 59, 59, 999);

  if (period === 'yesterday') {
    return {
      rangeStart: makeWibDate(y, m, d - 1, 0, 0, 0, 0),
      rangeEnd: makeWibDate(y, m, d - 1, 23, 59, 59, 999),
      periodLabel: 'Kemarin',
    };
  }

  if (period === '7d') {
    return {
      rangeStart: makeWibDate(y, m, d - 6, 0, 0, 0, 0),
      rangeEnd: endOfTodayWib,
      periodLabel: '7 Hari Terakhir',
    };
  }

  if (period === '30d') {
    return {
      rangeStart: makeWibDate(y, m, d - 29, 0, 0, 0, 0),
      rangeEnd: endOfTodayWib,
      periodLabel: '30 Hari Terakhir',
    };
  }

  if (period === 'this_month') {
    const monthName = startOfTodayWib.toLocaleDateString('id-ID', {
      month: 'long',
      year: 'numeric',
      timeZone: 'Asia/Jakarta',
    });
    return {
      rangeStart: makeWibDate(y, m, 1, 0, 0, 0, 0),
      rangeEnd: endOfTodayWib,
      periodLabel: `Bulan Ini (${monthName})`,
    };
  }

  if (period === 'last_month') {
    const lastMonthStart = makeWibDate(y, m - 1, 1, 0, 0, 0, 0);
    const monthName = lastMonthStart.toLocaleDateString('id-ID', {
      month: 'long',
      year: 'numeric',
      timeZone: 'Asia/Jakarta',
    });
    return {
      rangeStart: lastMonthStart,
      rangeEnd: makeWibDate(y, m, 0, 23, 59, 59, 999),
      periodLabel: `Bulan Lalu (${monthName})`,
    };
  }

  if (period === 'custom' && (customStartDate || customEndDate)) {
    const startParts = parseYmdParts(customStartDate);
    const endParts = parseYmdParts(customEndDate);
    if (startParts || endParts) {
      const [sy, sm, sd] = startParts || [2020, 1, 1];
      const [ey, em, ed] = endParts || [y, m + 1, d];
      const startLabel = startParts
        ? `${sy}-${String(sm).padStart(2, '0')}-${String(sd).padStart(2, '0')}`
        : 'Awal';
      const endLabel = endParts
        ? `${ey}-${String(em).padStart(2, '0')}-${String(ed).padStart(2, '0')}`
        : 'Hari Ini';
      return {
        rangeStart: makeWibDate(sy, sm - 1, sd, 0, 0, 0, 0),
        rangeEnd: makeWibDate(ey, em - 1, ed, 23, 59, 59, 999),
        periodLabel: `${startLabel} s/d ${endLabel}`,
      };
    }
  }

  // Default: 'today'
  return {
    rangeStart: startOfTodayWib,
    rangeEnd: endOfTodayWib,
    periodLabel: 'Hari Ini',
  };
}

/**
 * Mem-parsing angka query pagination/limit secara aman agar nilai non-numerik (?page=abc)
 * atau angka ekstrem tidak pernah memicu NaN / Prisma 500 error.
 */
export function parseSafeInt(
  raw: unknown,
  fallback: number,
  options?: { min?: number; max?: number }
): number {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const parsed = typeof raw === 'number' ? Math.trunc(raw) : parseInt(String(raw).trim(), 10);
  if (!Number.isFinite(parsed)) return fallback;
  const min = options?.min ?? 0;
  const max = options?.max ?? Number.MAX_SAFE_INTEGER;
  return Math.min(max, Math.max(min, parsed));
}
