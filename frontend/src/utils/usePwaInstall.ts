import { useState, useEffect, useCallback } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

declare global {
  interface Window {
    __minjaDeferredPrompt?: BeforeInstallPromptEvent | null;
  }
}

function detectStandaloneMode(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as any).standalone === true
  );
}

function detectIosSafari(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = window.navigator.userAgent || '';
  const isIosDevice = /iPhone|iPad|iPod/i.test(ua);
  const isIpadDesktopMode =
    window.navigator.platform === 'MacIntel' && (window.navigator.maxTouchPoints || 0) > 1;
  return isIosDevice || isIpadDesktopMode;
}

export function usePwaInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(() => {
    if (typeof window === 'undefined') return null;
    return window.__minjaDeferredPrompt || null;
  });
  const [isInstallable, setIsInstallable] = useState(() => {
    if (typeof window === 'undefined') return false;
    return Boolean(window.__minjaDeferredPrompt);
  });
  const [isStandalone, setIsStandalone] = useState<boolean>(detectStandaloneMode);
  const [isIos] = useState<boolean>(detectIosSafari);
  const [isOnline, setIsOnline] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    return window.navigator.onLine !== false;
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const syncEarlyPrompt = () => {
      if (window.__minjaDeferredPrompt) {
        setDeferredPrompt(window.__minjaDeferredPrompt);
        setIsInstallable(true);
      }
    };

    syncEarlyPrompt();

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      const promptEvent = e as BeforeInstallPromptEvent;
      window.__minjaDeferredPrompt = promptEvent;
      setDeferredPrompt(promptEvent);
      setIsInstallable(true);
    };

    const handleAppInstalled = () => {
      window.__minjaDeferredPrompt = null;
      setIsInstallable(false);
      setDeferredPrompt(null);
      setIsStandalone(true);
    };

    const handleDisplayModeChange = (e: MediaQueryListEvent) => {
      if (e.matches) {
        setIsStandalone(true);
        setIsInstallable(false);
      }
    };

    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    const standaloneMq = window.matchMedia('(display-mode: standalone)');

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('minja:pwa-prompt-ready', syncEarlyPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);
    window.addEventListener('minja:pwa-installed', handleAppInstalled);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    standaloneMq.addEventListener('change', handleDisplayModeChange);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('minja:pwa-prompt-ready', syncEarlyPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
      window.removeEventListener('minja:pwa-installed', handleAppInstalled);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      standaloneMq.removeEventListener('change', handleDisplayModeChange);
    };
  }, []);

  const triggerInstall = useCallback(async (): Promise<boolean> => {
    const activePrompt = deferredPrompt || window.__minjaDeferredPrompt;
    if (!activePrompt) return false;
    try {
      await activePrompt.prompt();
      const { outcome } = await activePrompt.userChoice;
      if (outcome === 'accepted') {
        window.__minjaDeferredPrompt = null;
        setIsInstallable(false);
        setDeferredPrompt(null);
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }, [deferredPrompt]);

  const canShowInstall = !isStandalone && (isInstallable || isIos);

  return {
    isInstallable,
    isStandalone,
    isIos,
    isOnline,
    canShowInstall,
    triggerInstall,
  };
}
