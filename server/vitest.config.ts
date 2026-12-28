import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    fileParallelism: false,
    setupFiles: ['./tests/setup.ts'],
    env: {
      DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/minjaphotobooth',
      DIRECT_URL: 'postgresql://postgres:postgres@localhost:5432/minjaphotobooth',
      NODE_ENV: 'test',
      JWT_SECRET: 'test-secret-key-that-is-at-least-32-chars-long',
      BOOTH_API_KEY: 'test-booth-key',
      LOG_LEVEL: 'silent',
      DOKU_IS_PRODUCTION: 'false',
      RESEND_API_KEY: '',
      SMTP_USER: '',
      SMTP_PASS: '',
      S3_ENDPOINT: '',
      S3_ACCESS_KEY: '',
      S3_SECRET_KEY: '',
    },
  },
});
