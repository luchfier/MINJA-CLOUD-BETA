// frontend/src/components/owner/BoothLiveLogDrawer.tsx
// Owner-only on-demand diagnostic log drawer over VPS RAM WebSocket (0 byte persisted on VPS/Supabase).

import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  X,
  Terminal,
  RefreshCw,
  Play,
  Square,
  Download,
  Search,
  AlertTriangle,
  Radio,
  ChevronDown,
  ChevronRight,
  Clock,
  ShieldCheck,
} from 'lucide-react';
import { KioskItem } from '../../types/api';
import {
  LiveBoothState,
  BoothLogsSnapshotEvent,
  RemoteBoothLogEntry,
  FetchBoothLogsParams,
  formatKioskScreenLabel,
} from '../../utils/portalRealtime';

export interface BoothLiveLogDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  kiosk: KioskItem | null;
  liveState?: LiveBoothState;
  wsConnected: boolean;
  onFetchLogs: (params: FetchBoothLogsParams) => boolean;
  onStartStream: (kioskId: string) => boolean;
  onKeepaliveStream: (kioskId: string) => boolean;
  onStopStream: (kioskId: string) => boolean;
  snapshot: BoothLogsSnapshotEvent | null;
  streamLines: RemoteBoothLogEntry[];
  isStreaming: boolean;
  streamStopReason: string | null;
  isFetching: boolean;
}

const LEVEL_OPTIONS = [
  { value: 'ALL', label: 'Semua Level' },
  { value: 'PROBLEMS', label: 'Masalah (WARN+)' },
  { value: 'ERROR', label: 'ERROR / FATAL' },
  { value: 'WARN', label: 'WARN' },
  { value: 'INFO', label: 'INFO' },
] as const;

const CATEGORY_OPTIONS = [
  'ALL',
  'CAMERA',
  'PRINTER',
  'PAYMENT',
  'CLOUD',
  'R2',
  'FFMPEG',
  'SESSION',
  'SECURITY',
  'SYSTEM',
] as const;

function getLevelBadgeClass(level: string): string {
  const upper = String(level || '').toUpperCase();
  if (upper === 'FATAL' || upper === 'ERROR') {
    return 'bg-rose-500/20 text-rose-300 border-rose-500/40';
  }
  if (upper === 'WARN') {
    return 'bg-amber-500/20 text-amber-300 border-amber-500/40';
  }
  if (upper === 'INFO') {
    return 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40';
  }
  return 'bg-slate-800 text-slate-300 border-slate-700';
}

function formatEntryTime(entry: RemoteBoothLogEntry): string {
  if (entry.wib && entry.wib.trim()) return entry.wib.trim();
  if (!entry.ts) return '--:--:--';
  const parsed = new Date(entry.ts);
  if (Number.isNaN(parsed.getTime())) return entry.ts;
  return parsed.toLocaleString('id-ID', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function matchesClientFilter(
  entry: RemoteBoothLogEntry,
  level: string,
  category: string,
  search: string
): boolean {
  const entryLevel = String(entry.level || '').toUpperCase();
  if (level === 'PROBLEMS') {
    if (entryLevel !== 'WARN' && entryLevel !== 'ERROR' && entryLevel !== 'FATAL') return false;
  } else if (level === 'ERROR') {
    if (entryLevel !== 'ERROR' && entryLevel !== 'FATAL') return false;
  } else if (level !== 'ALL' && entryLevel !== level) {
    return false;
  }

  if (category !== 'ALL' && String(entry.category || '').toUpperCase() !== category) {
    return false;
  }

  const q = search.trim().toLowerCase();
  if (q) {
    const hay = `${entry.message || ''} ${entry.code || ''} ${entry.sessionId || ''} ${entry.source || ''} ${entry.category || ''}`.toLowerCase();
    if (!hay.includes(q)) return false;
  }
  return true;
}

function formatStopReason(reason: string): string {
  switch (reason) {
    case 'IDLE_TIMEOUT':
      return 'Live stream dihentikan otomatis karena idle 5 menit (IDLE_TIMEOUT).';
    case 'BOOTH_DISCONNECTED':
      return 'Live stream berhenti karena koneksi booth terputus (BOOTH_DISCONNECTED).';
    case 'BOOTH_OFFLINE':
      return 'Booth sedang offline — live stream tidak dapat dimulai (BOOTH_OFFLINE).';
    case 'OWNER_STOPPED':
      return 'Live stream dihentikan.';
    case 'WS_DISCONNECTED':
      return 'Live stream terputus karena koneksi WebSocket portal terputus.';
    default:
      return `Live stream berhenti (${reason}).`;
  }
}

export const BoothLiveLogDrawer: React.FC<BoothLiveLogDrawerProps> = ({
  isOpen,
  onClose,
  kiosk,
  liveState,
  wsConnected,
  onFetchLogs,
  onStartStream,
  onKeepaliveStream,
  onStopStream,
  snapshot,
  streamLines,
  isStreaming,
  streamStopReason,
  isFetching,
}) => {
  const [levelFilter, setLevelFilter] = useState<string>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [searchInput, setSearchInput] = useState<string>('');
  const [expandedStacks, setExpandedStacks] = useState<Record<string, boolean>>({});
  const [keepaliveHint, setKeepaliveHint] = useState<string | null>(null);

  const isStreamingRef = useRef(isStreaming);
  const kioskIdRef = useRef<string | null>(kiosk?.id ?? null);
  const onStopStreamRef = useRef(onStopStream);
  const lastFilterResetKioskRef = useRef<string | null>(null);
  const autoFetchedKioskRef = useRef<string | null>(null);
  const listBottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    isStreamingRef.current = isStreaming;
  }, [isStreaming]);

  useEffect(() => {
    onStopStreamRef.current = onStopStream;
  }, [onStopStream]);

  // Stop stream if booth changes or drawer closes
  useEffect(() => {
    const prevId = kioskIdRef.current;
    const nextId = isOpen && kiosk ? kiosk.id : null;
    if (prevId && prevId !== nextId && isStreamingRef.current) {
      onStopStreamRef.current(prevId);
    }
    kioskIdRef.current = nextId;
  }, [isOpen, kiosk]);

  // Always stop active stream on unmount
  useEffect(() => {
    return () => {
      if (isStreamingRef.current && kioskIdRef.current) {
        onStopStreamRef.current(kioskIdRef.current);
      }
    };
  }, []);

  const triggerSnapshotFetch = useCallback(() => {
    if (!kiosk || !wsConnected) return;
    const reqId = `log_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    onFetchLogs({
      kioskId: kiosk.id,
      requestId: reqId,
      limit: 100,
      ...(levelFilter !== 'ALL' ? { level: levelFilter } : {}),
      ...(categoryFilter !== 'ALL' ? { category: categoryFilter } : {}),
      ...(searchInput.trim() ? { search: searchInput.trim() } : {}),
    });
  }, [kiosk, wsConnected, onFetchLogs, levelFilter, categoryFilter, searchInput]);

  // Reset UI filters only when drawer closes or switches to a different booth (never on WS reconnect)
  useEffect(() => {
    if (!isOpen || !kiosk) {
      lastFilterResetKioskRef.current = null;
      autoFetchedKioskRef.current = null;
      setExpandedStacks({});
      setKeepaliveHint(null);
      return;
    }
    if (lastFilterResetKioskRef.current !== kiosk.id) {
      lastFilterResetKioskRef.current = kiosk.id;
      setLevelFilter('ALL');
      setCategoryFilter('ALL');
      setSearchInput('');
      setExpandedStacks({});
      setKeepaliveHint(null);
    }
  }, [isOpen, kiosk?.id]);

  // Auto-load initial snapshot once when opened for an online booth
  useEffect(() => {
    if (!isOpen || !kiosk || !wsConnected || !liveState?.online) return;
    if (autoFetchedKioskRef.current === kiosk.id) return;
    autoFetchedKioskRef.current = kiosk.id;
    const reqId = `log_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    onFetchLogs({
      kioskId: kiosk.id,
      requestId: reqId,
      limit: 100,
    });
  }, [isOpen, kiosk, wsConnected, liveState?.online, onFetchLogs]);

  // Auto-clear keepalive confirmation text
  useEffect(() => {
    if (!keepaliveHint) return;
    const t = setTimeout(() => setKeepaliveHint(null), 2500);
    return () => clearTimeout(t);
  }, [keepaliveHint]);

  // Scroll softly to latest streamed entry while streaming (depend on streamLines ref, not length capped at 300)
  useEffect(() => {
    if (isStreaming && streamLines.length > 0) {
      listBottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [isStreaming, streamLines]);

  const handleClose = useCallback(() => {
    if (isStreamingRef.current && kioskIdRef.current) {
      isStreamingRef.current = false;
      onStopStreamRef.current(kioskIdRef.current);
    }
    onClose();
  }, [onClose]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, handleClose]);

  const snapshotEntries = snapshot?.entries ?? [];
  const filteredSnapshotEntries = useMemo(() => {
    return snapshotEntries.filter(
      (entry) => Boolean(entry) && matchesClientFilter(entry, levelFilter, categoryFilter, searchInput)
    );
  }, [snapshotEntries, levelFilter, categoryFilter, searchInput]);

  const filteredStreamLines = useMemo(() => {
    const snapshotIds = new Set(snapshotEntries.map((e) => e.id).filter(Boolean));
    return streamLines.filter((entry) => {
      if (!entry) return false;
      if (entry.id && snapshotIds.has(entry.id)) return false;
      return matchesClientFilter(entry, levelFilter, categoryFilter, searchInput);
    });
  }, [snapshotEntries, streamLines, levelFilter, categoryFilter, searchInput]);

  const allDisplayedForExport = useMemo(() => {
    return [...filteredSnapshotEntries, ...filteredStreamLines];
  }, [filteredSnapshotEntries, filteredStreamLines]);

  const handleToggleStream = () => {
    if (!kiosk) return;
    if (isStreaming) {
      onStopStream(kiosk.id);
    } else if (wsConnected && liveState?.online) {
      onStartStream(kiosk.id);
    }
  };

  const handleExplicitKeepalive = () => {
    if (!kiosk || !isStreaming || !wsConnected) return;
    const sent = onKeepaliveStream(kiosk.id);
    if (sent) {
      setKeepaliveHint('Batas idle diperpanjang +5 menit.');
    }
  };

  const handleExportLogs = () => {
    if (!kiosk || allDisplayedForExport.length === 0) return;
    const lines: string[] = [
      `# MinjaPhotobooth Live Log Export`,
      `# Booth: [${kiosk.code}] ${kiosk.name}`,
      `# Exported: ${new Date().toLocaleString('id-ID')}`,
      `# Entries: ${allDisplayedForExport.length}`,
      `# Source: On-demand SSD booth via VPS RAM WS (0 byte persisted on VPS/Supabase)`,
      '',
    ];
    for (const entry of allDisplayedForExport) {
      const time = formatEntryTime(entry);
      const lvl = String(entry.level || 'INFO').toUpperCase();
      const cat = String(entry.category || 'SYSTEM').toUpperCase();
      const src = entry.source ? ` [${entry.source}]` : '';
      const metaParts: string[] = [];
      if (entry.sessionId) metaParts.push(`session=${entry.sessionId}`);
      if (entry.code) metaParts.push(`code=${entry.code}`);
      if (entry.repeatCount && entry.repeatCount > 1) metaParts.push(`x${entry.repeatCount}`);
      const meta = metaParts.length > 0 ? ` (${metaParts.join(', ')})` : '';
      lines.push(`[${time}] [${lvl}] [${cat}]${src} ${entry.message}${meta}`);
      if (entry.stack) {
        lines.push(`  STACK: ${entry.stack.replace(/\n/g, '\n  ')}`);
      }
    }

    const safeCode = kiosk.code.replace(/[^a-zA-Z0-9_-]/g, '_');
    const dateStr = new Date().toISOString().slice(0, 10);
    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `minja-log-${safeCode}-${dateStr}.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  if (!isOpen || !kiosk) return null;

  const isBoothOnline = Boolean(liveState?.online);
  const screenInfo = formatKioskScreenLabel(isBoothOnline ? liveState?.screen : 'OFFLINE');

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex justify-end"
      onClick={handleClose}
      role="dialog"
      aria-modal="true"
      aria-label={`Log Live Booth ${kiosk.code}`}
    >
      <div
        className="w-full max-w-3xl h-full bg-slate-950 border-l border-slate-800 shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="p-4 sm:p-5 bg-slate-900/90 border-b border-slate-800 space-y-2.5 shrink-0">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <div className="w-8 h-8 rounded-xl bg-indigo-500/20 border border-indigo-500/30 text-indigo-300 flex items-center justify-center shrink-0">
                  <Terminal className="w-4 h-4" />
                </div>
                <span className="text-xs font-mono font-bold text-amber-300 bg-amber-400/10 px-2 py-0.5 rounded-md border border-amber-400/25">
                  {kiosk.code}
                </span>
                <span
                  className={`inline-flex items-center gap-1.5 text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                    isBoothOnline
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                      : 'bg-slate-800 text-slate-400 border-slate-700'
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      isBoothOnline ? 'bg-emerald-400 animate-pulse' : 'bg-slate-500'
                    }`}
                  />
                  {isBoothOnline ? 'LIVE · WS' : 'OFFLINE'}
                </span>
                <span
                  className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                    screenInfo.tone === 'active'
                      ? 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30'
                      : screenInfo.tone === 'idle'
                      ? 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30'
                      : 'bg-slate-800 text-slate-400 border-slate-700'
                  }`}
                >
                  {screenInfo.label}
                </span>
              </div>
              <h2 className="text-sm sm:text-base font-black text-white mt-2 truncate">
                Log Diagnostik — {kiosk.name}
              </h2>
            </div>

            <button
              type="button"
              onClick={handleClose}
              className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white border border-slate-700 transition cursor-pointer shrink-0"
              aria-label="Tutup panel log"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex items-start gap-2 px-3 py-2 rounded-xl bg-indigo-950/40 border border-indigo-500/20 text-[11px] text-indigo-200">
            <ShieldCheck className="w-3.5 h-3.5 text-indigo-400 shrink-0 mt-0.5" />
            <span>
              Log ditarik on-demand dari SSD booth via RAM VPS (0 byte di disk VPS &amp; Supabase).
            </span>
          </div>
        </div>

        {/* Filter & Stream Control Toolbar */}
        <div className="p-3 sm:p-4 bg-slate-900/60 border-b border-slate-800 space-y-2.5 shrink-0">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              triggerSnapshotFetch();
            }}
            className="grid grid-cols-2 sm:grid-cols-12 gap-2"
          >
            <select
              value={levelFilter}
              onChange={(e) => setLevelFilter(e.target.value)}
              className="col-span-1 sm:col-span-3 bg-slate-950 border border-slate-800 rounded-xl px-2.5 py-2 text-xs text-white focus:outline-none focus:border-indigo-500"
              aria-label="Filter level log"
            >
              {LEVEL_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>

            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="col-span-1 sm:col-span-3 bg-slate-950 border border-slate-800 rounded-xl px-2.5 py-2 text-xs text-white focus:outline-none focus:border-indigo-500"
              aria-label="Filter kategori log"
            >
              {CATEGORY_OPTIONS.map((cat) => (
                <option key={cat} value={cat}>
                  {cat === 'ALL' ? 'Semua Kategori' : cat}
                </option>
              ))}
            </select>

            <div className="relative col-span-2 sm:col-span-6">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Cari pesan, kode error, sessionId..."
                className="w-full bg-slate-950 border border-slate-800 rounded-xl pl-8 pr-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500"
              />
            </div>
          </form>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={triggerSnapshotFetch}
              disabled={!wsConnected || isFetching}
              className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-white text-xs font-bold border border-slate-700 flex items-center gap-1.5 transition cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isFetching ? 'animate-spin text-indigo-400' : ''}`} />
              <span>{isFetching ? 'Memuat...' : 'Muat Ulang Snapshot'}</span>
            </button>

            <button
              type="button"
              onClick={handleToggleStream}
              disabled={!isStreaming && (!wsConnected || !isBoothOnline)}
              className={`px-3 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                isStreaming
                  ? 'bg-rose-600 hover:bg-rose-500 text-white shadow-md shadow-rose-600/25'
                  : 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-md shadow-emerald-600/25'
              }`}
            >
              {isStreaming ? (
                <>
                  <Square className="w-3.5 h-3.5 fill-current" />
                  <span>Hentikan Stream</span>
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>Mulai Live Stream</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleExportLogs}
              disabled={allDisplayedForExport.length === 0}
              className="ml-auto px-3 py-2 rounded-xl bg-indigo-600/20 hover:bg-indigo-600/35 disabled:opacity-40 text-indigo-200 text-xs font-bold border border-indigo-500/30 flex items-center gap-1.5 transition cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Unduh Log (.txt)</span>
            </button>
          </div>

          {isStreaming && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-emerald-950/40 border border-emerald-500/30 text-[11px] text-emerald-200">
              <div className="flex items-center gap-2">
                <Radio className="w-3.5 h-3.5 text-emerald-400 animate-pulse" />
                <span className="font-bold">Live Stream Aktif</span>
                <span className="text-emerald-300/80 flex items-center gap-1">
                  <Clock className="w-3 h-3" /> Auto-stop 5 menit idle
                </span>
                <span className="font-mono text-[10px] text-emerald-400/90">
                  ({streamLines.length}/300 RAM)
                </span>
              </div>
              <div className="flex items-center gap-2">
                {keepaliveHint && (
                  <span className="text-[10px] text-emerald-300">{keepaliveHint}</span>
                )}
                <button
                  type="button"
                  onClick={handleExplicitKeepalive}
                  className="px-2 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/35 text-emerald-200 border border-emerald-500/30 text-[10px] font-bold cursor-pointer"
                >
                  Perpanjang 5 mnt
                </button>
              </div>
            </div>
          )}

          {!wsConnected && (
            <div className="px-3 py-2 rounded-xl bg-amber-950/40 border border-amber-500/30 text-[11px] text-amber-200 flex items-center gap-2">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>WebSocket portal belum terhubung. Menunggu sambungan ulang...</span>
            </div>
          )}

          {snapshot?.truncated && (
            <div className="px-3 py-2 rounded-xl bg-amber-950/40 border border-amber-500/35 text-[11px] text-amber-200 flex items-center gap-2">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>
                Menampilkan <strong>{snapshot.entries.length}</strong> dari{' '}
                <strong>{snapshot.totalMatched ?? snapshot.entries.length}</strong> log cocok — dibatasi maks 50 KB
                {typeof snapshot.totalBytes === 'number' && snapshot.totalBytes > 0
                  ? ` (${(snapshot.totalBytes / 1024).toFixed(1)} KB)`
                  : ''}.
              </span>
            </div>
          )}

          {snapshot?.error && (
            <div className="px-3 py-2 rounded-xl bg-rose-950/40 border border-rose-500/35 text-[11px] text-rose-200 flex items-center gap-2">
              <AlertTriangle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
              <span>{snapshot.error}</span>
            </div>
          )}

          {streamStopReason && !isStreaming && (
            <div className="px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-[11px] text-slate-300 flex items-center gap-2">
              <Clock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>{formatStopReason(streamStopReason)}</span>
            </div>
          )}
        </div>

        {/* Log Viewer Terminal */}
        <div className="flex-1 overflow-y-auto bg-[#070b14] p-3 sm:p-4 font-mono text-[11px] space-y-1.5">
          {isFetching && snapshotEntries.length === 0 ? (
            <div className="py-16 flex flex-col items-center justify-center gap-2 text-slate-400">
              <RefreshCw className="w-5 h-5 animate-spin text-indigo-400" />
              <span className="text-xs font-sans">Menarik snapshot log langsung dari SSD booth...</span>
            </div>
          ) : filteredSnapshotEntries.length === 0 && filteredStreamLines.length === 0 ? (
            <div className="py-16 text-center text-slate-500 space-y-1 font-sans">
              <Terminal className="w-7 h-7 mx-auto text-slate-700 mb-2" />
              <p className="text-xs font-semibold text-slate-400">
                {snapshotEntries.length > 0 || streamLines.length > 0
                  ? 'Tidak ada entri log yang cocok dengan filter aktif'
                  : 'Belum ada entri log yang ditampilkan'}
              </p>
              <p className="text-[11px]">
                {snapshotEntries.length > 0 || streamLines.length > 0
                  ? 'Ubah filter level/kategori/pencarian atau klik "Muat Ulang Snapshot".'
                  : isBoothOnline
                  ? 'Klik "Muat Ulang Snapshot" atau "Mulai Live Stream" untuk memeriksa log booth.'
                  : 'Booth sedang offline — log hanya dapat ditarik saat booth terhubung via WebSocket.'}
              </p>
            </div>
          ) : (
            <>
              {filteredSnapshotEntries.map((entry, idx) => {
                const rowKey = entry.id || `snap_${idx}`;
                const hasStack = Boolean(entry.stack && entry.stack.trim());
                const isExpanded = Boolean(expandedStacks[rowKey]);
                return (
                  <div
                    key={rowKey}
                    className="p-2 rounded-lg bg-slate-900/60 border border-slate-800/80 hover:border-slate-700/90 transition"
                  >
                    <div className="flex items-start gap-2 flex-wrap sm:flex-nowrap">
                      <span className="text-[10px] text-slate-500 shrink-0 tabular-nums">
                        {formatEntryTime(entry)}
                      </span>
                      <span
                        className={`text-[9px] font-bold px-1.5 py-0.5 rounded border shrink-0 ${getLevelBadgeClass(
                          entry.level
                        )}`}
                      >
                        {String(entry.level || 'INFO').toUpperCase()}
                      </span>
                      <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-slate-800/90 text-slate-300 border border-slate-700 shrink-0">
                        {String(entry.category || 'SYSTEM').toUpperCase()}
                      </span>
                      <div className="flex-1 min-w-[200px] text-slate-100 whitespace-pre-wrap break-words leading-relaxed">
                        <span>{entry.message}</span>
                        {entry.code && (
                          <span className="ml-1.5 text-[10px] text-amber-300">[{entry.code}]</span>
                        )}
                        {entry.sessionId && (
                          <span className="ml-1.5 text-[10px] text-indigo-300">
                            #{entry.sessionId.slice(0, 12)}
                          </span>
                        )}
                        {entry.repeatCount && entry.repeatCount > 1 && (
                          <span className="ml-1.5 text-[10px] text-slate-400">
                            ×{entry.repeatCount}
                          </span>
                        )}
                      </div>
                      {hasStack && (
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedStacks((prev) => ({ ...prev, [rowKey]: !prev[rowKey] }))
                          }
                          className="text-[10px] text-slate-400 hover:text-indigo-300 flex items-center gap-0.5 shrink-0 cursor-pointer"
                        >
                          {isExpanded ? (
                            <ChevronDown className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5" />
                          )}
                          <span>Stack</span>
                        </button>
                      )}
                    </div>
                    {hasStack && isExpanded && (
                      <pre className="mt-2 p-2 rounded-md bg-black/50 border border-rose-500/20 text-[10px] text-rose-200/90 overflow-x-auto whitespace-pre-wrap break-words">
                        {entry.stack}
                      </pre>
                    )}
                  </div>
                );
              })}

              {filteredStreamLines.length > 0 && (
                <div className="py-2 flex items-center gap-2 text-[10px] uppercase tracking-wider text-emerald-400 font-bold">
                  <div className="h-px flex-1 bg-emerald-500/30" />
                  <span>Live Stream ({filteredStreamLines.length})</span>
                  <div className="h-px flex-1 bg-emerald-500/30" />
                </div>
              )}

              {filteredStreamLines.map((entry, idx) => {
                const rowKey = entry.id ? `live_${entry.id}_${idx}` : `live_${idx}`;
                const hasStack = Boolean(entry.stack && entry.stack.trim());
                const isExpanded = Boolean(expandedStacks[rowKey]);
                return (
                  <div
                    key={rowKey}
                    className="p-2 rounded-lg bg-emerald-950/15 border border-emerald-500/20 hover:border-emerald-500/40 transition"
                  >
                    <div className="flex items-start gap-2 flex-wrap sm:flex-nowrap">
                      <span className="text-[10px] text-slate-400 shrink-0 tabular-nums">
                        {formatEntryTime(entry)}
                      </span>
                      <span
                        className={`text-[9px] font-bold px-1.5 py-0.5 rounded border shrink-0 ${getLevelBadgeClass(
                          entry.level
                        )}`}
                      >
                        {String(entry.level || 'INFO').toUpperCase()}
                      </span>
                      <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-slate-800/90 text-slate-300 border border-slate-700 shrink-0">
                        {String(entry.category || 'SYSTEM').toUpperCase()}
                      </span>
                      <div className="flex-1 min-w-[200px] text-slate-100 whitespace-pre-wrap break-words leading-relaxed">
                        <span>{entry.message}</span>
                        {entry.code && (
                          <span className="ml-1.5 text-[10px] text-amber-300">[{entry.code}]</span>
                        )}
                        {entry.sessionId && (
                          <span className="ml-1.5 text-[10px] text-indigo-300">
                            #{entry.sessionId.slice(0, 12)}
                          </span>
                        )}
                        {entry.repeatCount && entry.repeatCount > 1 && (
                          <span className="ml-1.5 text-[10px] text-slate-400">
                            ×{entry.repeatCount}
                          </span>
                        )}
                      </div>
                      {hasStack && (
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedStacks((prev) => ({ ...prev, [rowKey]: !prev[rowKey] }))
                          }
                          className="text-[10px] text-slate-400 hover:text-indigo-300 flex items-center gap-0.5 shrink-0 cursor-pointer"
                        >
                          {isExpanded ? (
                            <ChevronDown className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5" />
                          )}
                          <span>Stack</span>
                        </button>
                      )}
                    </div>
                    {hasStack && isExpanded && (
                      <pre className="mt-2 p-2 rounded-md bg-black/50 border border-rose-500/20 text-[10px] text-rose-200/90 overflow-x-auto whitespace-pre-wrap break-words">
                        {entry.stack}
                      </pre>
                    )}
                  </div>
                );
              })}
              <div ref={listBottomRef} />
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-2.5 bg-slate-900/80 border-t border-slate-800 flex items-center justify-between text-[10px] text-slate-400 shrink-0">
          <span>
            Snapshot:{' '}
            <strong className="text-slate-200">
              {filteredSnapshotEntries.length === snapshotEntries.length
                ? snapshotEntries.length
                : `${filteredSnapshotEntries.length}/${snapshotEntries.length}`}
            </strong>{' '}
            • Live RAM: <strong className="text-slate-200">{streamLines.length}</strong> (maks 300)
          </span>
          <span className="font-mono text-slate-500">ESC untuk tutup</span>
        </div>
      </div>
    </div>
  );
};
