#!/usr/bin/env node
// minja-cloud/server/scripts/generate-doku-rsa-keys.mjs
// Generator pasangan kunci RSA-2048 resmi untuk autentikasi SNAP BI B2B DOKU
// Jalankan: npm.cmd run doku:keygen

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const certsDir = path.resolve(__dirname, '../certs');
const privatePath = path.join(certsDir, 'doku-private.pem');
const publicPath = path.join(certsDir, 'doku-public.pem');

const forceOverwrite = process.argv.includes('--force');

if (!fs.existsSync(certsDir)) {
  fs.mkdirSync(certsDir, { recursive: true });
}

if ((fs.existsSync(privatePath) || fs.existsSync(publicPath)) && !forceOverwrite) {
  console.log('[DOKU Keygen] Pasangan kunci RSA sudah ada di folder certs/.');
  console.log('  - Private Key:', privatePath);
  console.log('  - Public Key :', publicPath);
  console.log('Gunakan flag --force jika ingin membuat ulang pasangan kunci baru.');
  process.exit(0);
}

const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: {
    type: 'spki',
    format: 'pem',
  },
  privateKeyEncoding: {
    type: 'pkcs8',
    format: 'pem',
  },
});

fs.writeFileSync(privatePath, privateKey, { mode: 0o600 });
fs.writeFileSync(publicPath, publicKey, { mode: 0o644 });

console.log('\n✅ [DOKU Keygen] Pasangan kunci RSA-2048 berhasil dibuat!\n');
console.log('1. Simpan Private Key secara rahasia di server VPS (jangan pernah commit ke Git):');
console.log(`   Path: ${privatePath}`);
console.log('   Tambahkan ke minja-cloud/server/.env:');
console.log('   DOKU_PRIVATE_KEY_PATH=./certs/doku-private.pem\n');
console.log('2. Salin & unggah PUBLIC KEY di bawah ini ke Dashboard DOKU (Settings -> API Keys / SNAP Public Key):\n');
console.log(publicKey);

