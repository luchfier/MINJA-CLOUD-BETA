/**
 * Membangun tautan publik Galeri 48 Jam sesuai lingkungan berjalan:
 * - Di host produksi -> selalu mengarah ke domain resmi gallery.minja.my.id
 * - Di localhost / 127.0.0.1 -> mengarah ke origin lokal untuk pengujian
 */
export function buildGalleryShareUrl(sessionId: string, galleryToken?: string | null): string {
  const isLocal =
    typeof window !== 'undefined' &&
    (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');
  const baseUrl = isLocal ? window.location.origin : 'https://gallery.minja.my.id';
  const tokenQuery = galleryToken ? `?token=${encodeURIComponent(galleryToken)}` : '';
  return `${baseUrl}/s/${encodeURIComponent(sessionId)}${tokenQuery}`;
}

