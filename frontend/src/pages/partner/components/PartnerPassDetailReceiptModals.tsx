// frontend/src/pages/partner/components/PartnerPassDetailReceiptModals.tsx
// Modals for PASS Result, PASS Audit Detail Drilldown, and Thermal Receipt Printing

import React, { useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  CheckCircle2,
  Copy,
  Smartphone,
  Share2,
  Printer,
  X,
  Eye,
  Trash2,
  Ban,
  Clock,
  Receipt,
} from 'lucide-react';
import { copyToClipboard } from '../../../utils/clipboard';
import { ThermalReceiptDocument } from '../../../components/common/ThermalReceiptDocument';
import { printThermalReceiptElement, formatPassValidityLabel } from '../../../utils/thermalPrint';
import type { AccessCodeItem, PartnerItem } from '../../../types/api';
import {
  formatRp,
  sharePassToCustomer,
  sharePassToOperator,
  type ShowNotificationFn,
} from '../utils/partnerHelpers';

export interface CreatedPassResultModalProps {
  createdPassResult: AccessCodeItem | null;
  onClose: () => void;
  onOpenReceipt: (pass: AccessCodeItem) => void;
  showNotification: ShowNotificationFn;
}

export const CreatedPassResultModal: React.FC<CreatedPassResultModalProps> = ({
  createdPassResult,
  onClose,
  onOpenReceipt,
  showNotification,
}) => {
  return (
    <AnimatePresence>
      {createdPassResult && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
          <motion.div
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.9 }}
            className="w-full max-w-md bg-gradient-to-b from-slate-900 via-slate-900 to-slate-950 border border-amber-500/40 rounded-3xl p-6 sm:p-8 shadow-2xl text-center relative"
          >
            <div className="w-16 h-16 rounded-3xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center mx-auto text-amber-400 mb-4 shadow-lg shadow-amber-500/10">
              <CheckCircle2 className="w-9 h-9" />
            </div>

            <span className="text-[11px] font-extrabold uppercase tracking-widest text-amber-400">
              Kode PASS Berhasil Diterbitkan!
            </span>
            <h3 className="text-xl font-black text-white mt-1">Berikan Kode Ini ke Pelanggan</h3>

            {/* Large Gold Monospace Code */}
            <div className="my-5 p-4 rounded-2xl bg-amber-500/10 border-2 border-dashed border-amber-500/50 flex flex-col items-center justify-center gap-1">
              <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">
                Kode Akses Touchscreen Kiosk:
              </span>
              <span className="font-mono text-3xl sm:text-4xl font-black tracking-widest text-amber-400 select-all">
                {createdPassResult.code}
              </span>
              <button
                type="button"
                onClick={async () => {
                  const ok = await copyToClipboard(createdPassResult.code);
                  if (ok) showNotification(`Kode ${createdPassResult.code} disalin ke clipboard!`);
                  else showNotification(undefined, 'Gagal menyalin kode PASS ke clipboard.');
                }}
                className="mt-2 px-3 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 text-xs font-bold flex items-center gap-1.5 transition-all"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>Salin Kode</span>
              </button>
            </div>

            {/* Summary Details */}
            <div className="text-left text-xs space-y-1.5 p-3 rounded-xl bg-slate-800/40 border border-slate-800 text-slate-300">
              <div className="flex justify-between">
                <span className="text-slate-400">Paket:</span>
                <span className="font-bold text-white">{createdPassResult.packageName || 'Sesi Foto'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Nominal:</span>
                <span className="font-bold text-amber-400">{formatRp(createdPassResult.amount)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Berlaku Hingga:</span>
                <span className="font-medium text-slate-200">
                  {new Date(createdPassResult.expiresAt).toLocaleString('id-ID', {
                    day: 'numeric',
                    month: 'short',
                    year: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                  })} WIB
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Booth:</span>
                <span className="font-medium text-slate-200">
                  {createdPassResult.kioskCode ? `[${createdPassResult.kioskCode}] ${createdPassResult.kioskName}` : 'Semua Booth Cabang'}
                </span>
              </div>
            </div>

            {/* Action Buttons */}
            <div className="mt-6 space-y-2.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => sharePassToOperator(createdPassResult)}
                  className="py-2.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs flex items-center justify-center gap-2 shadow-lg shadow-emerald-600/20 transition-all"
                  title="Kirim detail kode PASS ke WhatsApp Operator / Kasir (Tanpa API)"
                >
                  <Smartphone className="w-4 h-4 text-emerald-200" />
                  <span>Kirim WA ke Operator</span>
                </button>

                <button
                  type="button"
                  onClick={() => sharePassToCustomer(createdPassResult)}
                  className="py-2.5 px-3 rounded-xl bg-teal-600 hover:bg-teal-500 text-white font-bold text-xs flex items-center justify-center gap-2 shadow-lg shadow-teal-600/20 transition-all"
                  title="Kirim detail kode PASS ke WhatsApp Pelanggan (Tanpa API)"
                >
                  <Share2 className="w-4 h-4 text-teal-200" />
                  <span>Kirim WA ke Pelanggan</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const target = createdPassResult;
                    onClose();
                    onOpenReceipt(target);
                  }}
                  className="flex-1 py-2 px-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs flex items-center justify-center gap-1.5 transition-all"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Cetak Struk</span>
                </button>

                <button
                  type="button"
                  onClick={async () => {
                    const ok = await copyToClipboard(createdPassResult.code);
                    if (ok) showNotification(`Kode ${createdPassResult.code} disalin ke clipboard!`);
                    else showNotification(undefined, 'Gagal menyalin kode PASS ke clipboard.');
                  }}
                  className="flex-1 py-2 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold text-xs flex items-center justify-center gap-1.5 transition-all"
                >
                  <Copy className="w-3.5 h-3.5 text-amber-400" />
                  <span>Salin Kode</span>
                </button>

                <button
                  type="button"
                  onClick={onClose}
                  className="flex-1 py-2 px-3 rounded-xl bg-slate-700 hover:bg-slate-600 text-white font-bold text-xs transition-all"
                >
                  Tutup
                </button>
              </div>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};

export interface PassDetailModalProps {
  selectedPassDetail: AccessCodeItem | null;
  onClose: () => void;
  onRequestDelete: (pass: AccessCodeItem) => void;
  onRequestRevoke: (pass: AccessCodeItem) => void;
  onRequestExtend: (pass: AccessCodeItem) => void;
  onOpenReceipt: (pass: AccessCodeItem) => void;
  showNotification: ShowNotificationFn;
}

export const PassDetailModal: React.FC<PassDetailModalProps> = ({
  selectedPassDetail,
  onClose,
  onRequestDelete,
  onRequestRevoke,
  onRequestExtend,
  onOpenReceipt,
  showNotification,
}) => {
  return (
    <AnimatePresence>
      {selectedPassDetail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md overflow-y-auto">
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.95 }}
            className="w-full max-w-lg bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-7 shadow-2xl relative my-8"
          >
            <button
              onClick={onClose}
              className="absolute top-5 right-5 text-slate-400 hover:text-white p-1 rounded-xl hover:bg-slate-800"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="flex items-center gap-3 mb-4">
              <div className="w-11 h-11 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400">
                <Eye className="w-6 h-6" />
              </div>
              <div>
                <h3 className="text-base font-black text-white">Rincian Audit Kode Akses PASS</h3>
                <span className="font-mono text-xs font-bold text-amber-400">{selectedPassDetail.code}</span>
              </div>
            </div>

            {/* Status Header Banner */}
            <div className="p-4 rounded-2xl bg-slate-800/60 border border-slate-700/80 mb-5 flex items-center justify-between">
              <div>
                <span className="text-[10px] uppercase font-bold text-slate-400 block">Status Token:</span>
                <span
                  className={`text-sm font-black ${
                    selectedPassDetail.status === 'USED'
                      ? 'text-emerald-400'
                      : new Date(selectedPassDetail.expiresAt) < new Date()
                      ? 'text-rose-400'
                      : 'text-amber-400'
                  }`}
                >
                  {selectedPassDetail.status === 'USED'
                    ? '✅ Selesai Digunakan'
                    : new Date(selectedPassDetail.expiresAt) < new Date()
                    ? '❌ Sudah Kedaluwarsa'
                    : '⚡ Aktif & Siap Digunakan'}
                </span>
              </div>

              <div className="text-right">
                <span className="text-[10px] uppercase font-bold text-slate-400 block">Nominal Tagihan:</span>
                <span className="text-base font-black text-amber-400">
                  {formatRp(selectedPassDetail.amount)}
                </span>
              </div>
            </div>

            {/* Comprehensive Key-Value Audit Table */}
            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3 p-3 rounded-xl bg-slate-800/30">
                <div>
                  <span className="text-slate-400 block text-[10px] uppercase font-semibold">Waktu Dibuat:</span>
                  <strong className="text-white block mt-0.5">
                    {new Date(selectedPassDetail.createdAt).toLocaleDateString('id-ID', {
                      day: 'numeric',
                      month: 'long',
                      year: 'numeric',
                    })}
                  </strong>
                  <span className="text-[11px] text-slate-400 font-mono">
                    {new Date(selectedPassDetail.createdAt).toLocaleTimeString('id-ID')} WIB
                  </span>
                </div>

                <div>
                  <span className="text-slate-400 block text-[10px] uppercase font-semibold">Batas Kedaluwarsa:</span>
                  <strong className="text-white block mt-0.5">
                    {new Date(selectedPassDetail.expiresAt).toLocaleDateString('id-ID', {
                      day: 'numeric',
                      month: 'long',
                      year: 'numeric',
                    })}
                  </strong>
                  <span className="text-[11px] text-slate-400 font-mono">
                    {new Date(selectedPassDetail.expiresAt).toLocaleTimeString('id-ID')} WIB
                  </span>
                </div>
              </div>

              <div className="p-3 rounded-xl bg-slate-800/30 space-y-2">
                <div className="flex justify-between">
                  <span className="text-slate-400">Tipe PASS:</span>
                  <span className="font-bold text-white">
                    {selectedPassDetail.type === 'EXTRA_PRINT' ? 'Cetak Ekstra Add-On' : 'Sesi Foto Penuh'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Paket Terkait:</span>
                  <span className="font-bold text-emerald-400">
                    {selectedPassDetail.packageName || 'Sesi Foto'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Booth Penugasan:</span>
                  <span className="font-bold text-white">
                    {selectedPassDetail.kioskCode ? `[${selectedPassDetail.kioskCode}] ${selectedPassDetail.kioskName}` : 'Semua Booth Cabang'}
                  </span>
                </div>
              </div>

              <div className="p-3 rounded-xl bg-slate-800/30 space-y-2">
                <div className="flex justify-between">
                  <span className="text-slate-400">Kasir Penerbit:</span>
                  <span className="font-semibold text-white">
                    {selectedPassDetail.operatorName || selectedPassDetail.cashierName || 'Mitra / Kasir'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Catatan Khusus:</span>
                  <span className="font-medium text-slate-300 italic">
                    {selectedPassDetail.customerNote || 'Tidak ada catatan'}
                  </span>
                </div>
              </div>

              {/* Usage Audit details if USED */}
              {selectedPassDetail.status === 'USED' && (
                <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 space-y-2">
                  <span className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-400 block">
                    Informasi Penebusan Token:
                  </span>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Waktu Penebusan:</span>
                    <span className="font-bold text-white">
                      {selectedPassDetail.usedAt
                        ? new Date(selectedPassDetail.usedAt).toLocaleString('id-ID')
                        : '-'}
                    </span>
                  </div>
                  {selectedPassDetail.usedSessionId && (
                    <div className="flex justify-between">
                      <span className="text-slate-400">ID Sesi Foto:</span>
                      <span className="font-mono font-bold text-emerald-400">
                        #{selectedPassDetail.usedSessionId.slice(-8).toUpperCase()}
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Action Buttons */}
            <div className="mt-6 flex flex-wrap items-center justify-between gap-2.5 pt-4 border-t border-slate-800">
              <div className="flex items-center gap-2">
                {/* Delete button if NOT USED */}
                {selectedPassDetail.status !== 'USED' && (
                  <button
                    type="button"
                    onClick={() => onRequestDelete(selectedPassDetail)}
                    className="px-3.5 py-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/30 text-xs font-bold transition-all flex items-center gap-1.5"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Hapus</span>
                  </button>
                )}

                {/* Revoke button if ACTIVE and not EXPIRED */}
                {selectedPassDetail.status === 'ACTIVE' && new Date(selectedPassDetail.expiresAt) > new Date() && (
                  <button
                    type="button"
                    onClick={() => onRequestRevoke(selectedPassDetail)}
                    className="px-3.5 py-2 rounded-xl bg-amber-500/10 hover:bg-amber-500/20 text-amber-400 border border-amber-500/30 text-xs font-bold transition-all flex items-center gap-1.5"
                  >
                    <Ban className="w-3.5 h-3.5" />
                    <span>Batalkan</span>
                  </button>
                )}

                {/* Extend button if NOT USED */}
                {selectedPassDetail.status !== 'USED' && (
                  <button
                    type="button"
                    onClick={() => onRequestExtend(selectedPassDetail)}
                    className="px-3.5 py-2 rounded-xl bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 text-xs font-bold transition-all flex items-center gap-1.5"
                  >
                    <Clock className="w-3.5 h-3.5" />
                    <span>Perpanjang</span>
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 ml-auto">
                {/* WhatsApp to Operator (Without API) */}
                <button
                  type="button"
                  onClick={() => sharePassToOperator(selectedPassDetail)}
                  className="px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition-all flex items-center gap-1.5 shadow-md shadow-emerald-600/20"
                  title="Kirim Kode PASS ke WhatsApp Operator (Tanpa API)"
                >
                  <Smartphone className="w-3.5 h-3.5 text-emerald-200" />
                  <span>Kirim WA Operator</span>
                </button>

                {/* WhatsApp to Customer (Without API) */}
                <button
                  type="button"
                  onClick={() => sharePassToCustomer(selectedPassDetail)}
                  className="px-3 py-2 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-bold transition-all flex items-center gap-1.5 shadow-md shadow-teal-600/20"
                  title="Kirim Kode PASS ke WhatsApp Pelanggan (Tanpa API)"
                >
                  <Share2 className="w-3.5 h-3.5 text-teal-200" />
                  <span>Kirim WA Pelanggan</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const target = selectedPassDetail;
                    onClose();
                    onOpenReceipt(target);
                  }}
                  className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold transition-all flex items-center gap-1.5"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Cetak Struk</span>
                </button>

                <button
                  type="button"
                  onClick={async () => {
                    const ok = await copyToClipboard(selectedPassDetail.code);
                    if (ok) showNotification(`Kode ${selectedPassDetail.code} disalin ke clipboard!`);
                    else showNotification(undefined, 'Gagal menyalin kode PASS ke clipboard.');
                  }}
                  className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-xs font-bold transition-all flex items-center gap-1.5"
                >
                  <Copy className="w-3.5 h-3.5 text-amber-400" />
                  <span>Salin Kode</span>
                </button>

                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 rounded-xl bg-slate-700 hover:bg-slate-600 text-white text-xs font-bold transition-all"
                >
                  Tutup
                </button>
              </div>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};

export interface ThermalReceiptPassModalProps {
  receiptPassModalTarget: AccessCodeItem | null;
  partnerReceiptWidth: 58 | 80;
  setPartnerReceiptWidth: (w: 58 | 80) => void;
  partnerInfo: PartnerItem | null;
  onClose: () => void;
  showNotification: ShowNotificationFn;
}

export const ThermalReceiptPassModal: React.FC<ThermalReceiptPassModalProps> = ({
  receiptPassModalTarget,
  partnerReceiptWidth,
  setPartnerReceiptWidth,
  partnerInfo,
  onClose,
  showNotification,
}) => {
  const partnerReceiptPrintRef = useRef<HTMLDivElement | null>(null);

  return (
    <AnimatePresence>
      {receiptPassModalTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.95 }}
            className="w-full max-w-sm p-6 rounded-3xl bg-slate-900 border border-slate-700 shadow-2xl text-left"
          >
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <Receipt className="w-5 h-5 text-emerald-400" />
                <h3 className="text-sm font-bold text-white">Cetak Struk Thermal PASS</h3>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="p-1 rounded-lg text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-1 p-1 mb-3 rounded-xl bg-slate-800/80 border border-slate-700">
              <button
                type="button"
                onClick={() => setPartnerReceiptWidth(58)}
                className={`py-1 text-center text-[11px] font-bold rounded-lg transition ${
                  partnerReceiptWidth === 58
                    ? 'bg-emerald-500 text-slate-950 shadow-sm'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Lebar 58mm (Mini)
              </button>
              <button
                type="button"
                onClick={() => setPartnerReceiptWidth(80)}
                className={`py-1 text-center text-[11px] font-bold rounded-lg transition ${
                  partnerReceiptWidth === 80
                    ? 'bg-emerald-500 text-slate-950 shadow-sm'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Lebar 80mm (POS Kasir)
              </button>
            </div>

            <div className="max-h-[60vh] overflow-y-auto py-1">
              <ThermalReceiptDocument
                ref={partnerReceiptPrintRef}
                paperWidth={partnerReceiptWidth}
                config={(partnerInfo as any)?.receiptConfig}
                store={{
                  header: (partnerInfo as any)?.receiptHeader || 'MINJA PHOTOBOOTH',
                  branchName: partnerInfo?.name || 'Mitra Resmi Minja',
                  address: (partnerInfo as any)?.receiptAddress,
                  phone: (partnerInfo as any)?.phone,
                  social: (partnerInfo as any)?.receiptSocial,
                  footer:
                    (partnerInfo as any)?.receiptFooter ||
                    'Terima kasih atas kunjungan Anda! Simpan struk ini sebagai bukti pembayaran.',
                  policy: (partnerInfo as any)?.receiptPolicy,
                }}
                transaction={{
                  orderLabel: 'NO. TIKET:',
                  ticketCode: receiptPassModalTarget.code,
                  createdAtText: new Date(receiptPassModalTarget.createdAt).toLocaleString('id-ID'),
                  cashierName:
                    receiptPassModalTarget.operatorName ||
                    receiptPassModalTarget.cashierName ||
                    partnerInfo?.name ||
                    'Mitra',
                  kioskLabel: receiptPassModalTarget.kioskCode
                    ? `[${receiptPassModalTarget.kioskCode}] ${receiptPassModalTarget.kioskName || 'Booth'}`
                    : 'Semua Booth Cabang',
                  note: receiptPassModalTarget.customerNote,
                  items: [
                    {
                      label:
                        receiptPassModalTarget.type === 'EXTRA_PRINT'
                          ? `Tambah Cetak (${receiptPassModalTarget.extraPrints || 1} lbr)`
                          : `Sesi Foto (${receiptPassModalTarget.packageName || 'Tunai Kasir'})`,
                      amountText: formatRp(receiptPassModalTarget.amount),
                      tone: 'primary',
                    },
                  ],
                  totalText: formatRp(receiptPassModalTarget.amount),
                  paymentMethodText: 'TUNAI (KASIR)',
                  passCode: receiptPassModalTarget.code,
                  passValidityText: formatPassValidityLabel(
                    receiptPassModalTarget.createdAt,
                    receiptPassModalTarget.expiresAt
                  ),
                  qrValue: receiptPassModalTarget.code,
                }}
              />
            </div>

            <div className="flex flex-wrap items-center gap-2 mt-4">
              <button
                type="button"
                onClick={onClose}
                className="flex-1 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold transition"
              >
                Tutup
              </button>
              <button
                type="button"
                onClick={() => sharePassToCustomer(receiptPassModalTarget)}
                className="flex-1 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-bold transition flex items-center justify-center gap-1.5"
              >
                <Share2 className="w-4 h-4" />
                <span>Kirim WA</span>
              </button>
              <button
                type="button"
                onClick={async () => {
                  const res = await printThermalReceiptElement(
                    partnerReceiptPrintRef.current,
                    partnerReceiptWidth,
                    `Struk-${receiptPassModalTarget.code}`
                  );
                  if (!res.ok && res.error) {
                    showNotification(undefined, res.error);
                  }
                }}
                className="flex-1 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold transition flex items-center justify-center gap-1.5 shadow-md shadow-amber-500/20"
              >
                <Printer className="w-4 h-4" />
                <span>Cetak Struk</span>
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};
