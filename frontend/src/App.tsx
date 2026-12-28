// minja-cloud/frontend/src/App.tsx
// Minja Cloud Platform — Multi-Domain & Management Hub
// ATURAN MUTLAK ARSITEKTUR DOMAIN:
// 1. minja.my.id        -> Domain utama yang berisi Landing Page
// 2. gallery.minja.my.id -> Mobile gallery user (hasil foto 48 jam)
// 3. rich.minja.my.id   -> Subdomain management (default tanpa route -> /partner)
//    - rich.minja.my.id/owner    -> Panel admin utama
//    - rich.minja.my.id/partner  -> Portal mitra / partner (rute utama)
//    - rich.minja.my.id/operator -> Portal kasir

import React, { useState, useEffect, Suspense, lazy } from 'react';
import { ThemeProvider } from './contexts/ThemeContext';

const OwnerPortal = lazy(() =>
  import('./pages/owner/OwnerPortal').then((m) => ({ default: m.OwnerPortal }))
);

const PartnerPortal = lazy(() =>
  import('./pages/partner/PartnerPortal').then((m) => ({ default: m.PartnerPortal }))
);

const OperatorPortal = lazy(() =>
  import('./pages/operator/OperatorPortal').then((m) => ({ default: m.OperatorPortal }))
);

const GalleryPortalPage = lazy(() =>
  import('./pages/public/GalleryPortalPage').then((m) => ({ default: m.GalleryPortalPage }))
);

const LandingPage = lazy(() =>
  import('./pages/public/LandingPage').then((m) => ({ default: m.LandingPage }))
);

export const App: React.FC = () => {
  const [currentPath, setCurrentPath] = useState(window.location.pathname.toLowerCase());
  const [currentHost, setCurrentHost] = useState(window.location.hostname.toLowerCase());
  const [currentSearch, setCurrentSearch] = useState(window.location.search.toLowerCase());

  useEffect(() => {
    const handlePopState = () => {
      setCurrentPath(window.location.pathname.toLowerCase());
      setCurrentHost(window.location.hostname.toLowerCase());
      setCurrentSearch(window.location.search.toLowerCase());
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  // 1. Deteksi Host Domain (Rule 6)
  const isGalleryHost = currentHost.startsWith('gallery.');
  const isRichHost = currentHost.startsWith('rich.');
  const isMainBrandDomain = currentHost === 'minja.my.id' || currentHost === 'www.minja.my.id';

  // Sinkronisasi URL pada rich.minja.my.id: jaga parameter ?view=owner / ?view=operator agar reload tidak pindah portal
  useEffect(() => {
    if (isRichHost && (currentPath === '/' || currentPath === '')) {
      const targetPath = currentSearch.includes('view=owner')
        ? '/owner'
        : currentSearch.includes('view=operator')
          ? '/operator'
          : '/partner';
      window.history.replaceState(null, '', targetPath);
      setCurrentPath(targetPath);
    }
  }, [isRichHost, currentPath, currentSearch]);

  // Redirect kanonik Rule 6: minja.my.id/gallery atau /s/:id dialihkan ke subdomain resmi gallery.minja.my.id
  useEffect(() => {
    if (!isMainBrandDomain) return;
    const isGalleryPath =
      currentPath.startsWith('/gallery') ||
      currentPath.startsWith('/s/') ||
      currentSearch.includes('view=gallery');
    if (!isGalleryPath) return;

    const rawPath = window.location.pathname;
    let targetPath = '/';
    if (rawPath.toLowerCase().startsWith('/s/')) {
      targetPath = rawPath;
    } else if (/^\/gallery\/.+/i.test(rawPath)) {
      targetPath = `/s/${rawPath.slice('/gallery/'.length)}`;
    }
    const cleanParams = new URLSearchParams(window.location.search);
    cleanParams.delete('view');
    const qs = cleanParams.toString();
    window.location.replace(`https://gallery.minja.my.id${targetPath}${qs ? `?${qs}` : ''}`);
  }, [isMainBrandDomain, currentPath, currentSearch]);

  // 2. Resolusi Komponen Berdasarkan Aturan Mutlak
  let ActivePortal: React.ComponentType;

  if (isGalleryHost) {
    // gallery.minja.my.id -> Mobile gallery user
    ActivePortal = GalleryPortalPage;
  } else if (isRichHost) {
    // rich.minja.my.id -> Subdomain management
    if (currentPath.startsWith('/owner') || currentSearch.includes('view=owner')) {
      ActivePortal = OwnerPortal; // rich.minja.my.id/owner (Admin Utama)
    } else if (
      currentPath.startsWith('/operator') ||
      currentPath.startsWith('/kasir') ||
      currentSearch.includes('view=operator')
    ) {
      ActivePortal = OperatorPortal; // rich.minja.my.id/operator (Portal Kasir)
    } else {
      // rich.minja.my.id dibuka tanpa route (atau /partner) -> otomatis ke Partner Portal
      ActivePortal = PartnerPortal; // rich.minja.my.id/partner (Rute Utama)
    }
  } else if (isMainBrandDomain) {
    // minja.my.id -> Murni Landing Page Publik (tautan /gallery atau /s/ dialihkan kanonik ke gallery.minja.my.id)
    if (
      currentPath.startsWith('/gallery') ||
      currentPath.startsWith('/s/') ||
      currentSearch.includes('view=gallery')
    ) {
      ActivePortal = GalleryPortalPage;
    } else {
      ActivePortal = LandingPage;
    }
  } else {
    // Localhost / IP Development
    if (currentPath.startsWith('/owner') || currentSearch.includes('view=owner')) {
      ActivePortal = OwnerPortal;
    } else if (currentPath.startsWith('/partner') || currentSearch.includes('view=partner')) {
      ActivePortal = PartnerPortal;
    } else if (
      currentPath.startsWith('/operator') ||
      currentPath.startsWith('/kasir') ||
      currentSearch.includes('view=operator')
    ) {
      ActivePortal = OperatorPortal;
    } else if (
      currentPath.startsWith('/gallery') ||
      currentPath.startsWith('/s/') ||
      currentSearch.includes('view=gallery')
    ) {
      ActivePortal = GalleryPortalPage;
    } else {
      ActivePortal = LandingPage;
    }
  }

  const isPublicPortal = ActivePortal === LandingPage || ActivePortal === GalleryPortalPage;
  const isOwnerPortal = ActivePortal === OwnerPortal;
  const isPartnerPortal = ActivePortal === PartnerPortal;
  const isOperatorPortal = ActivePortal === OperatorPortal;
  const isGalleryPortal = ActivePortal === GalleryPortalPage;

  // 3. Sinkronisasi Tema, PWA Manifest, Title & SEO Robots per Portal
  useEffect(() => {
    if (isPublicPortal) {
      document.documentElement.classList.remove('dark');
      document.body.classList.remove('bg-[#0A0D14]', 'text-white');
    } else {
      document.documentElement.classList.add('dark');
      document.body.classList.add('bg-[#0A0D14]', 'text-white');
    }

    const manifestLink = document.getElementById('pwa-manifest') as HTMLLinkElement | null;
    const themeMeta = document.getElementById('pwa-theme-color') as HTMLMetaElement | null;
    const appleTitleMeta = document.getElementById('pwa-apple-title') as HTMLMetaElement | null;

    if (isOwnerPortal) {
      if (manifestLink) manifestLink.setAttribute('href', '/owner-manifest.webmanifest');
      if (themeMeta) themeMeta.setAttribute('content', '#020617');
      if (appleTitleMeta) appleTitleMeta.setAttribute('content', 'Minja Owner');
      document.title = 'Minja Owner — Master Command Center';
    } else if (isPartnerPortal) {
      if (manifestLink) manifestLink.setAttribute('href', '/partner-manifest.webmanifest');
      if (themeMeta) themeMeta.setAttribute('content', '#020617');
      if (appleTitleMeta) appleTitleMeta.setAttribute('content', 'Minja Partner');
      document.title = 'Minja Partner — Portal Manajemen Mitra';
    } else if (isOperatorPortal) {
      if (manifestLink) manifestLink.setAttribute('href', '/operator-manifest.webmanifest');
      if (themeMeta) themeMeta.setAttribute('content', '#070A10');
      if (appleTitleMeta) appleTitleMeta.setAttribute('content', 'Minja Kasir');
      document.title = 'Minja Kasir — Portal Operator Lapangan';
    } else {
      if (manifestLink) manifestLink.setAttribute('href', '/manifest.webmanifest');
      if (themeMeta) themeMeta.setAttribute('content', '#FAF9F6');
      if (appleTitleMeta) appleTitleMeta.setAttribute('content', 'Minja');
    }

    // Pastikan portal manajemen & galeri privat tidak diindeks oleh mesin pencari
    const shouldNoIndex = !isPublicPortal || isGalleryPortal;
    let robotsMeta = document.querySelector('meta[name="robots"]') as HTMLMetaElement | null;
    if (shouldNoIndex) {
      if (!robotsMeta) {
        robotsMeta = document.createElement('meta');
        robotsMeta.name = 'robots';
        document.head.appendChild(robotsMeta);
      }
      robotsMeta.content = 'noindex, nofollow';
    } else if (robotsMeta) {
      robotsMeta.remove();
    }
  }, [isPublicPortal, isOwnerPortal, isPartnerPortal, isOperatorPortal, isGalleryPortal]);

  return (
    <ThemeProvider>
      <Suspense
        fallback={
          isPublicPortal ? (
            <div className="min-h-[100dvh] bg-[#FBF8FF] flex flex-col items-center justify-center text-[#1A1B22]">
              <div className="w-10 h-10 border-[3px] border-indigo-500/20 border-t-indigo-600 rounded-full animate-spin mb-3" />
              <p className="text-zinc-500 text-xs font-medium animate-pulse">
                {ActivePortal === GalleryPortalPage ? 'Memuat Galeri Foto...' : 'Memuat halaman...'}
              </p>
            </div>
          ) : (
            <div className="min-h-[100dvh] bg-[#07090E] flex flex-col items-center justify-center text-white">
              <div className="w-12 h-12 border-4 border-amber-500/20 border-t-amber-500 rounded-full animate-spin mb-4" />
              <p className="text-slate-400 text-sm font-medium animate-pulse">Memuat Portal Manajemen...</p>
            </div>
          )
        }
      >
        <ActivePortal />
      </Suspense>
    </ThemeProvider>
  );
};

export default App;
