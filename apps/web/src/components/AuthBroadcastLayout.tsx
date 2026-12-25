import type { ReactNode } from 'react';

interface AuthBroadcastLayoutProps {
  eyebrow: string;
  title: string;
  subtitle: string;
  stepTag: string;
  children: ReactNode;
}

/**
 * Cricket pitch + trajectory radar SVG rendered in the left broadcast panel
 * of all authentication screens.
 */
function CricketPitchGraphic() {
  return (
    <div className="relative mt-6 overflow-hidden rounded-xl border border-[#223B24] bg-[#0B170D]/90 p-3">
      <svg
        viewBox="0 0 420 230"
        className="h-auto w-full"
        role="img"
        aria-label="Cricket pitch schematic and live ball trajectory graphic"
      >
        <defs>
          <pattern
            id="pitch-grid"
            width="28"
            height="28"
            patternUnits="userSpaceOnUse"
          >
            <path
              d="M 28 0 L 0 0 0 28"
              fill="none"
              stroke="#1C3420"
              strokeWidth="0.7"
            />
          </pattern>
          <radialGradient id="ball-glow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#A3E635" stopOpacity="0.45" />
            <stop offset="100%" stopColor="#A3E635" stopOpacity="0" />
          </radialGradient>
        </defs>

        <rect width="420" height="230" fill="url(#pitch-grid)" rx="8" />

        {/* Concentric cricket field boundary ovals */}
        <ellipse
          cx="210"
          cy="115"
          rx="168"
          ry="92"
          fill="none"
          stroke="#27472B"
          strokeWidth="1"
          strokeDasharray="4 4"
        />
        <ellipse
          cx="210"
          cy="115"
          rx="124"
          ry="68"
          fill="none"
          stroke="#2E5734"
          strokeWidth="1"
        />
        <ellipse
          cx="210"
          cy="115"
          rx="62"
          ry="34"
          fill="none"
          stroke="#26472B"
          strokeWidth="0.8"
          strokeDasharray="2 3"
        />

        {/* Center cricket pitch strip & creases */}
        <rect
          x="194"
          y="58"
          width="32"
          height="114"
          rx="3"
          fill="#17301B"
          stroke="#3E6E44"
          strokeWidth="1.2"
        />
        <line x1="190" y1="74" x2="230" y2="74" stroke="#518957" strokeWidth="1" />
        <line x1="190" y1="156" x2="230" y2="156" stroke="#518957" strokeWidth="1" />
        <line x1="199" y1="68" x2="221" y2="68" stroke="#6FA675" strokeWidth="1.2" />
        <line x1="199" y1="162" x2="221" y2="162" stroke="#6FA675" strokeWidth="1.2" />

        {/* Field Ring callout */}
        <polyline
          points="108,144 92,162 66,162"
          fill="none"
          stroke="#4A744F"
          strokeWidth="0.9"
        />
        <circle cx="108" cy="144" r="2" fill="#5D9264" />
        <text
          x="32"
          y="165"
          fill="#6FA175"
          fontSize="8"
          fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
          letterSpacing="1.2"
        >
          FIELD RING
        </text>

        {/* Ball trajectory line and glowing ball dot */}
        <line
          x1="210"
          y1="114"
          x2="294"
          y2="78"
          stroke="#A3E635"
          strokeWidth="1.5"
          strokeDasharray="3 4"
        />
        <circle cx="294" cy="78" r="14" fill="url(#ball-glow)" />
        <circle cx="294" cy="78" r="4" fill="#A3E635" />
        <line x1="298" y1="74" x2="322" y2="54" stroke="#6D9B46" strokeWidth="0.8" />
        <text
          x="326"
          y="56"
          fill="#A3E635"
          fontSize="8"
          fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
          letterSpacing="1.2"
        >
          BALL TRACK
        </text>
      </svg>
    </div>
  );
}

/**
 * Shared two-column dark broadcast layout matching the Krikbuzz Live auth UI.
 */
export function AuthBroadcastLayout({
  eyebrow,
  title,
  subtitle,
  stepTag,
  children,
}: AuthBroadcastLayoutProps) {
  return (
    <main className="flex min-h-[calc(100vh-3.5rem)] flex-col justify-between bg-[#0B0E0C] px-4 py-6 text-zinc-100 sm:px-6 lg:px-10 lg:py-8">
      <div className="mx-auto grid w-full max-w-6xl flex-1 items-center gap-8 lg:grid-cols-12 lg:gap-12">
        {/* Left Turf-Green Pitch Panel (desktop) */}
        <section
          aria-label="Krikbuzz Live broadcast showcase"
          className="hidden flex-col justify-between rounded-2xl border border-[#213823] bg-gradient-to-b from-[#132615] via-[#0F1F11] to-[#0B140C] p-8 shadow-2xl lg:col-span-6 lg:flex xl:p-10"
        >
          <div>
            <div className="inline-flex items-center gap-2 font-mono text-[10px] font-semibold uppercase tracking-[0.22em] text-[#9AC96B]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#A3E635]" />
              The Live Cricket Match Centre
            </div>

            <h2 className="mt-5 font-display text-4xl font-bold leading-[1.08] tracking-tight text-white xl:text-5xl">
              Cricket,
              <span className="block text-[#A3E635]">ball by ball.</span>
            </h2>

            <p className="mt-4 max-w-sm text-sm leading-relaxed text-[#8CA391]">
              Live scores, ball-by-ball commentary and match insights.
            </p>

            <CricketPitchGraphic />
          </div>

          <div className="mt-6 flex items-center justify-between border-t border-[#1E3320] pt-4 font-mono text-[10px] uppercase tracking-[0.18em] text-[#5B7D60]">
            <span>INN 01 / FIELD OF PLAY</span>
            <span>INSTANT BROADCAST</span>
          </div>
        </section>

        {/* Right Auth Form Column */}
        <section className="mx-auto w-full max-w-md lg:col-span-6">
          <div className="space-y-2">
            <div className="font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-[#A3E635]">
              {eyebrow}
            </div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-white sm:text-3xl">
              {title}
            </h1>
            <p className="text-sm text-zinc-400">{subtitle}</p>
          </div>

          <div className="mt-6">{children}</div>
        </section>
      </div>

      <footer className="mx-auto mt-8 flex w-full max-w-6xl items-center justify-between border-t border-[#191F1B] pt-4 font-mono text-[10px] uppercase tracking-[0.18em] text-zinc-600">
        <span>KRIKBUZZ LIVE / MATCH CENTRE</span>
        <span>{stepTag}</span>
      </footer>
    </main>
  );
}
