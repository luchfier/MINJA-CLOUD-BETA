// frontend/src/pages/operator/components/ShiftClosingModal.tsx
// Modal: Laporan Tutup Shift Thermal (58mm / 80mm) dengan cetak struk kasir monokrom

import React, { useRef, useCallback, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { ClipboardCheck, X, Printer } from 'lucide-react';
import { printThermalReceiptElement } from '../../../utils/thermalPrint';
import {
  formatRupiah,
  formatWibDateTime,
  getWibDateKey,
  type OperatorShiftMetrics,
  type OperatorStatusMessage,
  type ReceiptWidthOption,
} from '../utils/operatorHelpers';

export interface ShiftClosingModalProps {
  isOpen: boolean;
  onClose: () => void;
  receiptWidth: ReceiptWidthOption;
  setReceiptWidth: (width: ReceiptWidthOption) => void;
  kioskStatus: any;
  operatorInfo: any;
  shiftMetrics: OperatorShiftMetrics;
  paperRemaining: number;
  paperRollCapacity: number;
  onStatusMessage: (msg: OperatorStatusMessage | null) => void;
}

export const ShiftClosingModal: React.FC<ShiftClosingModalProps> = ({
  isOpen,
  onClose,
  receiptWidth,
  setReceiptWidth,
  kioskStatus,
  operatorInfo,
  shiftMetrics,
  paperRemaining,
  paperRollCapacity,
  onStatusMessage,
}) => {
  const closingShiftPrintRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const triggerClosingShiftPrint = useCallback(async () => {
    const widthMm = receiptWidth === '80mm' ? 80 : 58;
    const todayKey = getWibDateKey(new Date()) || 'HARI-INI';
    const res = await printThermalReceiptElement(
      closingShiftPrintRef.current,
      widthMm,
      `Tutup-Shift-${operatorInfo?.username || 'Kasir'}-${todayKey}`
    );
    if (!res.ok && res.error) {
      onStatusMessage({ type: 'error', text: res.error });
    }
  }, [receiptWidth, operatorInfo?.username, onStatusMessage]);

  const {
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
  } = shiftMetrics;

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.95 }}
            className="w-full max-w-sm p-6 rounded-3xl bg-[#0E131F] border border-emerald-500/30 shadow-2xl text-left"
          >
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <ClipboardCheck className="w-5 h-5 text-emerald-400" />
                <h3 className="text-sm font-bold text-white">Struk Tutup Shift Kasir</h3>
              </div>
              <button
                onClick={onClose}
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
                  ? 'bg-emerald-500 text-slate-950 shadow-sm'
                  : 'text-slate-400 hover:text-white'
                  }`}
              >
                Lebar 58mm
              </button>
              <button
                type="button"
                onClick={() => setReceiptWidth('80mm')}
                className={`py-1 text-center text-[11px] font-bold rounded-lg transition ${receiptWidth === '80mm'
                  ? 'bg-emerald-500 text-slate-950 shadow-sm'
                  : 'text-slate-400 hover:text-white'
                  }`}
              >
                Lebar 80mm
              </button>
            </div>

            {/* Printable Monochrome Closing Shift Thermal Slip */}
            <div className="max-h-[58vh] overflow-y-auto py-1 flex justify-center">
              <div
                ref={closingShiftPrintRef}
                style={{
                  width: receiptWidth === '80mm' ? '72mm' : '48mm',
                  backgroundColor: '#ffffff',
                  color: '#000000',
                  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
                  fontSize: receiptWidth === '80mm' ? '11px' : '10px',
                  lineHeight: 1.4,
                  padding: '10px 8px',
                }}
                className="rounded-xl shadow-lg"
              >
                <div style={{ textAlign: 'center', borderBottom: '1px dashed #000', paddingBottom: '6px', marginBottom: '6px' }}>
                  <div style={{ fontWeight: 900, fontSize: receiptWidth === '80mm' ? '13px' : '11px', letterSpacing: '0.5px' }}>
                    {kioskStatus?.receiptConfig?.header ||
                      kioskStatus?.partnerReceiptHeader ||
                      kioskStatus?.receiptHeader ||
                      operatorInfo?.receiptHeader ||
                      'MINJA PHOTOBOOTH'}
                  </div>
                  <div style={{ fontWeight: 700, marginTop: '2px' }}>LAPORAN TUTUP SHIFT KASIR</div>
                  <div>[{kioskStatus?.code || 'BOOTH'}] {kioskStatus?.name || 'Kiosk'}</div>
                </div>

                <div style={{ borderBottom: '1px dashed #000', paddingBottom: '6px', marginBottom: '6px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>Tanggal:</span>
                    <span style={{ fontWeight: 700 }}>{getWibDateKey(new Date())}</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>Cetak:</span>
                    <span>{formatWibDateTime(new Date().toISOString())} WIB</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>Kasir:</span>
                    <span style={{ fontWeight: 700 }}>{operatorInfo?.name || 'Petugas'}</span>
                  </div>
                </div>

                <div style={{ borderBottom: '1px dashed #000', paddingBottom: '6px', marginBottom: '6px' }}>
                  <div style={{ fontWeight: 800, marginBottom: '3px' }}>REKAP TIKET SHIFT HARI INI</div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>Total PASS Sah:</span>
                    <span style={{ fontWeight: 700 }}>{shiftTotalPasses} tiket</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>- Selesai Foto:</span>
                    <span>{shiftUsedPasses}</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>- Masih Aktif:</span>
                    <span>{shiftActivePasses}</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>- Kadaluarsa:</span>
                    <span>{shiftExpiredPasses}</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>Cetak Ekstra:</span>
                    <span>{shiftExtraPrintsCount} lbr</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>Dibatalkan (Revoke):</span>
                    <span>{shiftRevokedPasses} ({formatRupiah(shiftRevokedAmount)})</span>
                  </div>
                </div>

                <div style={{ borderBottom: '1px dashed #000', paddingBottom: '6px', marginBottom: '6px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>Tunai Sesi Foto:</span>
                    <span>{formatRupiah(sessionCashToday)}</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>Tunai Cetak Ekstra:</span>
                    <span>{formatRupiah(extraPrintCashToday)}</span>
                  </div>
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      fontWeight: 900,
                      fontSize: receiptWidth === '80mm' ? '13px' : '11px',
                      borderTop: '1px solid #000',
                      borderBottom: '1px solid #000',
                      padding: '4px 0',
                      marginTop: '4px',
                    }}
                  >
                    <span>SETORAN TUNAI:</span>
                    <span>{formatRupiah(shiftCashTotal)}</span>
                  </div>
                </div>

                {kioskStatus?.paperTrackingEnabled && (
                  <div style={{ borderBottom: '1px dashed #000', paddingBottom: '6px', marginBottom: '6px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span>Sisa Kertas Booth:</span>
                      <span style={{ fontWeight: 700 }}>{paperRemaining} / {paperRollCapacity} lbr</span>
                    </div>
                  </div>
                )}

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', textAlign: 'center', marginTop: '10px' }}>
                  <div>
                    <div>Diserahkan,</div>
                    <div style={{ height: '28px' }} />
                    <div style={{ borderTop: '1px solid #000', paddingTop: '2px', fontWeight: 700 }}>
                      {operatorInfo?.name || 'Kasir'}
                    </div>
                  </div>
                  <div>
                    <div>Diterima,</div>
                    <div style={{ height: '28px' }} />
                    <div style={{ borderTop: '1px solid #000', paddingTop: '2px', fontWeight: 700 }}>
                      Mitra / PIC
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 mt-4">
              <button
                type="button"
                onClick={onClose}
                className="flex-1 py-2.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] text-slate-300 text-xs font-semibold transition"
              >
                Tutup
              </button>
              <button
                type="button"
                onClick={triggerClosingShiftPrint}
                className="flex-1 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-bold transition flex items-center justify-center gap-1.5 shadow-md shadow-emerald-500/20"
              >
                <Printer className="w-4 h-4" />
                <span>Cetak Tutup Shift</span>
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};
