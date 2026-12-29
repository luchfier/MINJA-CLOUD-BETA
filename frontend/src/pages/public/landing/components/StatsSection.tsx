// minja-cloud/frontend/src/pages/public/landing/components/StatsSection.tsx
// Statistik & Bukti Kepercayaan Pelanggan Minja Studio

import React from 'react';
import { LandingTranslations } from '../translations';

interface StatsSectionProps {
  t: LandingTranslations;
  builderConfig?: import('../../../../types/pageBuilder').PageBuilderLandingConfig['stats'];
}

export const StatsSection: React.FC<StatsSectionProps> = ({ t, builderConfig }) => {
  const isId = t.nav_home === 'Beranda';
  const safeCustomItems = Array.isArray(builderConfig?.items)
    ? builderConfig.items
        .filter((st: any) => st && typeof st === 'object')
        .map((st: any, idx: number) => ({
          id: typeof st.id === 'string' && st.id ? st.id : String(idx + 1),
          value: typeof st.value === 'string' || typeof st.value === 'number' ? String(st.value) : '-',
          label: typeof st.label === 'string' ? st.label : '',
          sublabel: typeof st.sublabel === 'string' ? st.sublabel : '',
        }))
    : [];

  const statsList =
    safeCustomItems.length > 0
      ? safeCustomItems
      : [
          { id: '1', value: '100%', label: t.stat_quality, sublabel: t.stat_quality_sub },
          { id: '2', value: isId ? 'Instan' : 'Instant', label: t.stat_sessions, sublabel: t.stat_sessions_sub },
          { id: '3', value: isId ? '48 Jam' : '48 Hrs', label: t.p2_badge_left, sublabel: t.p2_desc },
          { id: '4', value: 'Custom', label: t.p3_badge_right, sublabel: t.p3_desc },
        ];

  const badgeText =
    typeof builderConfig?.badge === 'string' && builderConfig.badge.trim()
      ? builderConfig.badge
      : t.stats_tag;
  const titleText =
    typeof builderConfig?.title === 'string' && builderConfig.title.trim()
      ? builderConfig.title
      : t.stats_title;

  return (
    <section className="max-w-6xl mx-auto px-6 md:px-8 py-16 border-t border-[#E5DFD5]">
      <div className="bg-white/90 border border-zinc-200/80 rounded-3xl p-8 md:p-12 shadow-[0_12px_32px_-4px_rgba(24,24,27,0.06),0_2px_6px_rgba(24,24,27,0.03)]">
        <div className="text-center max-w-xl mx-auto mb-10">
          <span className="text-[11px] font-['JetBrains_Mono'] uppercase tracking-[0.25em] text-[#635F59] block mb-2">
            {badgeText}
          </span>
          <h3 className="font-['Playfair_Display',Georgia,serif] text-2xl md:text-3xl text-[#141312] font-normal">
            {titleText}
          </h3>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5 sm:gap-6 md:gap-0 md:divide-x divide-[#E5DFD5]/70">
          {statsList.map((st: any, idx: number) => (
            <div
              key={st.id || idx}
              className="p-3.5 sm:p-4 rounded-2xl bg-[#FAF9F6]/70 border border-[#E5DFD5]/60 md:p-0 md:rounded-none md:bg-transparent md:border-0 md:px-4 text-center"
            >
              <div className="font-['Playfair_Display',Georgia,serif] text-3xl md:text-4xl text-[#141312] tracking-tight">
                {st.value}
              </div>
              <p className="text-xs md:text-sm text-[#141312] font-medium mt-1.5">{st.label}</p>
              <p className="text-[11px] text-[#635F59] font-light mt-0.5 leading-relaxed">{st.sublabel}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
};
