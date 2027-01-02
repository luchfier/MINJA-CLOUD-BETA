// frontend/src/pages/operator/components/OperatorShellModals.tsx
// Shell-level modals shared across tabs & header: Thermal Receipt Preview/Print & Manual Paper Adjustment

import React, { useState, useRef, useCallback, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Receipt, X, Smartphone, Printer, PackagePlus, Loader2 } from 'lucide-react';
import { cloudApi } from '../../../services/cloudApi';
import type { AccessCodeItem } from '../../../types/api';
import { ThermalReceiptDocument } from '../../../components/common/ThermalReceiptDocument';
import { printThermalReceiptElement, formatPassValidityLabel } from '../../../utils/thermalPrint';
import {
  formatRupiah,
  sharePassToCustomer,
  type OperatorStatusMessage,
  type ReceiptWidthOption,
} from '../utils/operatorHelpers';

export interface OperatorShellModalsProps {
  operatorToken: string | null;
  operatorInfo: any;
  kioskStatus: any;
  selectedKioskId: string;
  receiptWidth: ReceiptWidthOption;
  setReceiptWidth: (width: ReceiptWidthOption) => void;
  receiptPassData: AccessCodeItem | null;
  pendingAutoPrintRef: React.MutableRefObject<boolean>;
  onCloseReceipt: () => void;
  showPaperModal: boolean;
  initialPaperInput: string;
  paperRollCapacity: number;
  onClosePaperModal: () => void;
  onStatusMessage: (msg: OperatorStatusMessage | null) => void;
  onRefreshData: (silent?: boolean, force?: boolean) => void;
}

export const OperatorShellModals: React.FC<OperatorShellModalsProps> = ({
  operatorToken,
  operatorInfo,
  kioskStatus,
  selectedKioskId,
  receiptWidth,
  setReceiptWidth,
  receiptPassData,
  pendingAutoPrintRef,
  onCloseReceipt,
  showPaperModal,
  initialPaperInput,
  paperRollCapacity,
  onClosePaperModal,
  onStatusMessage,
  onRefreshData,
}) => {
  const receiptPrintRef = useRef<HTMLDivElement | null>(null);
  const [manualPaperInput, setManualPaperInput] = useState(initialPaperInput);
  const [isUpdatingPaper, setIsUpdatingPaper] = useState(false);

  // Sync manualPaperInput ONLY when the modal opens with a fresh seed (never clobber while typing)
  useEffect(() => {
    if (showPaperModal) {
      setManualPaperInput(initialPaperInput);
    }
  }, [showPaperModal, initialPaperInput]);

  // Escape key handler preserving original priority (Paper modal -> Receipt modal)
  useEffect(() => {
    if (!showPaperModal && !receiptPassData) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (showPaperModal && !isUpdatingPaper) {
        onClosePaperModal();
      } else if (receiptPassData) {
        onCloseReceipt();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showPaperModal, isUpdatingPaper, receiptPassData, onClosePaperModal, onCloseReceipt]);

  const triggerBrowserPrint = useCallback(async () => {
    const widthMm = receiptWidth === '80mm' ? 80 : 58;
    const res = await printThermalReceiptElement(
      receiptPrintRef.current,
      widthMm,
      `Struk-${receiptPassData?.code || 'PASS'}`
    );
    if (!res.ok && res.error) {
      onStatusMessage({ type: 'error', text: res.error });
    }
  }, [receiptWidth, receiptPassData?.code, onStatusMessage]);

  useEffect(() => {
    if (!receiptPassData || !pendingAutoPrintRef.current) return;
    const timer = window.setTimeout(() => {
      if (pendingAutoPrintRef.current && receiptPrintRef.current) {
        pendingAutoPrintRef.current = false;
        void triggerBrowserPrint();
      }
    }, 150);
    return () => window.clearTimeout(timer);
  }, [receiptPassData, pendingAutoPrintRef, triggerBrowserPrint]);

  const handleUpdatePaper = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!operatorToken) return;
    const rawCount = parseInt(manualPaperInput, 10);
    if (Number.isNaN(rawCount) || rawCount < 0 || rawCount > 2000) {
      onStatusMessage({
        type: 'error',
        text: 'Jumlah sisa kertas harus antara 0 hingga 2000 lembar.',
      });
      return;
    }
    const count = Math.max(0, Math.min(2000, rawCount));
    setIsUpdatingPaper(true);
    try {
      const res = await cloudApi.updateOperatorPaper(
        operatorToken,
        count,
        kioskStatus?.canSwitchBooth && selectedKioskId ? selectedKioskId : undefined
      );
      if (res.success) {
        onStatusMessage({
          type: 'success',
          text: `Jumlah sisa kertas berhasil diperbarui menjadi ${count} lembar!`,
        });
        onClosePaperModal();
        onRefreshData(true, false);
      } else {
        onStatusMessage({
          type: 'error',
          text: res.error.message || 'Gagal memperbarui data kertas.',
        });
      }
    } catch (err: any) {
      onStatusMessage({
        type: 'error',
        text: err?.message || 'Gagal memperbarui data kertas.',
      });
    } finally {
      setIsUpdatingPaper(false);
    }
  };

  return (
    <>
      {/* MODAL: CETAK STRUK THERMAL KASIR (58mm / 80mm) */}
      <AnimatePresence>
        {receiptPassData && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="w-full max-w-sm p-6 rounded-3xl bg-[#0E131F] border border-white/15 shadow-2xl text-left"
            >
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2">
                  <Receipt className="w-5 h-5 text-amber-400" />
                  <h3 className="text-sm font-bold text-white">Struk Kasir Thermal</h3>
                </div>
                <button
                  onClick={onCloseReceipt}
                  className="p-1 rounded-lg text-slate-400 hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Paper Width Switcher */}
              <div className="grid grid-cols-2 gap-1 p-1 mb-3 rounded-xl bg-white/[0.04] border border-white/10">
                <button
                  type="button"
                  onClick={() => setReceiptWidth('58mm')}
                  className={`py-1 text-center text-[11px] font-bold rounded-lg transition ${receiptWidth === '58mm'
                    ? 'bg-amber-500 text-slate-950 shadow-sm'
                    : 'text-slate-400 hover:text-white'
                    }`}
                >
                  Lebar 58mm (Mini)
                </button>
                <button
                  type="button"
                  onClick={() => setReceiptWidth('80mm')}
                  className={`py-1 text-center text-[11px] font-bold rounded-lg transition ${receiptWidth === '80mm'
                    ? 'bg-amber-500 text-slate-950 shadow-sm'
                    : 'text-slate-400 hover:text-white'
                    }`}
                >
                  Lebar 80mm (POS Kasir)
                </button>
              </div>

              {/* Printable Receipt Paper Preview */}
              <div className="max-h-[60vh] overflow-y-auto py-1">
                <ThermalReceiptDocument
                  ref={receiptPrintRef}
                  paperWidth={receiptWidth === '80mm' ? 80 : 58}
                  config={kioskStatus?.receiptConfig}
                  store={{
                    header:
                      kioskStatus?.receiptConfig?.header ||
                      kioskStatus?.partnerReceiptHeader ||
                      kioskStatus?.receiptHeader ||
                      operatorInfo?.receiptHeader ||
                      'MINJA PHOTOBOOTH',
                    branchName: `[${receiptPassData.kioskCode || kioskStatus?.code || 'BOOTH-1'}] ${receiptPassData.kioskName || kioskStatus?.name || 'Kiosk'}`,
                    address: kioskStatus?.receiptAddress || kioskStatus?.receiptConfig?.address,
                    phone: kioskStatus?.partnerPhone || kioskStatus?.receiptConfig?.phone,
                    social: kioskStatus?.receiptSocial || kioskStatus?.receiptConfig?.social,
                    footer:
                      kioskStatus?.receiptConfig?.footer ||
                      kioskStatus?.partnerReceiptFooter ||
                      kioskStatus?.receiptFooter ||
                      operatorInfo?.receiptFooter ||
                      'Terima kasih atas kunjungan Anda! Simpan struk ini sebagai bukti pembayaran.',
                    policy: kioskStatus?.receiptPolicy || kioskStatus?.receiptConfig?.policy,
                  }}
                  transaction={{
                    orderLabel: 'NO. TIKET:',
                    ticketCode: receiptPassData.code,
                    createdAtText: new Date(receiptPassData.createdAt).toLocaleString('id-ID'),
                    cashierName: operatorInfo?.name || receiptPassData.cashierName || 'Petugas',
                    kioskLabel: `[${receiptPassData.kioskCode || kioskStatus?.code || 'BOOTH-1'}] ${receiptPassData.kioskName || kioskStatus?.name || 'Kiosk'}`,
                    note: receiptPassData.customerNote,
                    items: [
                      {
                        label:
                          receiptPassData.type === 'EXTRA_PRINT'
                            ? `Tambah Cetak (${receiptPassData.extraPrints || 1} lbr)`
                            : `Sesi Foto (${receiptPassData.packageName || 'Tunai Kasir'})`,
                        amountText: formatRupiah(receiptPassData.amount),
                        tone: 'primary',
                      },
                    ],
                    totalText: formatRupiah(receiptPassData.amount),
                    paymentMethodText: 'TUNAI (KASIR)',
                    passCode: receiptPassData.code,
                    passValidityText: formatPassValidityLabel(
                      receiptPassData.createdAt,
                      receiptPassData.expiresAt
                    ),
                    qrValue: receiptPassData.code,
                  }}
                />
              </div>

              {/* Action Buttons */}
              <div className="flex flex-wrap items-center gap-2 mt-4">
                <button
                  type="button"
                  onClick={onCloseReceipt}
                  className="flex-1 py-2.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] text-slate-300 text-xs font-semibold transition"
                >
                  Tutup
                </button>
                <button
                  type="button"
                  onClick={() => sharePassToCustomer(receiptPassData, kioskStatus, operatorInfo)}
                  className="flex-1 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition flex items-center justify-center gap-1.5 shadow-md shadow-emerald-600/20"
                  title="Kirim detail kode PASS ke WhatsApp Pelanggan (Tanpa API)"
                >
                  <Smartphone className="w-4 h-4 text-emerald-200" />
                  <span>Kirim WA</span>
                </button>
                <button
                  type="button"
                  onClick={triggerBrowserPrint}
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

      {/* MODAL: MANUAL PAPER COUNT ADJUSTMENT */}
      <AnimatePresence>
        {showPaperModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="w-full max-w-sm p-6 rounded-3xl bg-[#0E131F] border border-white/15 shadow-2xl text-left"
            >
              <div className="w-10 h-10 rounded-xl bg-sky-500/20 text-sky-400 flex items-center justify-center mb-3">
                <Printer className="w-5 h-5" />
              </div>
              <h3 className="text-base font-bold text-white mb-1">Update Sisa Kertas Fisik</h3>
              <p className="text-xs text-slate-400 mb-4">
                Ketik jumlah lembar kertas nyata yang saat ini ada di baki printer booth.
              </p>

              <form onSubmit={handleUpdatePaper} className="space-y-4">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-semibold text-slate-300">
                      Sisa Lembar Kertas Saat Ini
                    </label>
                    <button
                      type="button"
                      onClick={() => setManualPaperInput(String(paperRollCapacity))}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30 text-[11px] font-bold transition"
                    >
                      <PackagePlus className="w-3 h-3" />
                      <span>Isi Penuh Roll ({paperRollCapacity} lbr)</span>
                    </button>
                  </div>
                  <input
                    type="number"
                    min={0}
                    max={2000}
                    required
                    value={manualPaperInput}
                    onChange={(e) => setManualPaperInput(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-white/[0.06] border border-white/10 text-white font-mono text-sm focus:outline-none focus:border-sky-400 transition"
                  />
                  <p className="text-[11px] text-slate-500 mt-1">
                    Sistem akan otomatis mengurangi hitungan ini setiap ada sesi foto tercetak.
                  </p>
                </div>

                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={onClosePaperModal}
                    className="flex-1 py-2.5 rounded-xl bg-white/[0.06] text-slate-300 text-xs font-semibold"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    disabled={isUpdatingPaper}
                    className="flex-1 py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-bold transition disabled:opacity-50 flex items-center justify-center gap-1.5"
                  >
                    {isUpdatingPaper ? <Loader2 className="w-4 h-4 animate-spin" /> : <span>Simpan Jumlah</span>}
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </>
  );
};
