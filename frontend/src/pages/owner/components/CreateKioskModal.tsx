// frontend/src/pages/owner/components/CreateKioskModal.tsx
// Modal Daftarkan Booth Baru (Provisioning + auto code + initial lock + API key activation guide)

import React, { useState, useEffect, useMemo } from 'react';
import {
  Monitor,
  CheckCircle2,
  Copy,
  MessageCircle,
  Lock,
  Unlock,
  Plus,
  AlertTriangle,
} from 'lucide-react';
import { cloudApi } from '../../../services/cloudApi';
import { copyToClipboard } from '../../../utils/clipboard';
import type { KioskItem, PartnerItem } from '../../../types/api';
import {
  type ShowFeedbackFn,
  computeNextAutoKioskCode,
  buildBoothActivationGuideText,
} from '../utils/ownerHelpers';

export interface CreateKioskModalProps {
  token: string;
  isOpen: boolean;
  onClose: () => void;
  kiosks: KioskItem[];
  partners: PartnerItem[];
  globalPartnerFilter: string;
  showFeedback: ShowFeedbackFn;
  onCreated: () => void;
}

export const CreateKioskModal: React.FC<CreateKioskModalProps> = ({
  token,
  isOpen,
  onClose,
  kiosks,
  partners,
  globalPartnerFilter,
  showFeedback,
  onCreated,
}) => {
  const [kioskNameInput, setKioskNameInput] = useState('');
  const [kioskLocationInput, setKioskLocationInput] = useState('');
  const [kioskCodeInput, setKioskCodeInput] = useState('');
  const kioskCapacityInput = 400;
  const [kioskPartnerIdInput, setKioskPartnerIdInput] = useState<string>('');
  const [kioskInitialLocked, setKioskInitialLocked] = useState(false);
  const [kioskInitialLockReason, setKioskInitialLockReason] = useState('Persiapan & instalasi booth baru');
  const [createKioskError, setCreateKioskError] = useState('');
  const [isCreatingKiosk, setIsCreatingKiosk] = useState(false);
  const [createdKioskResult, setCreatedKioskResult] = useState<KioskItem | null>(null);

  const resetForm = (preservePartnerId?: string) => {
    setCreatedKioskResult(null);
    setCreateKioskError('');
    setKioskNameInput('');
    setKioskLocationInput('');
    setKioskCodeInput('');
    setKioskInitialLocked(false);
    setKioskInitialLockReason('Persiapan & instalasi booth baru');
    if (preservePartnerId !== undefined) {
      setKioskPartnerIdInput(preservePartnerId);
    } else {
      setKioskPartnerIdInput(globalPartnerFilter !== 'ALL' ? globalPartnerFilter : '');
    }
  };

  useEffect(() => {
    if (isOpen) {
      resetForm();
    } else {
      setCreatedKioskResult(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  const nextAutoKioskCode = useMemo(() => computeNextAutoKioskCode(kiosks), [kiosks]);

  const normalizedKioskCodeInput = kioskCodeInput.trim().toUpperCase();
  const isDuplicateKioskCode = useMemo(() => {
    if (!normalizedKioskCodeInput) return false;
    return kiosks.some((k) => k.code.trim().toUpperCase() === normalizedKioskCodeInput);
  }, [kiosks, normalizedKioskCodeInput]);

  if (!isOpen) return null;

  const handleCreateKiosk = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setCreateKioskError('');

    if (isDuplicateKioskCode) {
      setCreateKioskError(
        `Kode booth "${normalizedKioskCodeInput}" sudah terdaftar. Gunakan kode lain atau kosongkan untuk kode otomatis.`
      );
      return;
    }

    setIsCreatingKiosk(true);
    try {
      const res = await cloudApi.createOwnerKiosk(token, {
        name: kioskNameInput.trim(),
        location: kioskLocationInput.trim(),
        code: normalizedKioskCodeInput || undefined,
        paperRollCapacity: kioskCapacityInput,
        partnerId: kioskPartnerIdInput || null,
        isLocked: kioskInitialLocked,
        lockReason: kioskInitialLocked ? kioskInitialLockReason.trim() || undefined : undefined,
      });
      if (res.success && res.data) {
        setCreatedKioskResult(res.data);
        showFeedback('success', `Booth [${res.data.code}] ${res.data.name} berhasil didaftarkan!`);
        setKioskNameInput('');
        setKioskLocationInput('');
        setKioskCodeInput('');
        onCreated();
      } else {
        const errMsg = (!res.success && res.error?.message) || 'Gagal mendaftarkan booth';
        setCreateKioskError(errMsg);
        showFeedback('error', errMsg);
      }
    } catch {
      setCreateKioskError('Gagal menghubungi server. Coba lagi beberapa saat.');
      showFeedback('error', 'Gagal mendaftarkan booth');
    } finally {
      setIsCreatingKiosk(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-indigo-500/20 text-indigo-400 flex items-center justify-center font-bold shrink-0">
            <Monitor className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm font-black text-white">
              {createdKioskResult ? 'Booth Siap Diaktivasi!' : 'Daftarkan Booth Baru'}
            </h3>
            <p className="text-xs text-slate-400">
              {createdKioskResult
                ? 'Tempel API Key ini langsung di aplikasi desktop minja-app'
                : 'Hubungkan komputer photobooth baru ke jaringan'}
            </p>
          </div>
        </div>

        {createdKioskResult ? (
          <div className="space-y-3.5 py-1">
            <div className="p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span>Booth Berhasil Didaftarkan!</span>
                </span>
                <span
                  className={`text-[9px] px-2 py-0.5 rounded-full font-bold border ${
                    createdKioskResult.isLocked
                      ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                      : 'bg-emerald-500/20 text-emerald-200 border-emerald-500/40'
                  }`}
                >
                  {createdKioskResult.isLocked ? 'Terkunci / Persiapan' : 'Aktif / Siap Pakai'}
                </span>
              </div>
              <div className="text-slate-200">
                <strong className="font-mono text-amber-300">{createdKioskResult.code}</strong> • {createdKioskResult.name}
              </div>
              <div className="text-[11px] text-slate-400">
                📍 {createdKioskResult.location} • Mitra:{' '}
                <span className="text-indigo-300 font-semibold">
                  {partners.find((p) => p.id === createdKioskResult.partnerId)?.name || 'Pusat Minja (Direct)'}
                </span>
              </div>
            </div>

            {/* Pure API Key Box (Tanpa jargon .env) */}
            <div className="p-3.5 rounded-2xl bg-slate-950 border border-slate-800 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[10px] text-slate-400 uppercase font-bold">
                  Kunci Lisensi Booth (minja-app)
                </span>
                <span className="text-[10px] font-mono text-amber-400">1 Key = 1 PC Fisik</span>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-900 border border-slate-700 font-mono text-xs text-indigo-300 break-all select-all">
                {createdKioskResult.apiKey}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    const ok = await copyToClipboard(createdKioskResult.apiKey);
                    showFeedback(
                      ok ? 'success' : 'error',
                      ok ? 'API Key disalin ke clipboard!' : 'Gagal menyalin API Key ke clipboard.'
                    );
                  }}
                  className="py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs flex items-center justify-center gap-1.5 cursor-pointer shadow-md shadow-amber-500/20"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>Salin Key</span>
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    const ok = await copyToClipboard(buildBoothActivationGuideText(createdKioskResult, partners));
                    showFeedback(
                      ok ? 'success' : 'error',
                      ok ? 'Panduan aktivasi WA teknisi disalin!' : 'Gagal menyalin panduan teknisi.'
                    );
                  }}
                  className="py-2 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer border border-emerald-500/30"
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  <span>Salin Panduan WA</span>
                </button>
              </div>
            </div>

            {/* Panduan 3 Langkah Aktivasi minja-app */}
            <div className="p-3.5 rounded-2xl bg-slate-950/70 border border-slate-800/80 space-y-1.5 text-[11px] text-slate-300">
              <span className="text-[10px] uppercase font-bold text-indigo-400 block">
                Cara Aktivasi di PC Booth (minja-app)
              </span>
              <ol className="list-decimal list-inside space-y-1 text-slate-400 leading-relaxed">
                <li>Buka aplikasi desktop <strong className="text-slate-200">Minja Photobooth</strong>.</li>
                <li>Tempel API Key di <strong className="text-slate-200">Layar Aktivasi</strong> (atau Admin → Integrasi API).</li>
                <li>Identitas booth, galeri Cloudflare R2, & QRIS DOKU terpusat otomatis aktif.</li>
              </ol>
            </div>

            {createdKioskResult.isLocked && (
              <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/25 text-amber-300 text-[11px] flex items-start gap-2">
                <Lock className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>
                  Booth disetel <strong>Terkunci / Persiapan</strong>. Kredensial R2 ditahan hingga Anda klik <strong>Buka Kunci Booth</strong> saat go-live.
                </span>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => resetForm(createdKioskResult.partnerId || '')}
                className="py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-black text-white flex items-center justify-center gap-1.5 cursor-pointer shadow-md shadow-indigo-600/30"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Daftarkan Booth Lagi</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setCreatedKioskResult(null);
                  onClose();
                }}
                className="py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200 cursor-pointer"
              >
                Tutup
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleCreateKiosk} className="space-y-3">
            {createKioskError && (
              <div className="p-2.5 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-300 text-xs font-semibold flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
                <span>{createKioskError}</span>
              </div>
            )}

            <div>
              <label className="text-xs font-semibold text-slate-300 block mb-1">Nama Booth:</label>
              <input
                type="text"
                required
                minLength={2}
                value={kioskNameInput}
                onChange={(e) => {
                  setKioskNameInput(e.target.value);
                  if (createKioskError) setCreateKioskError('');
                }}
                placeholder="Minja Booth 03 - Mall Gandaria"
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-300 block mb-1">Lokasi / Venue:</label>
              <input
                type="text"
                required
                minLength={2}
                value={kioskLocationInput}
                onChange={(e) => {
                  setKioskLocationInput(e.target.value);
                  if (createKioskError) setCreateKioskError('');
                }}
                placeholder="Lantai 1 Depan Funworld"
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-semibold text-slate-300">Kode Booth (Opsional):</label>
                {!normalizedKioskCodeInput ? (
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded-md bg-indigo-500/15 text-indigo-300 border border-indigo-500/25">
                    Otomatis: {nextAutoKioskCode}
                  </span>
                ) : isDuplicateKioskCode ? (
                  <span className="text-[10px] font-bold text-rose-400">Kode sudah dipakai!</span>
                ) : (
                  <span className="text-[10px] font-bold text-emerald-400">Kode tersedia ✓</span>
                )}
              </div>
              <input
                type="text"
                value={kioskCodeInput}
                onChange={(e) => {
                  setKioskCodeInput(e.target.value);
                  if (createKioskError) setCreateKioskError('');
                }}
                placeholder={`Kosongkan untuk otomatis (${nextAutoKioskCode})`}
                className={`w-full bg-slate-950 border rounded-xl px-3 py-2 text-xs text-white focus:outline-none uppercase font-mono ${
                  isDuplicateKioskCode
                    ? 'border-rose-500 focus:border-rose-400'
                    : 'border-slate-700 focus:border-indigo-500'
                }`}
              />
              {isDuplicateKioskCode && (
                <p className="text-[11px] text-rose-400 mt-1">
                  Kode <strong className="font-mono">{normalizedKioskCodeInput}</strong> sudah terdaftar di jaringan.
                </p>
              )}
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-semibold text-slate-300">Tautkan ke Mitra (Opsional):</label>
                {globalPartnerFilter !== 'ALL' && kioskPartnerIdInput === globalPartnerFilter && (
                  <span className="text-[10px] text-indigo-400 font-semibold">Sesuai filter aktif</span>
                )}
              </div>
              <select
                value={kioskPartnerIdInput}
                onChange={(e) => setKioskPartnerIdInput(e.target.value)}
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500"
              >
                <option value="">
                  -- Pusat Minja (Direct) ({kiosks.filter((k) => !k.partnerId).length} booth) --
                </option>
                {partners.map((p) => {
                  const boothCount = kiosks.filter((k) => k.partnerId === p.id).length;
                  return (
                    <option key={p.id} value={p.id}>
                      {p.name} ({boothCount} booth)
                    </option>
                  );
                })}
              </select>
            </div>

            {/* Status Awal Booth: Aktif vs Terkunci/Persiapan */}
            <div className="space-y-2 pt-1">
              <label className="text-xs font-semibold text-slate-300 block">Status Awal Booth:</label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setKioskInitialLocked(false)}
                  className={`p-2.5 rounded-xl border text-left transition cursor-pointer ${
                    !kioskInitialLocked
                      ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-200'
                      : 'bg-slate-950 border-slate-800 text-slate-400 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center gap-1.5 text-xs font-bold">
                    <Unlock className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Aktif / Siap Pakai</span>
                  </div>
                  <span className="text-[10px] text-slate-400 block mt-0.5 leading-tight">
                    Langsung siap terima sesi
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setKioskInitialLocked(true)}
                  className={`p-2.5 rounded-xl border text-left transition cursor-pointer ${
                    kioskInitialLocked
                      ? 'bg-amber-500/15 border-amber-500/50 text-amber-200'
                      : 'bg-slate-950 border-slate-800 text-slate-400 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center gap-1.5 text-xs font-bold">
                    <Lock className="w-3.5 h-3.5 text-amber-400" />
                    <span>Terkunci / Persiapan</span>
                  </div>
                  <span className="text-[10px] text-slate-400 block mt-0.5 leading-tight">
                    Pre-register sebelum kirim
                  </span>
                </button>
              </div>

              {kioskInitialLocked && (
                <input
                  type="text"
                  maxLength={200}
                  value={kioskInitialLockReason}
                  onChange={(e) => setKioskInitialLockReason(e.target.value)}
                  placeholder="Catatan persiapan (opsional)"
                  className="w-full bg-slate-950 border border-amber-500/40 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-amber-400"
                />
              )}
            </div>

            <div className="flex items-center gap-2 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="flex-1 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-300 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={isCreatingKiosk || isDuplicateKioskCode}
                className="flex-1 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-black shadow-lg shadow-indigo-600/30 cursor-pointer"
              >
                {isCreatingKiosk ? 'Mendaftarkan...' : 'Daftarkan Mesin'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
