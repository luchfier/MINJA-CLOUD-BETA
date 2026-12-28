// src/utils/kioskConfig.util.ts
// Helper terpusat untuk flag konfigurasi booth yang tersimpan di kolom disabledPackageIds (tanpa migrasi DB)

export const KIOSK_CFG_PREFIX = '__CFG:';
export const PAPER_TRACKING_CFG_FLAG = '__CFG:PAPER_TRACKING_ON__';
export const PAPER_EPOCH_CFG_PREFIX = '__CFG:PAPER_EPOCH:';

/**
 * Mengambil epoch sinkronisasi refill kertas terakhir dari Cloud (`__CFG:PAPER_EPOCH:<epoch>__`)
 */
export function extractPaperEpoch(disabledPackageIds: unknown): string {
  if (!Array.isArray(disabledPackageIds)) return '';
  const token = (disabledPackageIds as unknown[]).find(
    (id): id is string => typeof id === 'string' && id.startsWith(PAPER_EPOCH_CFG_PREFIX)
  );
  if (!token) return '';
  return token.slice(PAPER_EPOCH_CFG_PREFIX.length).replace(/__$/, '');
}

/**
 * Memperbarui token epoch refill kertas agar heartbeat booth berikutnya tidak menimpa refill Cloud
 */
export function withNewPaperEpoch(
  disabledPackageIds: unknown,
  epoch: string = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
): string[] {
  const base = Array.isArray(disabledPackageIds)
    ? (disabledPackageIds as unknown[]).filter(
        (id): id is string => typeof id === 'string' && !id.startsWith(PAPER_EPOCH_CFG_PREFIX)
      )
    : [];
  return [...base, `${PAPER_EPOCH_CFG_PREFIX}${epoch}__`];
}

