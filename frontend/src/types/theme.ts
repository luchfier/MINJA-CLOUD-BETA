export interface PublicBrandingConfig {
  boothName: string;
  tagline: string;
  logoUrl: string;
  wallpaperUrl: string;
  primaryColor: string;
  accentColor: string;
  // Studio & Web Promosi Contact Info
  whatsappNumber?: string;
  instagramHandle?: string;
  studioAddress?: string;
  promoHeadline?: string;
  promoSubheadline?: string;
  eventPackages?: any[];
  pageBuilderLanding?: import('./pageBuilder').PageBuilderLandingConfig;
  pageBuilderGallery?: import('./pageBuilder').PageBuilderGalleryConfig;
  customCss?: string;
  galleryEnabled?: boolean;
  emailDeliveryEnabled?: boolean;
  livePhotoEnabled?: boolean;
}
