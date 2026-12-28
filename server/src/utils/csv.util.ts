// server/src/utils/csv.util.ts
// Utilitas tunggal untuk sanitasi sel CSV (anti Formula Injection Excel =/+/-/@ dan RFC 4180 escaping)

/**
 * Meng-escape nilai sel CSV secara aman:
 * - Mengganti newline menjadi spasi agar tidak memecah baris CSV
 * - Menetralkan karakter awal formula spreadsheet (=, +, -, @, tab, CR) dengan awalan apostrof (')
 *   kecuali literal '-' tunggal (placeholder kosong)
 * - Menggandakan tanda kutip ganda sesuai RFC 4180
 */
export function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '""';
  let str = String(value).replace(/\r\n/g, ' ').replace(/[\r\n]/g, ' ');
  if (str !== '-' && /^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
}
