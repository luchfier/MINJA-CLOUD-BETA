import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { PublicBrandingConfig } from '../types/theme';
import { getApiBaseUrl } from '../services/cloudApi';

export const defaultBranding: PublicBrandingConfig = {
  boothName: 'MinjaBooth',
  tagline: 'Momen Istimewa, Abadi Bersama',
  logoUrl: '',
  wallpaperUrl: '',
  primaryColor: '#F59E0B',      // Amber/Gold
  accentColor: '#38BDF8',       // Sky Blue
  whatsappNumber: '6281321699090',
  instagramHandle: '@minjabooth',
  studioAddress: 'Lokasi Booth Minja Studio',
  promoHeadline: 'Abadikan Momen Terbaik dengan Kualitas Studio Lab',
  promoSubheadline:
    'Nikmati pengalaman berfoto mandiri tanpa canggung. Cetak foto fisik standar studio 10×15 cm tahan air dalam hitungan detik, pilihan frame strip eksklusif, plus unduhan digital langsung ke smartphone Anda.',
  galleryEnabled: true,
  emailDeliveryEnabled: true,
  livePhotoEnabled: true,
};

interface ThemeContextValue {
  branding: PublicBrandingConfig;
  updateBranding: (newBranding: Partial<PublicBrandingConfig>) => void;
  resetBranding: () => void;
}

const ThemeContext = createContext<ThemeContextValue | undefined>(undefined);

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [branding, setBranding] = useState<PublicBrandingConfig>(() => {
    try {
      const saved = localStorage.getItem('minja_public_branding');
      if (!saved) return defaultBranding;
      const parsed = JSON.parse(saved);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return defaultBranding;
      }
      // Jangan kunci halaman galeri dari cache localStorage basi (tunggu konfirmasi live /api/settings)
      return {
        ...defaultBranding,
        ...parsed,
        galleryEnabled: true,
      };
    } catch {
      return defaultBranding;
    }
  });

  useEffect(() => {
    // Portal manajemen (rich.minja.my.id atau rute manajemen di localhost) tidak memakai tema publik -> hemat egress /api/settings.
    // Khusus minja.my.id/partner (halaman publik Kemitraan Kafe), tetap memuat branding publik!
    if (typeof window !== 'undefined') {
      const host = window.location.hostname.toLowerCase();
      const pathname = window.location.pathname.toLowerCase();
      const isMainBrandDomain = host === 'minja.my.id' || host === 'www.minja.my.id';
      const isRichHost = host.startsWith('rich.');
      const isManagementPortal =
        isRichHost ||
        (!isMainBrandDomain &&
          (pathname.startsWith('/owner') ||
            pathname.startsWith('/partner') ||
            pathname.startsWith('/operator') ||
            pathname.startsWith('/kasir')));
      if (isManagementPortal) {
        return;
      }
    }

    const controller = new AbortController();
    fetch(`${getApiBaseUrl().replace(/\/+$/, '')}/settings`, { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((payload) => {
        const remote = payload?.success && payload?.data ? payload.data : null;
        if (!remote || typeof remote !== 'object') return;
        setBranding((prev) => ({
          ...prev,
          boothName: remote.boothName || prev.boothName,
          tagline: remote.tagline || remote.brandTitle || prev.tagline,
          logoUrl: remote.logoUrl ?? prev.logoUrl,
          wallpaperUrl: remote.wallpaperUrl ?? prev.wallpaperUrl,
          primaryColor: remote.primaryColor || prev.primaryColor,
          accentColor: remote.accentColor || remote.secondaryColor || prev.accentColor,
          whatsappNumber: remote.whatsappNumber ?? prev.whatsappNumber,
          instagramHandle: remote.instagramHandle ?? prev.instagramHandle,
          studioAddress: remote.studioAddress ?? prev.studioAddress,
          promoHeadline: remote.promoHeadline ?? prev.promoHeadline,
          promoSubheadline: remote.promoSubheadline ?? prev.promoSubheadline,
          eventPackages: 'eventPackages' in remote ? remote.eventPackages : prev.eventPackages,
          pageBuilderLanding:
            'pageBuilderLanding' in remote ? remote.pageBuilderLanding : prev.pageBuilderLanding,
          pageBuilderGallery:
            'pageBuilderGallery' in remote ? remote.pageBuilderGallery : prev.pageBuilderGallery,
          customCss: typeof remote.customCss === 'string' ? remote.customCss : prev.customCss,
          galleryEnabled:
            typeof remote.galleryEnabled === 'boolean' ? remote.galleryEnabled : prev.galleryEnabled,
          emailDeliveryEnabled:
            typeof remote.emailDeliveryEnabled === 'boolean'
              ? remote.emailDeliveryEnabled
              : prev.emailDeliveryEnabled,
          livePhotoEnabled:
            typeof remote.livePhotoEnabled === 'boolean'
              ? remote.livePhotoEnabled
              : prev.livePhotoEnabled,
        }));
      })
      .catch(() => {
        // Fallback halus ke cache localStorage / defaultBranding bila offline
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--color-primary', branding.primaryColor);
    root.style.setProperty('--color-accent', branding.accentColor);

    try {
      localStorage.setItem('minja_public_branding', JSON.stringify(branding));
    } catch (e) {
      console.warn('Gagal menyimpan tema ke localStorage', e);
    }
  }, [branding]);

  const updateBranding = useCallback((newBranding: Partial<PublicBrandingConfig>) => {
    setBranding((prev) => ({ ...prev, ...newBranding }));
  }, []);

  const resetBranding = useCallback(() => {
    try {
      localStorage.removeItem('minja_public_branding');
    } catch {}
    setBranding(defaultBranding);
  }, []);

  return (
    <ThemeContext.Provider value={{ branding, updateBranding, resetBranding }}>
      {children}
    </ThemeContext.Provider>
  );
};

export const useTheme = () => {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error('useTheme harus digunakan di dalam ThemeProvider');
  }
  return context;
};
