// src/routes/system.routes.ts
// System endpoints: health check & version info Minja Cloud VPS

import fs from 'node:fs';
import type { FastifyInstance } from 'fastify';
import { sendSuccess } from '../middleware/error.middleware.js';

function readServerPackageVersion(): string {
  try {
    const pkgUrl = new URL('../../package.json', import.meta.url);
    const parsed = JSON.parse(fs.readFileSync(pkgUrl, 'utf8'));
    if (typeof parsed?.version === 'string' && parsed.version.trim()) {
      return parsed.version.trim();
    }
  } catch {
    // Fallback aman bila file tidak dapat dibaca
  }
  return '0.8.0-beta.1';
}

const APP_VERSION = readServerPackageVersion();
const startTime = Date.now();

export async function systemRoutes(app: FastifyInstance): Promise<void> {
  const prisma = app.prisma;

  /**
   * GET /api
   * Root API Welcome info
   */
  app.get('/api', async (_request, reply) => {
    sendSuccess(reply, {
      name: 'Minja Cloud Platform API Server',
      version: APP_VERSION,
      status: 'online',
      healthCheck: '/api/system/health',
    });
  });

  /**
   * GET /api/system/health
   * Health check endpoint — tidak memerlukan autentikasi.
   */
  app.get('/api/system/health', async (_request, reply) => {
    let dbStatus: 'connected' | 'disconnected' = 'disconnected';

    try {
      await prisma.$queryRaw`SELECT 1`;
      dbStatus = 'connected';
    } catch {
      dbStatus = 'disconnected';
    }

    const uptimeSeconds = Math.floor((Date.now() - startTime) / 1000);

    sendSuccess(reply, {
      status: dbStatus === 'connected' ? 'ok' : 'degraded',
      database: dbStatus,
      uptime: uptimeSeconds,
      version: APP_VERSION,
    });
  });
}
