// frontend/src/pages/owner/components/CreatePartnerModal.tsx
// Modal Daftarkan Mitra Baru (Onboarding franchise + revenue share preview + handover credentials)

import React, { useState, useEffect } from 'react';
import {
  Building2,
  CheckCircle2,
  Copy,
  MessageCircle,
  AlertTriangle,
  Eye,
  EyeOff,
} from 'lucide-react';
import { cloudApi } from '../../../services/cloudApi';
import { copyToClipboard } from '../../../utils/clipboard';
import {
  type CreatedPartnerResult,
  type ShowFeedbackFn,
  formatWhatsAppNumber,
  buildPartnerHandoverText,
} from '../utils/ownerHelpers';

export interface CreatePartnerModalProps {
  token: string;
  isOpen: boolean;
  onClose: () => void;
  showFeedback: ShowFeedbackFn;
  onCreated: () => void;
}

export const CreatePartnerModal: React.FC<CreatePartnerModalProps> = ({
  token,
  isOpen,
  onClose,
  showFeedback,
  onCreated,
}) => {
  const [partnerNameInput, setPartnerNameInput] = useState('');
  const [partnerEmailInput, setPartnerEmailInput] = useState('');
  const [partnerPassInput, setPartnerPassInput] = useState('');
  const [showCreatePartnerPass, setShowCreatePartnerPass] = useState(false);
  const [partnerPhoneInput, setPartnerPhoneInput] = useState('');
  const [partnerSharePctInput, setPartnerSharePctInput] = useState<number>(70);
  const [createPartnerError, setCreatePartnerError] = useState('');
  const [isCreatingPartner, setIsCreatingPartner] = useState(false);
  const [createdPartnerResult, setCreatedPartnerResult] = useState<CreatedPartnerResult | null>(null);

  useEffect(() => {
    if (isOpen) {
      setPartnerNameInput('');
      setPartnerEmailInput('');
      setPartnerPassInput('');
      setShowCreatePartnerPass(false);
      setPartnerPhoneInput('');
      setPartnerSharePctInput(70);
      setCreatePartnerError('');
      setCreatedPartnerResult(null);
    } else {
      setCreatedPartnerResult(null);
      setPartnerPassInput('');
      setShowCreatePartnerPass(false);
      setCreatePartnerError('');
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleClose = () => {
    setCreatedPartnerResult(null);
    setPartnerPassInput('');
    setShowCreatePartnerPass(false);
    setCreatePartnerError('');
    onClose();
  };

  const handleCreatePartner = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setCreatePartnerError('');

    const cleanName = partnerNameInput.trim();
    const cleanEmail = partnerEmailInput.trim().toLowerCase();
    const cleanPass = partnerPassInput;
    const cleanPhone = partnerPhoneInput.trim();
    const safeShare = Math.max(0, Math.min(100, Math.round(Number(partnerSharePctInput) || 0)));

    if (cleanName.length < 2) {
      setCreatePartnerError('Nama mitra minimal 2 karakter.');
      return;
    }
    if (cleanPass.length < 6) {
      setCreatePartnerError('Password login minimal 6 karakter.');
      return;
    }

    setIsCreatingPartner(true);
    try {
      const res = await cloudApi.createAdminPartner(token, {
        name: cleanName,
        email: cleanEmail,
        password: cleanPass,
        phone: cleanPhone || undefined,
        revenueSharePct: safeShare,
      });
      if (res.success && res.data) {
        setCreatedPartnerResult({
          id: res.data.id,
          name: res.data.name || cleanName,
          email: res.data.email || cleanEmail,
          password: cleanPass,
          phone: res.data.phone ?? (cleanPhone || null),
          revenueSharePct: res.data.revenueSharePct ?? safeShare,
        });
        showFeedback('success', `Mitra [${cleanName}] berhasil didaftarkan!`);
        setPartnerNameInput('');
        setPartnerEmailInput('');
        setPartnerPassInput('');
        setPartnerPhoneInput('');
        setPartnerSharePctInput(70);
        onCreated();
      } else {
        const msg = (!res.success && res.error?.message) || 'Gagal mendaftarkan mitra';
        setCreatePartnerError(msg);
        showFeedback('error', msg);
      }
    } catch {
      setCreatePartnerError('Gagal menghubungi server. Coba lagi beberapa saat.');
      showFeedback('error', 'Gagal menghubungi server');
    } finally {
      setIsCreatingPartner(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-indigo-500/20 text-indigo-400 flex items-center justify-center font-bold shrink-0">
            <Building2 className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm font-black text-white">
              {createdPartnerResult ? 'Mitra Berhasil Didaftarkan!' : 'Daftarkan Mitra Baru'}
            </h3>
            <p className="text-xs text-slate-400">
              {createdPartnerResult
                ? 'Serahkan kredensial login ini ke pemilik mitra'
                : 'Pemilik lokasi atau cabang franchise baru'}
            </p>
          </div>
        </div>

        {createdPartnerResult ? (
          <div className="space-y-3.5 py-1">
            <div className="p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs space-y-1">
              <span className="font-bold flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>Akun Mitra Aktif & Siap Login</span>
              </span>
              <div className="text-slate-200 font-semibold">
                {createdPartnerResult.name} • Bagi Hasil {createdPartnerResult.revenueSharePct}% / Royalty {100 - createdPartnerResult.revenueSharePct}%
              </div>
            </div>

            <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 space-y-2.5 text-xs">
              <div>
                <span className="text-[10px] uppercase font-bold text-slate-500 block">URL Portal Mitra</span>
                <span className="font-mono text-indigo-300 font-semibold select-all">
                  https://rich.minja.my.id/partner
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-slate-800/80">
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-500 block">Email Login</span>
                  <span className="font-mono text-white font-semibold break-all select-all">
                    {createdPartnerResult.email}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-500 block">Password Awal</span>
                  <span className="font-mono text-amber-300 font-bold break-all select-all">
                    {createdPartnerResult.password}
                  </span>
                </div>
              </div>
            </div>

            <p className="text-[11px] text-amber-300/90 bg-amber-500/10 border border-amber-500/20 rounded-xl px-3 py-2">
              Password awal hanya ditampilkan sekali di layar ini. Pastikan sudah disalin atau dikirim ke mitra.
            </p>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={async () => {
                  const ok = await copyToClipboard(buildPartnerHandoverText(createdPartnerResult));
                  showFeedback(
                    ok ? 'success' : 'error',
                    ok ? 'Kredensial mitra disalin ke clipboard!' : 'Gagal menyalin kredensial.'
                  );
                }}
                className="py-2.5 px-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs flex items-center justify-center gap-1.5 cursor-pointer shadow-md shadow-amber-500/20"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>Salin Kredensial</span>
              </button>

              <a
                href={`https://wa.me/${formatWhatsAppNumber(createdPartnerResult.phone)}?text=${encodeURIComponent(
                  buildPartnerHandoverText(createdPartnerResult)
                )}`}
                target="_blank"
                rel="noopener noreferrer"
                className="py-2.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs flex items-center justify-center gap-1.5 shadow-md shadow-emerald-600/25"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                <span>Kirim via WA</span>
              </a>
            </div>

            <button
              type="button"
              onClick={handleClose}
              className="w-full py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200 cursor-pointer"
            >
              Tutup
            </button>
          </div>
        ) : (
          <form onSubmit={handleCreatePartner} className="space-y-3">
            {createPartnerError && (
              <div className="p-2.5 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-300 text-xs font-semibold flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
                <span>{createPartnerError}</span>
              </div>
            )}

            <div>
              <label className="text-xs font-semibold text-slate-300 block mb-1">Nama Mitra / PT:</label>
              <input
                type="text"
                required
                minLength={2}
                value={partnerNameInput}
                onChange={(e) => {
                  setPartnerNameInput(e.target.value);
                  if (createPartnerError) setCreatePartnerError('');
                }}
                placeholder="PT Berkah Jaya / Mitra Mall B"
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-300 block mb-1">Email Login Partner:</label>
              <input
                type="email"
                required
                value={partnerEmailInput}
                onChange={(e) => {
                  setPartnerEmailInput(e.target.value);
                  if (createPartnerError) setCreatePartnerError('');
                }}
                placeholder="mitra@gmail.com"
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-semibold text-slate-300">Password Login:</label>
                <span
                  className={`text-[10px] font-mono ${
                    partnerPassInput.length === 0
                      ? 'text-slate-500'
                      : partnerPassInput.length >= 6
                      ? 'text-emerald-400 font-bold'
                      : 'text-amber-400'
                  }`}
                >
                  {partnerPassInput.length}/6+ karakter
                </span>
              </div>
              <div className="relative">
                <input
                  type={showCreatePartnerPass ? 'text' : 'password'}
                  required
                  minLength={6}
                  value={partnerPassInput}
                  onChange={(e) => {
                    setPartnerPassInput(e.target.value);
                    if (createPartnerError) setCreatePartnerError('');
                  }}
                  placeholder="Minimal 6 karakter"
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl pl-3 pr-10 py-2 text-xs text-white focus:outline-none focus:border-indigo-500 font-mono"
                />
                <button
                  type="button"
                  onClick={() => setShowCreatePartnerPass((prev) => !prev)}
                  className="absolute inset-y-0 right-0 px-3 flex items-center text-slate-400 hover:text-white cursor-pointer"
                  title={showCreatePartnerPass ? 'Sembunyikan password' : 'Lihat password'}
                >
                  {showCreatePartnerPass ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-300 block mb-1">No. WhatsApp (Opsional):</label>
              <input
                type="text"
                value={partnerPhoneInput}
                onChange={(e) => setPartnerPhoneInput(e.target.value)}
                placeholder="08123456789"
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500"
              />
            </div>

            {/* Preset & Live Preview Bagi Hasil */}
            <div className="p-3 rounded-2xl bg-slate-950/90 border border-slate-800 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-semibold text-slate-300">Skema Bagi Hasil:</label>
                <div className="flex items-center gap-1">
                  {[60, 70, 80].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setPartnerSharePctInput(preset)}
                      className={`px-2 py-1 rounded-lg text-[10px] font-mono font-bold border transition cursor-pointer ${
                        partnerSharePctInput === preset
                          ? 'bg-indigo-600 text-white border-indigo-400 shadow-sm'
                          : 'bg-slate-900 text-slate-400 border-slate-700 hover:text-white'
                      }`}
                    >
                      {preset}/{100 - preset}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={partnerSharePctInput}
                  onChange={(e) => setPartnerSharePctInput(Number(e.target.value))}
                  className="flex-1 accent-indigo-500 cursor-pointer"
                />
                <div className="relative w-20">
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={partnerSharePctInput}
                    onChange={(e) =>
                      setPartnerSharePctInput(Math.max(0, Math.min(100, Number(e.target.value) || 0)))
                    }
                    className="w-full bg-slate-900 border border-slate-700 rounded-lg pl-2.5 pr-6 py-1 text-xs text-white font-mono text-right focus:outline-none focus:border-indigo-500"
                  />
                  <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] text-slate-400 font-mono">%</span>
                </div>
              </div>

              <div className="space-y-1">
                <div className="h-2 rounded-full bg-slate-800 overflow-hidden flex">
                  <div
                    className="bg-indigo-500 transition-all duration-200"
                    style={{ width: `${Math.max(0, Math.min(100, partnerSharePctInput))}%` }}
                  />
                  <div
                    className="bg-emerald-500 transition-all duration-200"
                    style={{ width: `${Math.max(0, Math.min(100, 100 - partnerSharePctInput))}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-[11px] font-mono">
                  <span className="text-indigo-300 font-bold">Mitra: {partnerSharePctInput}%</span>
                  <span className="text-emerald-300 font-bold">Royalty Minja: {100 - partnerSharePctInput}%</span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 pt-2">
              <button
                type="button"
                onClick={handleClose}
                className="flex-1 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-300 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={isCreatingPartner || partnerPassInput.length < 6}
                className="flex-1 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-black shadow-lg shadow-indigo-600/30 cursor-pointer"
              >
                {isCreatingPartner ? 'Mendaftarkan...' : 'Daftarkan Mitra'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
