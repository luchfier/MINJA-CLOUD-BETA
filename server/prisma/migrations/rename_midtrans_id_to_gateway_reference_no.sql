-- Migrasi Aman (Zero Data Loss): Rename kolom `midtrans_id` -> `gateway_reference_no` pada tabel `payments`
-- Jalankan 1x pada PostgreSQL Supabase sebelum `prisma db push` agar histori transaksi lama tetap utuh.

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'payments'
      AND column_name = 'midtrans_id'
  ) AND NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'payments'
      AND column_name = 'gateway_reference_no'
  ) THEN
    ALTER TABLE public.payments RENAME COLUMN midtrans_id TO gateway_reference_no;
  END IF;
END $$;

