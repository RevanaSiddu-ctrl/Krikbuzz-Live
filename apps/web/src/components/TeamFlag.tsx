import React from 'react';

export interface TeamFlagProps {
  teamName: string;
  shortCode?: string;
  size?: 'sm' | 'md' | 'lg';
}

type CountryKey =
  | 'IND'
  | 'AUS'
  | 'ENG'
  | 'SA'
  | 'NZ'
  | 'PAK'
  | 'SL'
  | 'BAN'
  | 'WI'
  | 'AFG'
  | 'IRE'
  | 'USA';

const SIZE_CLASSES: Record<NonNullable<TeamFlagProps['size']>, string> = {
  sm: 'h-6 w-9 rounded-md',
  md: 'h-7 w-10 rounded-md',
  lg: 'h-9 w-13 rounded-lg',
};

function resolveCountryKey(teamName: string, shortCode?: string): CountryKey | null {
  const code = (shortCode ?? '').trim().toUpperCase();
  const name = teamName.trim().toLowerCase();

  if (code === 'IND' || name.includes('india')) return 'IND';
  if (code === 'AUS' || name.includes('australia')) return 'AUS';
  if (code === 'ENG' || name.includes('england')) return 'ENG';
  if (code === 'SA' || code === 'RSA' || name.includes('south africa')) return 'SA';
  if (code === 'NZ' || name.includes('new zealand')) return 'NZ';
  if (code === 'PAK' || name.includes('pakistan')) return 'PAK';
  if (code === 'SL' || name.includes('sri lanka')) return 'SL';
  if (code === 'BAN' || name.includes('bangladesh')) return 'BAN';
  if (code === 'WI' || name.includes('west indies')) return 'WI';
  if (code === 'AFG' || name.includes('afghanistan')) return 'AFG';
  if (code === 'IRE' || name.includes('ireland')) return 'IRE';
  if (code === 'USA' || name.includes('united states')) return 'USA';
  return null;
}

function getFallbackInitials(teamName: string, shortCode?: string): string {
  if (shortCode?.trim()) {
    return shortCode.trim().toUpperCase().slice(0, 3);
  }
  const parts = teamName.trim().split(/\s+/).filter(Boolean);
  const firstPart = parts[0];
  if (parts.length === 1 && firstPart) {
    return firstPart.slice(0, 3).toUpperCase();
  }
  return parts
    .slice(0, 3)
    .map((part) => part[0] ?? '')
    .join('')
    .toUpperCase();
}

function renderFlagSvg(key: CountryKey): React.ReactNode {
  switch (key) {
    case 'IND':
      return (
        <svg viewBox="0 0 36 24" className="h-full w-full" aria-hidden="true">
          <rect width="36" height="8" y="0" fill="#FF9933" />
          <rect width="36" height="8" y="8" fill="#FFFFFF" />
          <rect width="36" height="8" y="16" fill="#138808" />
          <circle cx="18" cy="12" r="3" fill="none" stroke="#000080" strokeWidth="0.9" />
          <circle cx="18" cy="12" r="0.8" fill="#000080" />
        </svg>
      );
    case 'AUS':
      return (
        <svg viewBox="0 0 36 24" className="h-full w-full" aria-hidden="true">
          <rect width="36" height="24" fill="#012169" />
          <rect width="17" height="11" fill="#012169" />
          <path d="M0 0 L17 11 M17 0 L0 11" stroke="#FFFFFF" strokeWidth="2.1" />
          <path d="M0 0 L17 11 M17 0 L0 11" stroke="#C8102E" strokeWidth="1" />
          <path d="M8.5 0 V11 M0 5.5 H17" stroke="#FFFFFF" strokeWidth="3.2" />
          <path d="M8.5 0 V11 M0 5.5 H17" stroke="#C8102E" strokeWidth="1.8" />
          <circle cx="8.5" cy="17.5" r="2" fill="#FFFFFF" />
          <circle cx="27" cy="6.5" r="1.2" fill="#FFFFFF" />
          <circle cx="31.5" cy="10.5" r="1.1" fill="#FFFFFF" />
          <circle cx="27" cy="13.5" r="1.2" fill="#FFFFFF" />
          <circle cx="23.5" cy="10" r="1.1" fill="#FFFFFF" />
          <circle cx="28" cy="18.5" r="1.3" fill="#FFFFFF" />
        </svg>
      );
    case 'ENG':
      return (
        <svg viewBox="0 0 36 24" className="h-full w-full" aria-hidden="true">
          <rect width="36" height="24" fill="#FFFFFF" />
          <rect x="15.2" y="0" width="5.6" height="24" fill="#CE1124" />
          <rect x="0" y="9.2" width="36" height="5.6" fill="#CE1124" />
        </svg>
      );
    case 'SA':
      return (
        <svg viewBox="0 0 36 24" className="h-full w-full" aria-hidden="true">
          <rect width="36" height="12" y="0" fill="#E03C31" />
          <rect width="36" height="12" y="12" fill="#001489" />
          <path d="M0 0 L15 12 L0 24 Z" fill="#007749" />
          <path d="M13 10.5 H36 V13.5 H13 Z" fill="#FFFFFF" />
          <path d="M0 0 L16 12 L0 24" fill="none" stroke="#FFFFFF" strokeWidth="3.6" />
          <path d="M0 0 L16 12 L0 24" fill="none" stroke="#007749" strokeWidth="2.4" />
          <path d="M0 2 L12.5 12 L0 22 Z" fill="#000000" stroke="#FFB81C" strokeWidth="1.5" />
          <rect x="14" y="10.8" width="22" height="2.4" fill="#007749" />
        </svg>
      );
    case 'NZ':
      return (
        <svg viewBox="0 0 36 24" className="h-full w-full" aria-hidden="true">
          <rect width="36" height="24" fill="#00247D" />
          <path d="M0 0 L17 11 M17 0 L0 11" stroke="#FFFFFF" strokeWidth="2" />
          <path d="M0 0 L17 11 M17 0 L0 11" stroke="#CC142B" strokeWidth="0.9" />
          <path d="M8.5 0 V11 M0 5.5 H17" stroke="#FFFFFF" strokeWidth="3" />
          <path d="M8.5 0 V11 M0 5.5 H17" stroke="#CC142B" strokeWidth="1.7" />
          <circle cx="27" cy="6" r="1.4" fill="#CC142B" stroke="#FFFFFF" strokeWidth="0.6" />
          <circle cx="23.5" cy="11" r="1.3" fill="#CC142B" stroke="#FFFFFF" strokeWidth="0.6" />
          <circle cx="30.5" cy="11" r="1.3" fill="#CC142B" stroke="#FFFFFF" strokeWidth="0.6" />
          <circle cx="27" cy="18" r="1.5" fill="#CC142B" stroke="#FFFFFF" strokeWidth="0.6" />
        </svg>
      );
    case 'PAK':
      return (
        <svg viewBox="0 0 36 24" className="h-full w-full" aria-hidden="true">
          <rect width="36" height="24" fill="#01411C" />
          <rect width="9" height="24" fill="#FFFFFF" />
          <circle cx="23.5" cy="12" r="5.5" fill="#FFFFFF" />
          <circle cx="25.2" cy="10.8" r="4.6" fill="#01411C" />
          <polygon
            points="26,8.2 26.6,9.8 28.3,9.8 26.9,10.8 27.4,12.4 26,11.4 24.6,12.4 25.1,10.8 23.7,9.8 25.4,9.8"
            fill="#FFFFFF"
          />
        </svg>
      );
    case 'SL':
      return (
        <svg viewBox="0 0 36 24" className="h-full w-full" aria-hidden="true">
          <rect width="36" height="24" fill="#FFBE29" />
          <rect x="2" y="2" width="5.5" height="20" fill="#00534E" />
          <rect x="7.5" y="2" width="5.5" height="20" fill="#EB7400" />
          <rect x="14.5" y="2" width="19.5" height="20" fill="#8D153A" />
          <rect x="21" y="7.5" width="7" height="9" rx="1.5" fill="#FFBE29" />
        </svg>
      );
    case 'BAN':
      return (
        <svg viewBox="0 0 36 24" className="h-full w-full" aria-hidden="true">
          <rect width="36" height="24" fill="#006A4E" />
          <circle cx="16.5" cy="12" r="6" fill="#F42A41" />
        </svg>
      );
    case 'WI':
      return (
        <svg viewBox="0 0 36 24" className="h-full w-full" aria-hidden="true">
          <rect width="36" height="24" fill="#7B0041" />
          <circle cx="18" cy="12" r="6" fill="#FCD116" opacity="0.92" />
          <path d="M18 7.5 V16.5 M14.5 11.5 L18 7.5 L21.5 11.5" stroke="#7B0041" strokeWidth="1.4" fill="none" />
        </svg>
      );
    case 'AFG':
      return (
        <svg viewBox="0 0 36 24" className="h-full w-full" aria-hidden="true">
          <rect width="12" height="24" x="0" fill="#18181B" />
          <rect width="12" height="24" x="12" fill="#BE123C" />
          <rect width="12" height="24" x="24" fill="#15803D" />
          <circle cx="18" cy="12" r="3.4" fill="none" stroke="#FDE68A" strokeWidth="1" />
        </svg>
      );
    case 'IRE':
      return (
        <svg viewBox="0 0 36 24" className="h-full w-full" aria-hidden="true">
          <rect width="12" height="24" x="0" fill="#169B62" />
          <rect width="12" height="24" x="12" fill="#FFFFFF" />
          <rect width="12" height="24" x="24" fill="#FF883E" />
        </svg>
      );
    case 'USA':
      return (
        <svg viewBox="0 0 36 24" className="h-full w-full" aria-hidden="true">
          <rect width="36" height="24" fill="#FFFFFF" />
          <rect width="36" height="3.4" y="0" fill="#B22234" />
          <rect width="36" height="3.4" y="6.8" fill="#B22234" />
          <rect width="36" height="3.4" y="13.6" fill="#B22234" />
          <rect width="36" height="3.4" y="20.4" fill="#B22234" />
          <rect width="16" height="13.6" fill="#3C3B6E" />
        </svg>
      );
  }
}

export function TeamFlag({ teamName, shortCode, size = 'md' }: TeamFlagProps) {
  const key = resolveCountryKey(teamName, shortCode);
  const sizeClass = SIZE_CLASSES[size];

  if (key) {
    return (
      <span
        role="img"
        aria-label={`${teamName} flag`}
        className={`relative inline-flex shrink-0 overflow-hidden border border-white/15 bg-[#0D120E] shadow-sm ${sizeClass}`}
      >
        {renderFlagSvg(key)}
      </span>
    );
  }

  return (
    <span
      aria-label={`${teamName} badge`}
      className={`inline-flex shrink-0 items-center justify-center border border-[#2A3B2C] bg-[#162218] font-mono text-[11px] font-bold tracking-wider text-[#A3E635] ${sizeClass}`}
    >
      {getFallbackInitials(teamName, shortCode)}
    </span>
  );
}

export function StadiumBannerGraphic({ className = '' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 280 120"
      className={className}
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <radialGradient id="turfGlow" cx="50%" cy="55%" r="55%">
          <stop offset="0%" stopColor="#A3E635" stopOpacity="0.22" />
          <stop offset="100%" stopColor="#0D190E" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width="280" height="120" rx="14" fill="#0D190E" fillOpacity="0.65" />
      <rect width="280" height="120" rx="14" fill="url(#turfGlow)" />
      <ellipse
        cx="140"
        cy="62"
        rx="110"
        ry="46"
        stroke="#4ADE80"
        strokeOpacity="0.25"
        strokeWidth="1.2"
      />
      <ellipse
        cx="140"
        cy="62"
        rx="68"
        ry="29"
        stroke="#4ADE80"
        strokeOpacity="0.25"
        strokeDasharray="4 4"
        strokeWidth="1"
      />
      <rect
        x="127"
        y="37"
        width="26"
        height="50"
        rx="3"
        fill="#1D3820"
        stroke="#4ADE80"
        strokeOpacity="0.45"
        strokeWidth="1.2"
      />
      <line x1="130" y1="45" x2="150" y2="45" stroke="#A3E635" strokeOpacity="0.55" strokeWidth="1" />
      <line x1="130" y1="79" x2="150" y2="79" stroke="#A3E635" strokeOpacity="0.55" strokeWidth="1" />
      <line
        x1="140"
        y1="62"
        x2="212"
        y2="34"
        stroke="#A3E635"
        strokeWidth="1.5"
        strokeDasharray="4 3"
      />
      <circle cx="212" cy="34" r="3.5" fill="#A3E635" />
      <circle cx="212" cy="34" r="8" stroke="#A3E635" strokeOpacity="0.35" strokeWidth="1" />
      <circle cx="48" cy="24" r="2" fill="#A3E635" fillOpacity="0.65" />
      <circle cx="232" cy="24" r="2" fill="#A3E635" fillOpacity="0.65" />
    </svg>
  );
}
