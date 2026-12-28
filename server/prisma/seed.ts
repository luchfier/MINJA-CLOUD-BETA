// minja-cloud/server/prisma/seed.ts
// Database seed untuk Minja Cloud Platform
// Membuat data awal: admin (dengan password aman dari SEED_ADMIN_PASSWORD / acak di production) & settings

import crypto from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import argon2 from 'argon2';

const prisma = new PrismaClient();

const ARGON2_CONFIG = {
  type: argon2.argon2id as const,
  memoryCost: 65536,
  timeCost: 3,
  parallelism: 4,
  hashLength: 32,
  saltLength: 16,
};

async function main(): Promise<void> {
  console.log('🌱 Seeding database Minja Cloud...\n');

  // 1. Admin awal (DILARANG memakai password lemah hardcoded di production)
  const existingAdmin = await prisma.admin.findFirst();
  if (!existingAdmin) {
    const adminUsername = (process.env.SEED_ADMIN_USERNAME || 'admin').trim() || 'admin';
    const envPassword = (process.env.SEED_ADMIN_PASSWORD || '').trim();
    const isProd = process.env.NODE_ENV === 'production';

    let initialPassword: string;
    let isGeneratedRandom = false;

    if (envPassword.length >= 8) {
      initialPassword = envPassword;
    } else if (envPassword.length > 0) {
      throw new Error('SEED_ADMIN_PASSWORD minimal harus 8 karakter.');
    } else if (isProd) {
      initialPassword = crypto.randomBytes(12).toString('base64url');
      isGeneratedRandom = true;
    } else {
      initialPassword = 'admin123';
    }

    const passwordHash = await argon2.hash(initialPassword, ARGON2_CONFIG);
    await prisma.admin.create({
      data: {
        username: adminUsername,
        passwordHash,
      },
    });

    if (isGeneratedRandom) {
      console.log(`✅ Admin produksi dibuat (Username: ${adminUsername})`);
      console.log(`🔑 Password acak satu kali: ${initialPassword}`);
      console.log('⚠️  SEGERA simpan password ini dan ganti setelah login pertama di Portal Owner.');
    } else if (envPassword) {
      console.log(`✅ Admin awal dibuat (Username: ${adminUsername}, menggunakan SEED_ADMIN_PASSWORD)`);
    } else {
      console.log(`✅ Admin development dibuat (Username: ${adminUsername}, Password: ${initialPassword})`);
    }
  } else {
    console.log('⏭️  Admin sudah ada, dilewati');
  }

  // 2. Settings (singleton)
  const existingSettings = await prisma.settings.findFirst();
  if (!existingSettings) {
    await prisma.settings.create({
      data: {
        boothName: 'MinjaPhotobooth',
        brandTitle: 'Minja Photobooth',
        welcomeText: 'Selamat datang di Minja Photobooth! 📸',
        primaryColor: '#6C5CE7',
        secondaryColor: '#A29BFE',
      },
    });
    console.log('✅ Pengaturan default berhasil dibuat');
  } else {
    console.log('⏭️  Pengaturan sudah ada, dilewati');
  }

  // 3. Paket & Promo bawaan TIDAK di-seed ke Cloud:
  // minja-cloud murni Management Hub; katalog paket sesi 100% dikelola lokal per unit booth minja-app.
  console.log('⏭️  Tidak ada seed paket/promo bawaan (paket dikelola lokal di masing-masing kiosk minja-app)');

  console.log('\n🎉 Inisialisasi database Minja Cloud selesai!');
}

main()
  .catch((e) => {
    console.error('❌ Terjadi kesalahan seed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
