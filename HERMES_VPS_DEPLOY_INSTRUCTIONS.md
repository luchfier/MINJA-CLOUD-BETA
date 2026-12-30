# Instruksi Deployment Otonom — Hermes Agent di Linux VPS (`minja-cloud`)

Dokumen ini adalah SOP eksekusi resmi untuk **Hermes Agent** yang berjalan di server Linux VPS (Ubuntu 22.04/24.04 LTS) guna melakukan **fresh install maupun update produksi** **Minja Cloud Platform** secara aman, idempoten, dan tanpa kehilangan data (*zero data loss*).

---

## 0. Identitas Target & Larangan Mutlak (Hard Guardrails)

- **Repositori Resmi:** `https://github.com/luchfier/MINJA-CLOUD-BETA.git` (branch: `main`)
- **Target Commit Minimum:** `54d09fe` (mencakup Fase 1–5 hardening, 10 indeks hemat egress Supabase, `POST /api/kiosk/upload-urls` R2 presigned, **DOKU Dual Mode Checkout QRIS tanpa Merchant ID/SNAP BI**, iOS Safari/ZIP streaming, Mobile Gallery autoplay/borderless video, expiry & operator hardening).
- **Direktori Default VPS:** `/var/www/minja-cloud` *(deteksi lebih dulu path eksisting via PM2 sebelum membuat folder baru)*.
- **Nama Proses PM2:** `minja-cloud` (port internal `127.0.0.1:3000`).
- **3 Domain Resmi (TIDAK BOLEH DITAMBAH SUBDOMAIN LAIN):**
  - `minja.my.id` (dan `www.minja.my.id`) → Landing Page publik
  - `gallery.minja.my.id` → Mobile Web Gallery pelanggan (48 jam)
  - `rich.minja.my.id` → Management Hub (`/` otomatis ke `/partner`, `/owner`, `/operator`)

### ATURAN KERAS UNTUK HERMES AGENT (DILARANG DILANGGAR)
1. **JANGAN PERNAH menimpa, menghapus, atau mencetak isi secret** dari `server/.env` atau `server/certs/doku-private.pem` ke terminal log maupun balasan chat (hanya boleh menyebutkan status `SET` / `KOSONG`).
2. **JANGAN PERNAH menjalankan `prisma db push --force-reset`, `DROP TABLE`, atau `DROP COLUMN`**. Selalu jalankan migrasi SQL rename kolom aman (`rename_midtrans_id_to_gateway_reference_no.sql`) **sebelum** `npx prisma db push`.
3. **JANGAN PERNAH mengarang kredensial/API key dummy** di `.env` produksi. Jika kredensial wajib (`DATABASE_URL`, `S3_*`, `DOKU_*`, `RESEND_API_KEY`) belum ada, **BERHENTI di langkah tersebut dan minta nilainya ke user**.
4. **JANGAN PERNAH menjalankan `prisma:seed`** jika database sudah pernah dipakai (hanya untuk database baru yang masih kosong, dan wajib memakai `SEED_ADMIN_PASSWORD` kuat ≥12 karakter).
5. **JANGAN mengedit kode sumber aplikasi langsung di VPS.** Jika `git status --short` kotor, simpan diff/backup lalu konfirmasi ke user sebelum `git pull`.
6. **WAJIB menjalankan `sudo nginx -t`** sebelum `sudo systemctl reload nginx`.

---

## Fase 1 — Pre-Flight Inspection & Backup Aman

Jalankan pemeriksaan awal ini untuk mengetahui apakah VPS adalah **Update Eksisting** atau **Fresh Install**:

```bash
echo "=== SYSTEM & RUNTIME ==="
uname -a
node -v || echo "NODE_MISSING"
npm -v || echo "NPM_MISSING"
pm2 -v || echo "PM2_MISSING"
nginx -v 2>&1 || echo "NGINX_MISSING"
df -h /
free -m

echo "=== DETECT EXISTING DEPLOYMENT ==="
pm2 describe minja-cloud 2>/dev/null | grep -E "script path|exec cwd|status|restarts" || echo "PM2_APP_NOT_FOUND"
ls -la /var/www/minja-cloud 2>/dev/null || echo "DEFAULT_DIR_NOT_FOUND"
```

### Prasyarat Minimum
- **Node.js wajib `>= 20.0.0`**. Jika belum terpasang atau < 20, pasang terlebih dahulu:
  ```bash
  sudo apt update
  sudo apt install -y curl git unzip nginx certbot python3-certbot-nginx build-essential
  curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
  sudo apt install -y nodejs
  sudo npm install -g pm2
  ```
- Pastikan **ruang disk kosong ≥ 2 GB** dan **RAM tersedia ≥ 512 MB** (jika RAM VPS ≤ 1 GB tanpa swap, beri tahu user atau pastikan swap aktif sebelum `npm ci` / `vite build`).

### Backup Wajib Sebelum Update (Jika Folder Sudah Ada)
Catat commit lama (untuk rollback) dan cadangkan `.env` + `certs/`:

```bash
APP_DIR="/var/www/minja-cloud"
BACKUP_DIR="/tmp/minja-backup-$(date +%Y%m%d-%H%M%S)"
mkdir -p "$BACKUP_DIR"

if [ -d "$APP_DIR/.git" ]; then
  git -C "$APP_DIR" rev-parse HEAD > "$BACKUP_DIR/prev_commit.txt"
  git -C "$APP_DIR" status --short > "$BACKUP_DIR/git_status.txt"
  echo "PREV_COMMIT=$(cat "$BACKUP_DIR/prev_commit.txt")"
fi

if [ -f "$APP_DIR/server/.env" ]; then
  cp -p "$APP_DIR/server/.env" "$BACKUP_DIR/server.env.bak"
  chmod 600 "$BACKUP_DIR/server.env.bak"
  echo "ENV_BACKED_UP=OK"
fi

if [ -d "$APP_DIR/server/certs" ]; then
  cp -rp "$APP_DIR/server/certs" "$BACKUP_DIR/certs.bak"
  chmod -R 600 "$BACKUP_DIR/certs.bak"/* 2>/dev/null || true
  echo "CERTS_BACKED_UP=OK"
fi
```

> **Gate Fase 1:** Jika `$BACKUP_DIR/git_status.txt` tidak kosong (ada file source yang dimodifikasi manual di VPS), **HENTIKAN** dan laporkan daftar filenya ke user sebelum melanjutkan `git pull`.

---

## Fase 2 — Clone atau Update Kode Terbaru dari GitHub

```bash
APP_DIR="/var/www/minja-cloud"

if [ -d "$APP_DIR/.git" ]; then
  cd "$APP_DIR"
  git fetch origin main
  git checkout main
  git pull --ff-only origin main
else
  sudo mkdir -p /var/www
  sudo chown -R "$USER:$USER" /var/www
  git clone https://github.com/luchfier/MINJA-CLOUD-BETA.git "$APP_DIR"
  cd "$APP_DIR"
fi

git log -n 2 --oneline
```

> **Gate Fase 2:** Pastikan `HEAD` berada di commit `54d09fe` atau lebih baru, dan file `server/prisma/migrations/rename_midtrans_id_to_gateway_reference_no.sql` ada di disk.

---

## Fase 3 — Audit & Lengkapi `server/.env` (Tanpa Membocorkan Secret)

Jika `server/.env` belum ada (fresh install), salin dari template:
```bash
cd /var/www/minja-cloud/server
if [ ! -f .env ]; then
  cp .env.example .env
  chmod 600 .env
fi
```

Jalankan skrip audit non-destruktif berikut (HANYA mencetak status `SET`/`MISSING`, **nol secret yang dicetak**):
```bash
node -e '
const fs = require("fs");
const raw = fs.readFileSync("/var/www/minja-cloud/server/.env", "utf8");
const env = {};
for (const line of raw.split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
  if (m) env[m[1]] = m[2].replace(/^["'\'']|["'\'']$/g, "");
}
const keys = [
  "DATABASE_URL", "DIRECT_URL", "NODE_ENV", "PORT", "JWT_SECRET",
  "GALLERY_BASE_URL", "TRUST_CLOUDFLARE_PROXY",
  "S3_ENDPOINT", "S3_ACCESS_KEY", "S3_SECRET_KEY", "S3_BUCKET_NAME", "S3_REGION",
  "R2_PUBLIC_DOMAIN", "R2_USE_SIGNED_URLS",
  "DOKU_MODE", "DOKU_CHECKOUT_METHODS",
  "DOKU_IS_PRODUCTION", "DOKU_CLIENT_ID", "DOKU_SECRET_KEY", "DOKU_MERCHANT_ID",
  "DOKU_TERMINAL_ID", "DOKU_PRIVATE_KEY_PATH", "DOKU_WEBHOOK_BASE_URL",
  "RESEND_API_KEY", "RESEND_FROM"
];
for (const k of keys) {
  const v = env[k] || "";
  const isPlaceholder = /ganti_dengan|your_|<.*>|change_me/i.test(v);
  let note = v ? (isPlaceholder ? "PLACEHOLDER" : "SET") : "MISSING";
  if (k === "DATABASE_URL" && v) {
    note += v.includes("connection_limit=1") ? " (WARN: connection_limit=1 -> ubah ke 5!)" : " (OK)";
  }
  if (k === "R2_USE_SIGNED_URLS" || k === "NODE_ENV" || k === "TRUST_CLOUDFLARE_PROXY" || k === "DOKU_MODE" || k === "DOKU_CHECKOUT_METHODS" || k === "DOKU_IS_PRODUCTION" || k === "PORT") {
    note += ` [${v || "unset"}]`;
  }
  console.log(`${k.padEnd(26)} : ${note}`);
}
'
```

### Aturan Perbaikan `.env` yang Boleh Dilakukan Otomatis oleh Hermes
1. Pastikan `NODE_ENV="production"` dan `PORT=3000`.
2. Pastikan `GALLERY_BASE_URL="https://gallery.minja.my.id"`.
3. Pastikan `R2_USE_SIGNED_URLS="true"` (wajib agar galeri kompatibel dengan bucket R2 Privat).
4. Jika `DATABASE_URL` memakai Supabase Pooler (`:6543`) dengan `connection_limit=1`, ubah menjadi `connection_limit=5` (mencegah antrean/timeout pada request paralel).
5. Set `TRUST_CLOUDFLARE_PROXY="true"` **HANYA** jika seluruh domain melewati Cloudflare Proxy (orange cloud) / Cloudflare Tunnel; jika koneksi langsung ke IP VPS via Nginx, set `"false"`.
6. **DOKU Dual Mode (Checkout QRIS tanpa Merchant ID / SNAP BI):**
   - Jika `DOKU_MODE` belum ada di `server/.env`, tambahkan:
     ```env
     DOKU_MODE="checkout"
     DOKU_CHECKOUT_METHODS="QRIS"
     ```
   - Di mode `checkout`, **hanya `DOKU_CLIENT_ID` dan `DOKU_SECRET_KEY` yang wajib terisi** (`DOKU_MERCHANT_ID` dan `certs/doku-private.pem` bersifat opsional / khusus mode `snap`).
7. Pastikan `chmod 600 /var/www/minja-cloud/server/.env`.

### Kondisi STOP & Minta Input User
- Jika `DATABASE_URL`, `DIRECT_URL`, `JWT_SECRET`, atau `S3_*` berstatus `MISSING`/`PLACEHOLDER` → **berhenti dan minta kredensial asli ke user**.
- Jika `DOKU_MODE="snap"` secara eksplisit tetapi `server/certs/doku-private.pem` belum ada:
  ```bash
  cd /var/www/minja-cloud/server
  npm run doku:keygen
  chmod 600 certs/doku-private.pem
  # Tampilkan HANYA PUBLIC KEY agar user bisa upload ke Dashboard DOKU:
  cat certs/doku-public.pem
  ```
  *(DILARANG mencetak `certs/doku-private.pem`! Jika `DOKU_MODE="checkout"` atau `"auto"` tanpa Merchant ID, langkah RSA keygen ini TIDAK diperlukan.)*

---

## Fase 4 — Install Dependensi, Migrasi DB Aman, & Build Server + Frontend

> **PENTING:** Folder `frontend/dist` tidak di-commit ke Git. Keduanya (`server` dan `frontend`) **WAJIB** di-install dan di-build di VPS.

```bash
set -e
cd /var/www/minja-cloud

echo "=== 1. Install dependencies (server & frontend) ==="
npm --prefix server ci
npm --prefix frontend ci

echo "=== 2. Generate Prisma Client ==="
cd /var/www/minja-cloud/server
npx prisma generate

echo "=== 3. Zero-Data-Loss SQL Rename (midtrans_id -> gateway_reference_no, idempoten) ==="
npx prisma db execute \
  --file prisma/migrations/rename_midtrans_id_to_gateway_reference_no.sql \
  --schema prisma/schema.prisma

echo "=== 4. Sync Prisma Schema + 10 Indeks Baru ke Supabase (TANPA --accept-data-loss) ==="
npx prisma db push

echo "=== 5. Build Produksi Server (tsc) + Frontend (tsc & vite build) ==="
cd /var/www/minja-cloud
npm run build

echo "=== 6. Verifikasi Artefak Build ==="
test -f /var/www/minja-cloud/server/dist/server.js && echo "SERVER_DIST=OK"
test -f /var/www/minja-cloud/frontend/dist/index.html && echo "FRONTEND_DIST=OK"
```

> **Catatan Jika `npx prisma db push` Berhenti dengan Peringatan Data Loss:**
> **JANGAN** tambahkan `--accept-data-loss` secara sepihak! Salin pesan peringatannya dan konfirmasi ke user terlebih dahulu.

> **Hanya untuk Fresh Install (Database 100% Kosong):**
> Jika tabel `admins` masih kosong, minta password kuat (≥12 karakter) ke user lalu jalankan:
> ```bash
> cd /var/www/minja-cloud/server
> SEED_ADMIN_PASSWORD="<PASSWORD_DARI_USER>" npm run prisma:seed
> ```

---

## Fase 5 — Verifikasi / Konfigurasi Nginx Multi-Domain & SSL

Cek apakah konfigurasi Nginx sudah terpasang:
```bash
ls -la /etc/nginx/sites-enabled/
sudo nginx -t
```

### Jika Update Eksisting
Periksa file `/etc/nginx/sites-available/minja-cloud` (atau konfigurasi aktif untuk `gallery.minja.my.id`, `minja.my.id`, `rich.minja.my.id`) dan pastikan 3 hal penting ini terpenuhi:
1. `root /var/www/minja-cloud/frontend/dist;` terpasang di ketiga server block.
2. Pada blok `gallery.minja.my.id` di `location /api/`: terdapat `proxy_read_timeout 120s;` dan `proxy_buffering off;` (agar streaming unduhan ZIP besar di HP iOS/Android tidak timeout atau ter-buffer di Nginx).
3. `location /` pada ketiga domain memiliki `try_files $uri $uri/ /index.html;` (SPA routing).

### Jika Fresh Install (Belum Ada Config Nginx)
Buat `/etc/nginx/sites-available/minja-cloud`:

```nginx
# 1. LANDING PAGE PUBLIK — minja.my.id
server {
    listen 80;
    server_name minja.my.id www.minja.my.id;
    root /var/www/minja-cloud/frontend/dist;
    index index.html;

    gzip on;
    gzip_types text/plain text/css application/json application/javascript text/xml application/xml text/javascript image/svg+xml;

    location /api/ {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_cache_bypass $http_upgrade;
        client_max_body_size 10M;
    }

    location /storage/ {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        expires 1d;
        add_header Cache-Control "public, no-transform";
    }

    location / {
        try_files $uri $uri/ /index.html;
    }
}

# 2. MOBILE WEB GALLERY — gallery.minja.my.id
server {
    listen 80;
    server_name gallery.minja.my.id;
    root /var/www/minja-cloud/frontend/dist;
    index index.html;

    gzip on;
    gzip_types text/plain text/css application/json application/javascript text/xml application/xml text/javascript image/svg+xml;

    location /api/ {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_buffering off;
        proxy_read_timeout 120s;
        client_max_body_size 10M;
    }

    location /storage/ {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        expires 1d;
        add_header Cache-Control "public, no-transform";
    }

    location / {
        try_files $uri $uri/ /index.html;
    }
}

# 3. MANAGEMENT PORTALS (Partner, Owner, Operator) — rich.minja.my.id
server {
    listen 80;
    server_name rich.minja.my.id;
    root /var/www/minja-cloud/frontend/dist;
    index index.html;

    gzip on;
    gzip_types text/plain text/css application/json application/javascript text/xml application/xml text/javascript image/svg+xml;

    location /api/ {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 90s;
        client_max_body_size 10M;
    }

    location /storage/ {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        expires 1d;
        add_header Cache-Control "public, no-transform";
    }

    location / {
        try_files $uri $uri/ /index.html;
    }
}
```

Aktifkan, uji, dan reload (serta pasang SSL jika belum ada sertifikat):
```bash
sudo ln -sf /etc/nginx/sites-available/minja-cloud /etc/nginx/sites-enabled/minja-cloud
sudo nginx -t
sudo systemctl reload nginx

# Hanya jika sertifikat HTTPS belum terpasang:
# sudo certbot --nginx -d minja.my.id -d www.minja.my.id -d gallery.minja.my.id -d rich.minja.my.id
```

---

## Fase 6 — Start / Restart PM2 dengan `--update-env`

```bash
cd /var/www/minja-cloud

if pm2 describe minja-cloud >/dev/null 2>&1; then
  pm2 restart ecosystem.config.cjs --update-env
else
  pm2 start ecosystem.config.cjs
  pm2 save
  echo "INFO: Jalankan perintah startup PM2 bila belum pernah diset (pm2 startup)"
fi

sleep 3
pm2 status
pm2 logs minja-cloud --lines 40 --nostream
```

---

## Fase 7 — Verifikasi Wajib Pasca-Deploy (Semua Gate Harus PASS)

Jalankan seluruh pengujian smoke-check berikut setelah PM2 menyala:

```bash
echo "=== CHECK 1: PM2 Online & Tidak Crash-Loop ==="
pm2 jlist | node -e '
const list = JSON.parse(require("fs").readFileSync(0, "utf8"));
const app = list.find((p) => p.name === "minja-cloud");
if (!app) { console.error("FAIL: minja-cloud not found"); process.exit(1); }
console.log(`PM2_STATUS=${app.pm2_env.status} | RESTARTS=${app.pm2_env.restart_time} | MEM_MB=${Math.round((app.monit?.memory||0)/1048576)}`);
if (app.pm2_env.status !== "online") process.exit(1);
'

echo "=== CHECK 2: Backend /health (Harus HTTP 200) ==="
curl -sS -w "\nHTTP_CODE=%{http_code}\n" http://127.0.0.1:3000/health

echo "=== CHECK 3: Endpoint Baru POST /api/kiosk/upload-urls (WAJIB 401, BUKAN 404!) ==="
UPLOAD_CODE=$(curl -sS -o /tmp/upload_check.out -w "%{http_code}" -X POST http://127.0.0.1:3000/api/kiosk/upload-urls -H "Content-Type: application/json" -d '{}')
echo "UPLOAD_URLS_HTTP=$UPLOAD_CODE | BODY=$(cat /tmp/upload_check.out)"
rm -f /tmp/upload_check.out
test "$UPLOAD_CODE" = "401" && echo "UPLOAD_URLS_ROUTE=PASS" || echo "UPLOAD_URLS_ROUTE=FAIL"

echo "=== CHECK 4: Public HTTPS Domains (Harus HTTP 200) ==="
for url in "https://minja.my.id" "https://gallery.minja.my.id" "https://rich.minja.my.id"; do
  CODE=$(curl -sS -L -o /dev/null -w "%{http_code}" --max-time 10 "$url" || echo "ERR")
  echo "$url -> HTTP $CODE"
done
```

### Kriteria Lulus Deploy
- `PM2_STATUS=online` dan tidak terjadi restart berulang di log.
- `GET http://127.0.0.1:3000/health` → `HTTP 200` dengan `"status":"ok"`.
- `POST http://127.0.0.1:3000/api/kiosk/upload-urls` → **`HTTP 401`** (membuktikan route presigned R2 baru sudah aktif & dilindungi `X-Booth-Key`; jika masih `404` berarti build/PM2 masih menjalankan versi lama!).
- Seluruh 3 domain HTTPS mengembalikan `HTTP 200`.

---

## Fase 8 — Prosedur Rollback Darurat (Jika Deploy Gagal)

Jika `pm2` crash-loop atau build gagal fatal dan tidak bisa langsung diperbaiki:
```bash
APP_DIR="/var/www/minja-cloud"
PREV_COMMIT=$(cat "$BACKUP_DIR/prev_commit.txt")
cd "$APP_DIR"
git checkout "$PREV_COMMIT"
[ -f "$BACKUP_DIR/server.env.bak" ] && cp -p "$BACKUP_DIR/server.env.bak" "$APP_DIR/server/.env"
npm --prefix server ci && npm --prefix frontend ci
cd "$APP_DIR/server" && npx prisma generate
cd "$APP_DIR" && npm run build
pm2 restart ecosystem.config.cjs --update-env
```
*(Catatan: rename kolom `midtrans_id -> gateway_reference_no` bersifat maju; jangan membatalkan migrasi DB tanpa instruksi user.)*

---

## Fase 9 — Checklist Manual di Dashboard Eksternal (Laporkan ke User)

Setelah VPS hijau, ingatkan user untuk memastikan 2 hal di dashboard eksternal (di luar akses shell VPS):
1. **Cloudflare R2 → Bucket `minjaphotobooth` → Settings → CORS Policy** (wajib agar iOS Safari bisa unduh/share langsung dari `gallery.minja.my.id`):
   ```json
   [
     {
       "AllowedOrigins": ["https://gallery.minja.my.id", "https://rich.minja.my.id"],
       "AllowedMethods": ["GET", "HEAD", "PUT"],
       "AllowedHeaders": ["*"],
       "ExposeHeaders": ["ETag", "Content-Length"],
       "MaxAgeSeconds": 3600
     }
   ]
   ```
   Setelah semua booth memakai `minja-app` v2.0.0 dan `R2_USE_SIGNED_URLS="true"`, akses publik bucket R2 dapat dinonaktifkan (*Private*).
2. **DOKU Dashboard (jika QRIS DOKU diaktifkan):**
   - **Mode `checkout` (Direkomendasikan — tanpa Merchant ID / ASPI SNAP BI):** Buka **DOKU Dashboard → Settings → Payment Settings → QRIS → Edit/Konfigurasi**, lalu pasang **Payment Notification URL** ke `https://rich.minja.my.id/api/payments/doku/checkout-webhook`.
   - **Mode `snap` (Opsional jika Merchant ID SNAP BI sudah disetujui):** Upload `doku-public.pem` ke DOKU Dashboard dan arahkan Callback/Notification URL ke `https://rich.minja.my.id/api/payments/doku/webhook`.

---

## Fase 10 — Format Laporan Akhir dari Hermes Agent ke User

Setelah seluruh fase selesai, kirim laporan ringkas ini ke user (**tanpa menyertakan nilai secret/token apa pun**):

```markdown
## Laporan Deploy Minja Cloud VPS
- **Status:** SUKSES / GAGAL
- **Direktori & Commit:** `/var/www/minja-cloud` (`<prev_sha>` → `<new_sha>`)
- **Database:** SQL rename kolom (`OK/Skipped`), `prisma db push` (`OK`)
- **Build:** `server/dist` (`OK`), `frontend/dist` (`OK`)
- **PM2:** `minja-cloud` (`online`, RAM `XX MB`, restarts `X`)
- **Verifikasi Endpoint:**
  - `/health`: HTTP `200`
  - `POST /api/kiosk/upload-urls`: HTTP `401` (route aktif)
  - `minja.my.id` / `gallery.minja.my.id` / `rich.minja.my.id`: HTTP `200`
- **Aksi Manual Tersisa (bila ada):** Cloudflare R2 CORS / DOKU Public Key / variabel `.env` yang masih kosong
```
