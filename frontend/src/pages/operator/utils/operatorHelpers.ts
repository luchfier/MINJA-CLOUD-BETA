// frontend/src/pages/operator/utils/operatorHelpers.ts
// Shared types and pure helpers for OperatorPortal (WIB date/time, PASS status, WhatsApp share, telemetry & shift metrics)

import type { AccessCodeItem } from '../../../types/api';
import {
  formatKioskScreenLabel,
  type LiveBoothState,
  type PortalWsConnectionState,
} from '../../../utils/portalRealtime';

export type OperatorTabKey = 'generator' | 'history' | 'reprint';

export interface OperatorStatusMessage {
  type: 'success' | 'info' | 'error';
  text: string;
}

export type ReceiptWidthOption = '58mm' | '80mm';

export type PassValidityMinutes = 60 | 360 | 1440;

export type PassStatusFilter = 'ALL' | 'ACTIVE' | 'USED' | 'EXPIRED' | 'REVOKED';

export type ShiftDateFilter = 'TODAY' | 'ALL';

export interface OperatorShiftSummary {
  todayDate: string;
  totalCashAmount: number;
  sessionCashAmount?: number;
  extraPrintCashAmount?: number;
  totalPasses: number;
  usedPasses: number;
  activePasses: number;
  expiredPasses: number;
  revokedPasses?: number;
  revokedAmount?: number;
  extraPrintsCount: number;
}

export interface OperatorShiftMetrics {
  sessionCashToday: number;
  extraPrintCashToday: number;
  shiftCashTotal: number;
  shiftTotalPasses: number;
  shiftUsedPasses: number;
  shiftActivePasses: number;
  shiftExpiredPasses: number;
  shiftRevokedPasses: number;
  shiftRevokedAmount: number;
  shiftExtraPrintsCount: number;
}

export interface WsBadgeMeta {
  label: string;
  wrapper: string;
  dot: string;
}

export interface LiveBoothTelemetry {
  paperRemaining: number;
  paperRollCapacity: number;
  paperPct: number;
  isLowPaper: boolean;
  isBoothOnline: boolean;
  effectivePrinterStatus: string | null | undefined;
  effectiveCameraStatus: string | null | undefined;
  screenMeta: ReturnType<typeof formatKioskScreenLabel>;
  wsBadgeMeta: WsBadgeMeta;
}

export function formatRelativeHeartbeat(iso: string | null | undefined): string {
  if (!iso) return 'Belum pernah terhubung';
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return 'Baru saja';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} mnt lalu`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} jam lalu`;
  return `${Math.floor(diffHour / 24)} hari lalu`;
}

const WIB_DATE_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Jakarta',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function getWibDateKey(dateInput: Date | string): string {
  const d = typeof dateInput === 'string' ? new Date(dateInput) : dateInput;
  if (Number.isNaN(d.getTime())) return '';
  return WIB_DATE_FORMATTER.format(d);
}

export function getEffectivePassStatus(pass: AccessCodeItem): 'ACTIVE' | 'USED' | 'EXPIRED' | 'REVOKED' {
  if (pass.status === 'ACTIVE' && pass.expiresAt && new Date(pass.expiresAt).getTime() <= Date.now()) {
    return 'EXPIRED';
  }
  return (pass.status as any) || 'ACTIVE';
}

export function formatWibDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleString('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatRupiah(val: number): string {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(val || 0);
}

// Helper: Buka WhatsApp langsung tanpa API (100% Client-side Direct URL)
export function sharePassToCustomer(passItem: AccessCodeItem, kioskStatus: any, operatorInfo: any): void {
  const storeName =
    kioskStatus?.partnerReceiptHeader ||
    kioskStatus?.receiptHeader ||
    operatorInfo?.partnerName ||
    'MinjaPhotobooth';
  const passBoothCode = passItem.kioskCode || kioskStatus?.code || 'BOOTH';
  const passBoothTitle = passItem.kioskName || kioskStatus?.name || 'Kiosk';
  const boothName = `[${passBoothCode}] ${passBoothTitle}`;
  const serviceName =
    passItem.type === 'EXTRA_PRINT'
      ? `Tambah Cetak (${passItem.extraPrints || 1} Lembar)`
      : passItem.packageName || 'Sesi Foto Lengkap';

  const text =
    `Halo Kak! Terima kasih sudah bertransaksi di ${storeName}.\n\n` +
    `📸 *KODE AKSES TIKET FOTO:* *${passItem.code}*\n` +
    `🎫 Layanan: ${serviceName}\n` +
    `💰 Nominal: ${formatRupiah(passItem.amount)}\n` +
    `📍 Booth: ${boothName}\n\n` +
    `*Cara Penggunaan:*\n` +
    `1. Sentuh layar booth foto untuk mulai\n` +
    `2. Pilih paket dan tekan "Punya Kode Akses / Tiket Tunai"\n` +
    `3. Masukkan kode: *${passItem.code}*\n` +
    `4. Selamat menikmati sesi foto! ✨`;

  window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer');
}

export function getWsBadgeMeta(wsStatus: PortalWsConnectionState): WsBadgeMeta {
  if (wsStatus === 'connected') {
    return {
      label: 'LIVE · WS',
      wrapper: 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300',
      dot: 'bg-emerald-400 animate-ping',
    };
  }
  if (wsStatus === 'connecting') {
    return {
      label: 'Menyambung...',
      wrapper: 'bg-amber-500/10 border-amber-500/30 text-amber-300',
      dot: 'bg-amber-400 animate-pulse',
    };
  }
  return {
    label: 'Offline',
    wrapper: 'bg-slate-800 border-slate-700 text-slate-400',
    dot: 'bg-slate-500',
  };
}

export function deriveLiveBoothTelemetry(
  kioskStatus: any,
  liveBooth: LiveBoothState | undefined,
  wsStatus: PortalWsConnectionState
): LiveBoothTelemetry {
  const paperRemaining = Math.max(
    0,
    liveBooth && liveBooth.online && typeof liveBooth.paperRemaining === 'number'
      ? liveBooth.paperRemaining
      : kioskStatus?.paperRemaining ?? 400
  );
  const paperRollCapacity =
    kioskStatus?.paperRollCapacity && kioskStatus.paperRollCapacity > 0
      ? kioskStatus.paperRollCapacity
      : 400;
  const paperPct = Math.min(100, Math.max(0, Math.round((paperRemaining / paperRollCapacity) * 100)));
  const isLowPaper = paperRemaining <= 50;
  const isBoothOnline = liveBooth
    ? Boolean(liveBooth.online)
    : Boolean(kioskStatus && kioskStatus.status !== 'OFFLINE');
  const effectivePrinterStatus =
    liveBooth && liveBooth.online && liveBooth.printerStatus
      ? liveBooth.printerStatus
      : kioskStatus?.printerStatus;
  const effectiveCameraStatus =
    liveBooth && liveBooth.online && liveBooth.cameraStatus
      ? liveBooth.cameraStatus
      : kioskStatus?.cameraStatus;
  const screenMeta = formatKioskScreenLabel(
    liveBooth ? liveBooth.screen : isBoothOnline ? 'WELCOME' : 'OFFLINE'
  );
  const wsBadgeMeta = getWsBadgeMeta(wsStatus);

  return {
    paperRemaining,
    paperRollCapacity,
    paperPct,
    isLowPaper,
    isBoothOnline,
    effectivePrinterStatus,
    effectiveCameraStatus,
    screenMeta,
    wsBadgeMeta,
  };
}

export function computeOperatorShiftMetrics(
  shiftSummary: OperatorShiftSummary | null,
  myPasses: AccessCodeItem[],
  validTodayPasses: AccessCodeItem[]
): OperatorShiftMetrics {
  const todayKey = getWibDateKey(new Date());
  const sessionCashToday =
    shiftSummary?.sessionCashAmount ??
    validTodayPasses
      .filter((p) => p.type !== 'EXTRA_PRINT')
      .reduce((sum, p) => sum + (p.amount || 0), 0);
  const extraPrintCashToday =
    shiftSummary?.extraPrintCashAmount ??
    validTodayPasses
      .filter((p) => p.type === 'EXTRA_PRINT')
      .reduce((sum, p) => sum + (p.amount || 0), 0);
  const shiftCashTotal =
    shiftSummary?.totalCashAmount ?? validTodayPasses.reduce((sum, p) => sum + (p.amount || 0), 0);
  const shiftTotalPasses = shiftSummary?.totalPasses ?? validTodayPasses.length;
  const shiftUsedPasses =
    shiftSummary?.usedPasses ?? validTodayPasses.filter((p) => getEffectivePassStatus(p) === 'USED').length;
  const shiftActivePasses =
    shiftSummary?.activePasses ?? validTodayPasses.filter((p) => getEffectivePassStatus(p) === 'ACTIVE').length;
  const shiftExpiredPasses =
    shiftSummary?.expiredPasses ?? validTodayPasses.filter((p) => getEffectivePassStatus(p) === 'EXPIRED').length;
  const shiftRevokedPasses =
    shiftSummary?.revokedPasses ??
    myPasses.filter((p) => getWibDateKey(p.createdAt) === todayKey && p.status === 'REVOKED').length;
  const shiftRevokedAmount =
    shiftSummary?.revokedAmount ??
    myPasses
      .filter((p) => getWibDateKey(p.createdAt) === todayKey && p.status === 'REVOKED')
      .reduce((sum, p) => sum + (p.amount || 0), 0);
  const shiftExtraPrintsCount =
    shiftSummary?.extraPrintsCount ??
    validTodayPasses
      .filter((p) => p.type === 'EXTRA_PRINT')
      .reduce((sum, p) => sum + (p.extraPrints || 1), 0);

  return {
    sessionCashToday,
    extraPrintCashToday,
    shiftCashTotal,
    shiftTotalPasses,
    shiftUsedPasses,
    shiftActivePasses,
    shiftExpiredPasses,
    shiftRevokedPasses,
    shiftRevokedAmount,
    shiftExtraPrintsCount,
  };
}
