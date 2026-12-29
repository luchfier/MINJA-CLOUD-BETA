// minja-cloud/server/src/server.ts
// Entry point for Minja Cloud VPS Backend API (Graceful Shutdown SIGINT/SIGTERM + Crash Safety)

import 'dotenv/config';
import type { FastifyInstance } from 'fastify';
import { buildCloudApp } from './app.js';
import { getEnv } from './config/env.js';
import { humanLogger } from './utils/humanLogger.js';

const SHUTDOWN_TIMEOUT_MS = 10_000;

async function startServer() {
  let app: FastifyInstance | null = null;
  let isShuttingDown = false;

  const gracefulShutdown = async (signal: string, exitCode = 0): Promise<void> => {
    if (isShuttingDown) return;
    isShuttingDown = true;

    humanLogger.warn('VPS', `Menerima sinyal ${signal}. Menghentikan Minja Cloud secara bersih...`);

    const forceExitTimer = setTimeout(() => {
      console.error(`❌ Timeout shutdown (${SHUTDOWN_TIMEOUT_MS}ms) terlewati. Memaksa keluar.`);
      process.exit(exitCode || 1);
    }, SHUTDOWN_TIMEOUT_MS);
    if (forceExitTimer.unref) forceExitTimer.unref();

    try {
      if (app) {
        await app.close();
      }
      clearTimeout(forceExitTimer);
      humanLogger.info('VPS', 'Server HTTP, timer latar belakang, dan koneksi Prisma berhasil ditutup.');
      process.exit(exitCode);
    } catch (closeErr) {
      clearTimeout(forceExitTimer);
      console.error('❌ Error saat menutup server secara bersih:', closeErr);
      process.exit(1);
    }
  };

  process.on('SIGINT', () => {
    void gracefulShutdown('SIGINT', 0);
  });
  process.on('SIGTERM', () => {
    void gracefulShutdown('SIGTERM', 0);
  });
  process.on('unhandledRejection', (reason) => {
    console.error('⚠️ [VPS] Unhandled Promise Rejection:', reason);
  });
  process.on('uncaughtException', (err) => {
    console.error('❌ [VPS] Uncaught Exception — memulai graceful shutdown:', err);
    void gracefulShutdown('uncaughtException', 1);
  });

  try {
    app = await buildCloudApp();
    const env = getEnv();

    // Bind eksklusif ke loopback (127.0.0.1) agar backend hanya diakses melalui reverse proxy (Caddy/Nginx)
    const host = '127.0.0.1';
    const port = env.PORT || 3000;

    await app.listen({ port, host });

    humanLogger.server(`Minja Cloud VPS Platform AKTIF pada port ${port} (Host: ${host})`);
    humanLogger.info('VPS', `Environment   : ${env.NODE_ENV.toUpperCase()}`);
    humanLogger.info('VPS', `Owner Portal  : http://localhost:${port}/owner`);
    humanLogger.info('VPS', `Partner Portal: http://localhost:${port}/partner`);
    humanLogger.info('VPS', `Public Gallery: ${env.GALLERY_BASE_URL}`);
  } catch (err: any) {
    console.error('❌ Gagal menjalankan Minja Cloud Server:', err);
    process.exit(1);
  }
}

startServer();
