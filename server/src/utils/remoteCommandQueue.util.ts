// src/utils/remoteCommandQueue.util.ts
// Antrean perintah kontrol jarak jauh per booth (Remote Reset & Remote Bypass) via Heartbeat
// Dilengkapi TTL 15 menit & batas maksimum agar perintah basi tidak dieksekusi saat booth lama offline dan tidak membocorkan RAM.

export type RemoteCommandType = 'RESET_SESSION' | 'BYPASS_PAYMENT';

export interface PendingRemoteCommand {
  id: string;
  type: RemoteCommandType;
  reason: string;
  requestedBy: string;
  createdAt: string;
}

const MAX_COMMANDS_PER_KIOSK = 10;
const MAX_KIOSK_QUEUES = 500;
const REMOTE_COMMAND_TTL_MS = 15 * 60 * 1000; // 15 menit
const pendingRemoteCommands = new Map<string, PendingRemoteCommand[]>();

function isCommandFresh(cmd: PendingRemoteCommand, nowMs: number): boolean {
  const ts = Date.parse(cmd.createdAt);
  if (Number.isNaN(ts)) return true;
  return nowMs - ts <= REMOTE_COMMAND_TTL_MS;
}

function pruneExpiredQueues(nowMs: number): void {
  for (const [kioskId, cmds] of pendingRemoteCommands.entries()) {
    const fresh = cmds.filter((c) => isCommandFresh(c, nowMs));
    if (fresh.length === 0) {
      pendingRemoteCommands.delete(kioskId);
    } else if (fresh.length !== cmds.length) {
      pendingRemoteCommands.set(kioskId, fresh);
    }
  }
}

export function queueRemoteCommand(kioskId: string, cmd: PendingRemoteCommand): void {
  if (!kioskId) return;
  const nowMs = Date.now();
  if (pendingRemoteCommands.size >= MAX_KIOSK_QUEUES) {
    pruneExpiredQueues(nowMs);
    if (pendingRemoteCommands.size >= MAX_KIOSK_QUEUES && !pendingRemoteCommands.has(kioskId)) {
      const oldestKey = pendingRemoteCommands.keys().next().value;
      if (oldestKey !== undefined) pendingRemoteCommands.delete(oldestKey);
    }
  }

  const existing = (pendingRemoteCommands.get(kioskId) || []).filter((c) => isCommandFresh(c, nowMs));
  existing.push(cmd);
  if (existing.length > MAX_COMMANDS_PER_KIOSK) {
    existing.splice(0, existing.length - MAX_COMMANDS_PER_KIOSK);
  }
  pendingRemoteCommands.set(kioskId, existing);
}

export function popRemoteCommands(kioskId: string): PendingRemoteCommand[] {
  if (!kioskId) return [];
  const cmds = pendingRemoteCommands.get(kioskId);
  if (!cmds || cmds.length === 0) return [];
  pendingRemoteCommands.delete(kioskId);
  const nowMs = Date.now();
  return cmds.filter((c) => isCommandFresh(c, nowMs));
}

export function clearRemoteCommands(kioskId: string): void {
  if (!kioskId) return;
  pendingRemoteCommands.delete(kioskId);
}
