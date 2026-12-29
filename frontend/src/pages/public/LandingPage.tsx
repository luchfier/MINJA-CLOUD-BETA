// minja-cloud/frontend/src/pages/public/LandingPage.tsx
// Halaman Promosi & Informasi Publik Minja Studio (minja.my.id)
// Modular Architecture: LandingNavbar, HeroSection, ShowcaseSection, PillarsSection, FrameLayoutsSection, StatsSection, EventBannerSection, LandingFooter, dan Sub-Views (About, Rent, Partner)

import React, { useState, useEffect, useCallback } from 'react';
import { useTheme } from '../../contexts/ThemeContext';

import { Language, TRANSLATIONS } from './landing/translations';
import { LandingNavbar, LandingView } from './landing/components/LandingNavbar';
import { HeroSection } from './landing/components/HeroSection';
import { ShowcaseSection } from './landing/components/ShowcaseSection';
import { PillarsSection } from './landing/components/PillarsSection';
import { FrameLayoutsSection } from './landing/components/FrameLayoutsSection';
import { StatsSection } from './landing/components/StatsSection';
import { EventBannerSection } from './landing/components/EventBannerSection';
import { LandingFooter } from './landing/components/LandingFooter';

import { AboutMinjaView } from './landing/views/AboutMinjaView';
import { RentEventView } from './landing/views/RentEventView';
import { PartnerCafeView } from './landing/views/PartnerCafeView';

export function sanitizeWhatsappNumber(raw?: string | null): string {
  const digits = (raw || '').replace(/\D/g, '');
  if (!digits) return '6281321699090';
  if (digits.startsWith('0062')) return `62${digits.slice(4)}`;
  if (digits.startsWith('0')) return `62${digits.slice(1)}`;
  if (digits.startsWith('8')) return `62${digits}`;
  return digits;
}

const VIEW_PATH_MAP: Record<LandingView, string> = {
  home: '/',
  about: '/about',
  rent: '/sewa',
  partner: '/mitra',
};

export const LandingPage: React.FC = () => {
  const { branding } = useTheme();
  const [lang, setLang] = useState<Language>('id');

  // Resolusi view awal berdasarkan URL
  const getInitialView = (): LandingView => {
    if (typeof window === 'undefined') return 'home';
    const path = window.location.pathname.toLowerCase();
    const search = window.location.search.toLowerCase();

    if (path.startsWith('/about') || path.startsWith('/tentang') || search.includes('view=about')) {
      return 'about';
    }
    if (path.startsWith('/sewa') || path.startsWith('/rent') || search.includes('view=sewa')) {
      return 'rent';
    }
    if (path.startsWith('/mitra') || path.startsWith('/partner') || search.includes('view=mitra')) {
      return 'partner';
    }
    return 'home';
  };

  const [currentView, setCurrentView] = useState<LandingView>(getInitialView);

  // Sinkronisasi navigasi popstate browser (tombol back/forward)
  useEffect(() => {
    const handlePopState = () => {
      setCurrentView(getInitialView());
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  // Handler navigasi mulus tanpa reload
  const handleNavigate = useCallback((view: LandingView) => {
    setCurrentView(view);
    if (typeof window !== 'undefined') {
      window.history.pushState(null, '', VIEW_PATH_MAP[view]);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, []);

  const t = TRANSLATIONS[lang];

  // Sinkronisasi SEO (title, description, canonical, og:url, html lang) dinamis per halaman & bahasa
  useEffect(() => {
    const viewSeo: Record<LandingView, { title: string; desc: string }> = {
      home: { title: t.page_title, desc: t.hero_desc },
      about: { title: `${t.nav_about} — Minja Booth`, desc: t.about_hero_desc },
      rent: { title: `${t.nav_rent} — Minja Booth`, desc: t.rent_hero_desc },
      partner: { title: `${t.nav_partner} — Minja Booth`, desc: t.partner_hero_desc },
    };
    const activeSeo = viewSeo[currentView];
    const canonicalHref = `https://minja.my.id${VIEW_PATH_MAP[currentView]}`;

    document.documentElement.lang = lang;
    document.title = activeSeo.title;

    let metaDesc = document.querySelector('meta[name="description"]');
    if (!metaDesc) {
      metaDesc = document.createElement('meta');
      metaDesc.setAttribute('name', 'description');
      document.head.appendChild(metaDesc);
    }
    metaDesc.setAttribute('content', activeSeo.desc);

    const ogTitle = document.querySelector('meta[property="og:title"]');
    if (ogTitle) ogTitle.setAttribute('content', activeSeo.title);

    const ogDesc = document.querySelector('meta[property="og:description"]');
    if (ogDesc) ogDesc.setAttribute('content', activeSeo.desc);

    const ogUrl = document.querySelector('meta[property="og:url"]');
    if (ogUrl) ogUrl.setAttribute('content', canonicalHref);

    const canonicalEl = document.querySelector('link[rel="canonical"]');
    if (canonicalEl) canonicalEl.setAttribute('href', canonicalHref);
  }, [t, lang, currentView]);

  const whatsappNumber = sanitizeWhatsappNumber(branding.whatsappNumber);
  const whatsappUrl = `https://wa.me/${whatsappNumber}?text=${encodeURIComponent(
    lang === 'id'
      ? 'Halo Minja Studio, saya ingin menanyakan layanan sewa photobooth untuk acara kami.'
      : 'Hello Minja Studio, I would like to inquire about photobooth rental for our upcoming event.'
  )}`;

  const whatsappUrlPartner = `https://wa.me/${whatsappNumber}?text=${encodeURIComponent(
    lang === 'id'
      ? 'Halo Minja Studio, saya tertarik bermitra untuk penempatan self-service photobooth di kafe/lokasi kami.'
      : 'Hello Minja Studio, I am interested in partnering for a self-service photobooth placement at our venue.'
  )}`;

  const getRentWhatsappUrl = (pkgName: string) => {
    return `https://wa.me/${whatsappNumber}?text=${encodeURIComponent(
      lang === 'id'
        ? `Halo Minja Studio, saya ingin menanyakan booking paket Sewa ${pkgName} untuk acara kami.`
        : `Hello Minja Studio, I would like to inquire about booking the ${pkgName} rental package for our event.`
    )}`;
  };

  const isLocalhost =
    typeof window !== 'undefined' &&
    (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');
  const galleryUrl = isLocalhost ? '/gallery' : 'https://gallery.minja.my.id';

  return (
    <div className="bg-[#FAF9F6] text-[#1A1917] font-['Plus_Jakarta_Sans',sans-serif] antialiased selection:bg-[#E7E3DC] selection:text-[#141312] relative overflow-x-hidden min-h-screen">
      {/* DIFFUSED WARM AMBIENT LIGHTING BACKGROUND (STUDIO GLOW) */}
      <div className="fixed inset-0 pointer-events-none z-0 overflow-hidden">
        <div className="absolute -top-[15%] left-1/2 -translate-x-1/2 w-[900px] h-[650px] bg-gradient-to-b from-[#FAF1E3]/70 via-[#F3ECE2]/40 to-transparent rounded-full blur-3xl opacity-75" />
        <div className="absolute top-[38%] left-[-15%] w-[650px] h-[650px] bg-gradient-to-tr from-[#EAE4D9]/40 via-[#F5EFE6]/30 to-transparent rounded-full blur-3xl opacity-60" />
        <div className="absolute top-[65%] right-[-15%] w-[700px] h-[700px] bg-gradient-to-bl from-[#EFE9DF]/50 via-[#F7F2EB]/30 to-transparent rounded-full blur-3xl opacity-60" />
      </div>

      {/* FLOATING MINIMAL GLASS NAVIGATION BAR */}
      <LandingNavbar
        currentView={currentView}
        onNavigate={handleNavigate}
        lang={lang}
        onToggleLang={setLang}
        t={t}
        whatsappUrl={whatsappUrl}
        galleryUrl={galleryUrl}
        brandName={branding.boothName}
        logoUrl={branding.logoUrl}
      />

      {/* DYNAMIC VIEW ROUTER */}
      <main className="w-full relative z-10">
        {currentView === 'home' && (
          <div className="pt-24 sm:pt-28 md:pt-32 animate-in fade-in duration-300">
            {/* 1. Hero Panggung Utama Minimalis */}
            <HeroSection
              t={t}
              lang={lang}
              whatsappUrl={whatsappUrl}
              galleryUrl={galleryUrl}
              onNavigate={handleNavigate}
            />

            {/* 2. Visual Showcase & Interactive Bento Highlights */}
            <ShowcaseSection t={t} />

            {/* 3. Tiga Pilar Kualitas Minja */}
            <PillarsSection t={t} />

            {/* 4. Pilihan Layout Cetak Lab */}
            <FrameLayoutsSection t={t} />

            {/* 5. Statistik & Metrik Kepuasan Pelanggan */}
            <StatsSection t={t} builderConfig={(branding.pageBuilderLanding as any)?.stats} />

            {/* 6. Banner Sewa Acara & Pesta */}
            <EventBannerSection
              t={t}
              whatsappUrl={whatsappUrl}
              builderConfig={(branding.pageBuilderLanding as any)?.events}
            />
          </div>
        )}

        {currentView === 'about' && (
          <AboutMinjaView
            t={t}
            whatsappUrl={whatsappUrl}
            onBackToHome={() => handleNavigate('home')}
          />
        )}

        {currentView === 'rent' && (
          <RentEventView
            t={t}
            whatsappUrl={whatsappUrl}
            getRentWhatsappUrl={getRentWhatsappUrl}
            onBackToHome={() => handleNavigate('home')}
          />
        )}

        {currentView === 'partner' && (
          <PartnerCafeView
            t={t}
            whatsappUrl={whatsappUrlPartner}
            onBackToHome={() => handleNavigate('home')}
          />
        )}
      </main>

      {/* FOOTER & CATATAN PENUTUP HANGAT */}
      <LandingFooter
        t={t}
        lang={lang}
        whatsappUrl={whatsappUrl}
        galleryUrl={galleryUrl}
        instagramHandle={branding.instagramHandle || '@minjabooth'}
        brandName={branding.boothName}
        logoUrl={branding.logoUrl}
        onNavigate={handleNavigate}
      />
    </div>
  );
};
