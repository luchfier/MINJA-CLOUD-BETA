// frontend/src/pages/operator/tabs/PassGeneratorTab.tsx
// Tab 1: Dual-Mode Generate PASS Tunai (Sesi Foto Baru vs Tambah Lembar Cetak Ekstra) + Kalkulator Kembalian + Result Card

import React, { useState, useMemo } from 'react';
import {
  Printer,
  KeyRound,
  Receipt,
  CheckCircle2,
  Loader2,
  Copy,
  Clock,
  Check,
  PlusCircle,
  Sparkles,
  Smartphone,
  Calculator,
  Minus,
  Plus,
} from 'lucide-react';
import { cloudApi } from '../../../services/cloudApi';
import { copyToClipboard } from '../../../utils/clipboard';
import type { AccessCodeItem } from '../../../types/api';
import { formatPassValidityLabel } from '../../../utils/thermalPrint';
import {
  formatRupiah,
  sharePassToCustomer,
  type OperatorStatusMessage,
  type PassValidityMinutes,
} from '../utils/operatorHelpers';

export interface PassGeneratorTabProps {
  operatorToken: string | null;
  operatorInfo: any;
  kioskStatus: any;
  selectedKioskId: string;
  paperRemaining: number;
  generatedPassResult: any | null;
  onPassGenerated: (passData: any, autoPrint: boolean) => void;
  onOpenReceipt: (passItem: AccessCodeItem) => void;
  onStatusMessage: (msg: OperatorStatusMessage | null) => void;
  onRefreshData: (silent?: boolean, force?: boolean) => void;
}

export const PassGeneratorTab: React.FC<PassGeneratorTabProps> = ({
  operatorToken,
  operatorInfo,
  kioskStatus,
  selectedKioskId,
  paperRemaining,
  generatedPassResult,
  onPassGenerated,
  onOpenReceipt,
  onStatusMessage,
  onRefreshData,
}) => {
  const [passType, setPassType] = useState<'SESSION' | 'EXTRA_PRINT'>('SESSION');
  const [passAmount, setPassAmount] = useState('35000');
  const [extraPrints, setExtraPrints] = useState(1);
  const [passNote, setPassNote] = useState('');
  const [passValidityMinutes, setPassValidityMinutes] = useState<PassValidityMinutes>(1440);
  const [cashReceived, setCashReceived] = useState('');
  const [isGeneratingPass, setIsGeneratingPass] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);

  // Auto-Print Preference
  const [autoPrintOnGenerate, setAutoPrintOnGenerate] = useState<boolean>(() => {
    return localStorage.getItem('minja_operator_autoprint') === 'true';
  });

  const toggleAutoPrint = (val: boolean) => {
    setAutoPrintOnGenerate(val);
    localStorage.setItem('minja_operator_autoprint', String(val));
  };

  const numericPassAmount = useMemo(() => {
    const parsed = parseInt(passAmount, 10);
    return Number.isNaN(parsed) ? 0 : Math.max(0, parsed);
  }, [passAmount]);

  const cashChange = useMemo(() => {
    if (!cashReceived.trim()) return null;
    const received = parseInt(cashReceived, 10);
    if (Number.isNaN(received) || received < 0) return null;
    return received - numericPassAmount;
  }, [cashReceived, numericPassAmount]);

  const handleExtraPrintsChange = (prints: number) => {
    const clamped = Math.max(1, Math.min(10, prints));
    setExtraPrints(clamped);
    const calculatedPrice = clamped * 15000;
    setPassAmount(String(calculatedPrice));
    setCashReceived('');
  };

  const handleGeneratePass = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!operatorToken) return;
    if (kioskStatus?.isLocked) {
      const proceed = window.confirm(
        `Booth sedang DIKUNCI (${kioskStatus.lockReason || 'Maintenance'}). Pelanggan mungkin tidak bisa langsung foto. Tetap terbitkan kode PASS?`
      );
      if (!proceed) return;
    }

    const parsedRaw = passAmount.trim() === '' ? NaN : parseInt(passAmount, 10);
    if (!Number.isNaN(parsedRaw) && parsedRaw < 0) {
      onStatusMessage({ type: 'error', text: 'Nominal tunai tidak boleh bernilai negatif.' });
      return;
    }
    if (!Number.isNaN(parsedRaw) && parsedRaw > 10_000_000) {
      onStatusMessage({ type: 'error', text: 'Nominal tunai maksimal Rp 10.000.000 per tiket.' });
      return;
    }
    const finalAmount = Number.isNaN(parsedRaw)
      ? passType === 'SESSION'
        ? 35000
        : extraPrints * 15000
      : Math.max(0, parsedRaw);

    if (finalAmount === 0 && passNote.trim().length < 5) {
      onStatusMessage({
        type: 'error',
        text: 'Tiket gratis / komplimen (Rp 0) wajib menyertakan alasan di kolom catatan (minimal 5 karakter).',
      });
      return;
    }

    setIsGeneratingPass(true);
    try {
      const res = await cloudApi.operatorGeneratePass(operatorToken, {
        amount: finalAmount,
        type: passType,
        extraPrints: passType === 'EXTRA_PRINT' ? extraPrints : 0,
        customerNote: passNote.trim() || undefined,
        expiresInMinutes: passValidityMinutes,
        kioskId: kioskStatus?.canSwitchBooth && selectedKioskId ? selectedKioskId : undefined,
      });

      if (res.success) {
        setPassNote('');
        setCashReceived('');
        onStatusMessage({
          type: 'success',
          text: `Kode akses tunai ${res.data.code} berhasil digenerate!`,
        });
        onRefreshData(true, true);
        onPassGenerated(res.data, autoPrintOnGenerate);
      } else {
        onStatusMessage({
          type: 'error',
          text: res.error.message || 'Gagal membuat kode akses.',
        });
      }
    } catch (err: any) {
      onStatusMessage({
        type: 'error',
        text: err?.message || 'Terjadi kesalahan sistem.',
      });
    } finally {
      setIsGeneratingPass(false);
    }
  };

  const handleCopyPass = async (code: string) => {
    const ok = await copyToClipboard(code);
    if (ok) {
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2500);
    }
  };

  return (
    <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
      {/* Form Column */}
      <div className="md:col-span-2 p-6 rounded-3xl bg-white/[0.04] border border-white/10 backdrop-blur-2xl shadow-xl space-y-5">
        <div>
          <div className="flex items-center gap-2.5 mb-1.5">
            <div className="w-10 h-10 rounded-xl bg-amber-500/20 text-amber-300 flex items-center justify-center font-bold">
              <KeyRound className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-white">Generate Kode Sesi Tunai (PASS)</h2>
              <p className="text-xs text-slate-400">Pilih tipe sesi tunai yang diinginkan pelanggan</p>
            </div>
          </div>
        </div>

        {/* Segmented Control: [Sesi Foto Baru] vs [Tambah Lembar Cetak Ekstra] */}
        <div className="grid grid-cols-2 p-1 rounded-2xl bg-slate-950/60 border border-white/10">
          <button
            type="button"
            onClick={() => {
              setPassType('SESSION');
              if (!passAmount || passAmount === String(extraPrints * 15000)) {
                setPassAmount('35000');
              }
            }}
            className={`py-2.5 px-3 rounded-xl text-xs font-bold transition flex items-center justify-center gap-2 ${passType === 'SESSION'
              ? 'bg-amber-500 text-slate-950 shadow-md shadow-amber-500/20'
              : 'text-slate-400 hover:text-white'
              }`}
          >
            <Sparkles className="w-4 h-4" />
            <span>Sesi Foto Baru</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setPassType('EXTRA_PRINT');
              setPassAmount(String(extraPrints * 15000));
            }}
            className={`py-2.5 px-3 rounded-xl text-xs font-bold transition flex items-center justify-center gap-2 ${passType === 'EXTRA_PRINT'
              ? 'bg-amber-500 text-slate-950 shadow-md shadow-amber-500/20'
              : 'text-slate-400 hover:text-white'
              }`}
          >
            <Printer className="w-4 h-4" />
            <span>Tambah Lembar Cetak</span>
          </button>
        </div>

        <form onSubmit={handleGeneratePass} className="space-y-4">
          {/* Tipe: Sesi Foto Baru — Preset nominal cepat (paket tetap dipilih langsung di layar kiosk) */}
          {passType === 'SESSION' && (
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-2">
                Preset Nominal Tunai (Opsional — bisa ubah bebas di bawah)
              </label>
              <div className="grid grid-cols-3 gap-2.5">
                {[25000, 35000, 50000].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setPassAmount(String(preset))}
                    className={`p-3 rounded-2xl border cursor-pointer transition text-center ${Number(passAmount) === preset
                      ? 'bg-amber-500/15 border-amber-500 text-white shadow-glow-primary/10'
                      : 'bg-white/[0.03] border-white/10 text-slate-300 hover:border-white/20'
                      }`}
                  >
                    <span className="text-xs font-black font-mono text-amber-300 block">
                      {formatRupiah(preset)}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Tipe: Tambah Lembar Cetak Ekstra */}
          {passType === 'EXTRA_PRINT' && (
            <div className="space-y-2.5">
              <label className="block text-xs font-semibold text-slate-300">
                Pilih Jumlah Lembar Cetak Tambahan (1–10 Lembar)
              </label>
              <div className="grid grid-cols-3 gap-2.5">
                {[1, 2, 3].map((num) => (
                  <div
                    key={num}
                    onClick={() => handleExtraPrintsChange(num)}
                    className={`p-3 rounded-2xl border cursor-pointer transition text-center ${extraPrints === num
                      ? 'bg-amber-500/15 border-amber-500 text-white shadow-glow-primary/10'
                      : 'bg-white/[0.03] border-white/10 text-slate-300 hover:border-white/20'
                      }`}
                  >
                    <span className="text-base font-black font-mono block">{num} Lembar</span>
                    <span className="text-xs font-bold font-mono text-amber-300 mt-1 block">
                      {formatRupiah(num * 15000)}
                    </span>
                  </div>
                ))}
              </div>
              <div className="flex items-center justify-between px-3.5 py-2 rounded-xl bg-white/[0.03] border border-white/10 text-xs">
                <span className="text-slate-400">Butuh lebih dari 3 lembar?</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleExtraPrintsChange(extraPrints - 1)}
                    disabled={extraPrints <= 1}
                    className="w-7 h-7 rounded-lg bg-white/[0.08] hover:bg-white/[0.15] disabled:opacity-40 flex items-center justify-center text-white transition"
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </button>
                  <span className="font-mono font-bold text-amber-300 w-16 text-center">
                    {extraPrints} lbr
                  </span>
                  <button
                    type="button"
                    onClick={() => handleExtraPrintsChange(extraPrints + 1)}
                    disabled={extraPrints >= 10}
                    className="w-7 h-7 rounded-lg bg-white/[0.08] hover:bg-white/[0.15] disabled:opacity-40 flex items-center justify-center text-white transition"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Nominal Input & Catatan Kasir */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                Nominal Harga / Tagihan (Rp)
              </label>
              <input
                type="number"
                min={0}
                required
                value={passAmount}
                onChange={(e) => setPassAmount(e.target.value)}
                className="w-full px-4 py-2.5 rounded-xl bg-white/[0.06] border border-white/10 text-white font-mono text-sm focus:outline-none focus:border-amber-400 transition"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                Catatan Kasir / Meja (Opsional)
              </label>
              <input
                type="text"
                placeholder="Contoh: Meja 4 / Baju Biru"
                value={passNote}
                onChange={(e) => setPassNote(e.target.value)}
                className="w-full px-4 py-2.5 rounded-xl bg-white/[0.06] border border-white/10 text-white text-xs focus:outline-none focus:border-amber-400 transition"
              />
            </div>
          </div>

          {/* Masa Berlaku PASS + Kalkulator Kembalian Tunai */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="p-3 rounded-2xl bg-white/[0.03] border border-white/10 space-y-2">
              <div className="flex items-center justify-between text-[11px] text-slate-400">
                <span className="font-semibold text-slate-300 flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-amber-400" />
                  Masa Berlaku Kode
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {([
                  { mins: 60 as const, label: '1 Jam' },
                  { mins: 360 as const, label: '6 Jam' },
                  { mins: 1440 as const, label: '24 Jam' },
                ]).map((opt) => (
                  <button
                    key={opt.mins}
                    type="button"
                    onClick={() => setPassValidityMinutes(opt.mins)}
                    className={`py-1.5 rounded-xl text-[11px] font-bold transition ${passValidityMinutes === opt.mins
                      ? 'bg-amber-500 text-slate-950 shadow-sm'
                      : 'bg-white/[0.05] text-slate-300 hover:bg-white/[0.1]'
                      }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="p-3 rounded-2xl bg-white/[0.03] border border-white/10 space-y-2">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-slate-300 flex items-center gap-1.5">
                  <Calculator className="w-3.5 h-3.5 text-emerald-400" />
                  Hitung Kembalian
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setCashReceived(String(numericPassAmount))}
                    className="px-1.5 py-0.5 rounded-md bg-white/[0.07] hover:bg-white/[0.12] text-[10px] text-slate-300 font-semibold"
                  >
                    Pas
                  </button>
                  <button
                    type="button"
                    onClick={() => setCashReceived('50000')}
                    className="px-1.5 py-0.5 rounded-md bg-white/[0.07] hover:bg-white/[0.12] text-[10px] text-slate-300 font-mono"
                  >
                    50rb
                  </button>
                  <button
                    type="button"
                    onClick={() => setCashReceived('100000')}
                    className="px-1.5 py-0.5 rounded-md bg-white/[0.07] hover:bg-white/[0.12] text-[10px] text-slate-300 font-mono"
                  >
                    100rb
                  </button>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={0}
                  placeholder="Uang diterima..."
                  value={cashReceived}
                  onChange={(e) => setCashReceived(e.target.value)}
                  className="w-full px-3 py-1.5 rounded-xl bg-white/[0.06] border border-white/10 text-white font-mono text-xs focus:outline-none focus:border-emerald-400 transition"
                />
                {cashChange !== null && (
                  <span
                    className={`shrink-0 px-2.5 py-1.5 rounded-xl font-mono text-[11px] font-bold ${cashChange >= 0
                      ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                      : 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
                      }`}
                  >
                    {cashChange >= 0 ? `Kembali ${formatRupiah(cashChange)}` : `Kurang ${formatRupiah(Math.abs(cashChange))}`}
                  </span>
                )}
              </div>
            </div>
          </div>

          <button
            type="submit"
            disabled={isGeneratingPass}
            className="w-full py-3.5 px-4 rounded-2xl bg-gradient-to-r from-amber-500 to-amber-400 text-slate-950 font-bold text-sm shadow-lg shadow-amber-500/20 hover:brightness-110 active:scale-[0.98] transition flex items-center justify-center gap-2 disabled:opacity-50"
          >
            {isGeneratingPass ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Memproses Kode...</span>
              </>
            ) : (
              <>
                <PlusCircle className="w-4 h-4" />
                <span>Buat Kode Akses Tunai Sekarang</span>
              </>
            )}
          </button>
        </form>
      </div>

      {/* Result Column / Quick Stats */}
      <div className="space-y-4">
        {generatedPassResult ? (
          <div className="p-6 rounded-3xl bg-amber-500/10 border-2 border-amber-500/40 backdrop-blur-2xl shadow-xl flex flex-col items-center text-center">
            <div className="w-12 h-12 rounded-2xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center mb-2">
              <CheckCircle2 className="w-6 h-6" />
            </div>
            <span className="text-xs text-amber-300 font-bold uppercase tracking-wider">
              Kode Sesi Baru Siap!
            </span>
            <div className="w-full my-3 p-4 rounded-2xl bg-slate-950/80 border border-amber-500/30">
              <span className="text-3xl font-black font-mono tracking-widest text-amber-300 block">
                {generatedPassResult.code}
              </span>
              <span className="text-[11px] text-slate-400 block mt-1">
                {formatRupiah(generatedPassResult.amount)} •{' '}
                {formatPassValidityLabel(generatedPassResult.createdAt, generatedPassResult.expiresAt)}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2 w-full">
              <button
                onClick={() => handleCopyPass(generatedPassResult.code)}
                className="py-2.5 px-2 rounded-xl bg-white/[0.08] hover:bg-white/[0.12] active:scale-95 text-slate-200 text-xs font-bold transition flex items-center justify-center gap-1"
              >
                {copiedCode ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedCode ? 'Disalin' : 'Salin'}</span>
              </button>

              <button
                onClick={() => sharePassToCustomer(generatedPassResult, kioskStatus, operatorInfo)}
                className="py-2.5 px-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition flex items-center justify-center gap-1 shadow-md shadow-emerald-600/20"
                title="Kirim detail kode PASS ke WhatsApp Pelanggan (Tanpa API)"
              >
                <Smartphone className="w-3.5 h-3.5 text-emerald-200" />
                <span>Kirim WA</span>
              </button>

              <button
                onClick={() => onOpenReceipt(generatedPassResult)}
                className="py-2.5 px-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold transition flex items-center justify-center gap-1 shadow-md shadow-amber-500/20"
              >
                <Receipt className="w-3.5 h-3.5" />
                <span>Cetak Struk</span>
              </button>
            </div>

            {/* Auto-print toggle switch */}
            <div className="flex items-center justify-between w-full mt-3 pt-3 border-t border-amber-500/20 text-[11px] text-slate-300">
              <span className="flex items-center gap-1.5">
                <Printer className="w-3.5 h-3.5 text-amber-400" />
                <span>Auto-buka dialog cetak</span>
              </span>
              <input
                type="checkbox"
                checked={autoPrintOnGenerate}
                onChange={(e) => toggleAutoPrint(e.target.checked)}
                className="rounded bg-slate-900 border-slate-700 text-amber-500 focus:ring-0 cursor-pointer"
              />
            </div>
          </div>
        ) : (
          <div className="p-6 rounded-3xl bg-white/[0.04] border border-white/10 backdrop-blur-2xl shadow-xl flex flex-col justify-between">
            <div>
              <div className="flex items-center gap-2 mb-3">
                <Sparkles className="w-5 h-5 text-amber-400" />
                <h3 className="text-sm font-bold text-white">Panduan Kasir Tunai</h3>
              </div>
              <p className="text-xs text-slate-300 leading-relaxed">
                1. Terima pembayaran tunai dari pelanggan di booth.<br />
                2. Tekan <strong className="text-amber-300">Buat Kode Akses</strong>.<br />
                3. Berikan kode <span className="font-mono text-amber-400">PASS-XXXX</span> atau cetak struk thermal kasir.<br />
                4. Pelanggan mengetik kode ini di layar booth untuk mulai foto!
              </p>
            </div>

            <div className="mt-4 pt-4 border-t border-white/5 text-[11px] text-slate-400">
              Sisa Kertas: <strong className="text-white">{paperRemaining} lembar</strong>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
