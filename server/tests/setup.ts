// tests/setup.ts
// Global Setup & Rule 8 Security Guard untuk Vitest Minja Cloud Server
// Memastikan automated test TIDAK PERNAH menyentuh live Supabase (DATABASE_URL/DIRECT_URL),
// live Cloudflare R2, live DOKU Production, maupun live Resend/SMTP.

const BLOCKED_DB_PATTERNS = [
  /supabase\.co/i,
  /supabase\.com/i,
  /pooler\.supabase/i,
  /neon\.tech/i,
  /rds\.amazonaws\.com/i,
];

function isLocalhostDbUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
  } catch {
    return false;
  }
}

export function assertSafeTestEnvironment(envObj: Record<string, string | undefined> = process.env): void {
  const urlsToCheck: Array<[string, string | undefined]> = [
    ['DATABASE_URL', envObj.DATABASE_URL],
    ['DIRECT_URL', envObj.DIRECT_URL],
  ];

  for (const [key, val] of urlsToCheck) {
    if (!val || !val.trim()) continue;
    const isBlockedHost = BLOCKED_DB_PATTERNS.some((re) => re.test(val));
    if (isBlockedHost || !isLocalhostDbUrl(val)) {
      throw new Error(
        `[RULE 8 SECURITY GUARD] Automated test DILARANG KERAS memakai ${key} non-lokal / live cloud (${val})! ` +
          `Gunakan PostgreSQL lokal (postgresql://postgres:postgres@localhost:5432/minja_test).`
      );
    }
  }

  // Netralkan kredensial eksternal live agar test tidak pernah menembak Resend/SMTP/DOKU Prod/R2 nyata
  if (envObj.DOKU_IS_PRODUCTION === 'true') {
    envObj.DOKU_IS_PRODUCTION = 'false';
  }
  if (envObj.RESEND_API_KEY) {
    envObj.RESEND_API_KEY = '';
  }
  if (envObj.SMTP_USER || envObj.SMTP_PASS) {
    envObj.SMTP_USER = '';
    envObj.SMTP_PASS = '';
  }
  if (envObj.S3_ENDPOINT && /r2\.cloudflarestorage\.com|amazonaws\.com/i.test(envObj.S3_ENDPOINT)) {
    envObj.S3_ENDPOINT = '';
    envObj.S3_ACCESS_KEY = '';
    envObj.S3_SECRET_KEY = '';
  }
}

assertSafeTestEnvironment(process.env);
