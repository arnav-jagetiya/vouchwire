import { useId } from 'react';
import { useTheme } from '../../lib/theme-context';
import type { ResolvedTheme } from '../../lib/theme-context';
import type { LandingScenario } from './landingScenarios';

interface ThemePalette {
  rearUL: string;
  rearLR: string;
  facetUL: [string, string];
  facetUR: [string, string];
  facetLL: [string, string];
  facetLR: [string, string];
  coreGlow: string;
  secondaryGlow: string;
  ribStroke: string;
  specularFill: string;
  conduitStart: string;
  conduitEnd: string;
}

const SCULPTURE_PALETTES: Record<ResolvedTheme, ThemePalette> = {
  'solar-ember': {
    rearUL: '#1A0F0E',
    rearLR: '#3D1D14',
    facetUL: ['#2D1814', '#6E3220'],
    facetUR: ['#1D1110', '#A34E29'],
    facetLL: ['#150E0D', '#C86635'],
    facetLR: ['#281613', '#F59E0B'],
    coreGlow: '#FB923C',
    secondaryGlow: '#FB7185',
    ribStroke: '#FED7AA',
    specularFill: '#FFF7ED',
    conduitStart: '#F59E0B',
    conduitEnd: '#FB7185',
  },
  'abyssal-aurora': {
    rearUL: '#070C1D',
    rearLR: '#132A38',
    facetUL: ['#0C1530', '#3730A3'],
    facetUR: ['#081C2E', '#0891B2'],
    facetLL: ['#0A1228', '#4F46E5'],
    facetLR: ['#07202A', '#34D399'],
    coreGlow: '#22D3EE',
    secondaryGlow: '#818CF8',
    ribStroke: '#E0F2FE',
    specularFill: '#F0FDFA',
    conduitStart: '#6366F1',
    conduitEnd: '#34D399',
  },
  glacier: {
    rearUL: '#CBD9EA',
    rearLR: '#B5DFDF',
    facetUL: ['#E4EEF8', '#BAE6FD'],
    facetUR: ['#F4F8FC', '#99F6E4'],
    facetLL: ['#D7E5F4', '#C7D2FE'],
    facetLR: ['#EAF5F8', '#A5F3FC'],
    coreGlow: '#0E7490',
    secondaryGlow: '#6366F1',
    ribStroke: '#FFFFFF',
    specularFill: '#FFFFFF',
    conduitStart: '#0E7490',
    conduitEnd: '#6366F1',
  },
};

const TONE_PULSE_ACCENT: Record<LandingScenario['tone'], string> = {
  succeeded: 'var(--signal)',
  warning: 'var(--status-warning)',
  danger: 'var(--status-danger)',
  replay: 'var(--accent)',
};

const OPTICAL_MOTES = [
  { cx: 88, cy: 112, r: 1.6, delay: '0s' },
  { cx: 332, cy: 96, r: 1.4, delay: '-2.2s' },
  { cx: 74, cy: 238, r: 1.3, delay: '-4.1s' },
  { cx: 344, cy: 224, r: 1.7, delay: '-1.5s' },
  { cx: 126, cy: 312, r: 1.2, delay: '-3.4s' },
  { cx: 296, cy: 318, r: 1.4, delay: '-5.0s' },
] as const;

/**
 * Canonical Vouchwire Attested Conduit sculpture: layered 3D-perspective octahedral
 * bipyramid with rear/front facet separation, specular edge reflections, optical motes,
 * and dual-phase traveling signal pathways synchronized to theme and scenario tone.
 */
export function AttestedConduitStage({ tone = 'warning' }: { tone?: LandingScenario['tone'] }) {
  const { resolvedTheme } = useTheme();
  const palette = SCULPTURE_PALETTES[resolvedTheme];
  const pulseAccent = TONE_PULSE_ACCENT[tone];
  const uid = useId();

  return (
    <div className={`vw-conduit-sculpture vw-conduit-sculpture--${tone}`} aria-hidden="true">
      <div className="vw-conduit-aura" />
      <div className="vw-conduit-aura vw-conduit-aura--secondary" />
      <div className="vw-conduit-3d-wrap">
        <svg
          className="vw-conduit-sculpture-svg"
          viewBox="0 0 420 420"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          <defs>
            <linearGradient
              id={`${uid}-ul`}
              x1="112"
              y1="22"
              x2="210"
              y2="164"
              gradientUnits="userSpaceOnUse"
            >
              <stop offset="0%" stopColor={palette.facetUL[0]} stopOpacity="0.94" />
              <stop offset="100%" stopColor={palette.facetUL[1]} stopOpacity="0.82" />
            </linearGradient>
            <linearGradient
              id={`${uid}-ur`}
              x1="210"
              y1="22"
              x2="308"
              y2="164"
              gradientUnits="userSpaceOnUse"
            >
              <stop offset="0%" stopColor={palette.facetUR[0]} stopOpacity="0.88" />
              <stop offset="100%" stopColor={palette.facetUR[1]} stopOpacity="0.86" />
            </linearGradient>
            <linearGradient
              id={`${uid}-ll`}
              x1="112"
              y1="164"
              x2="210"
              y2="306"
              gradientUnits="userSpaceOnUse"
            >
              <stop offset="0%" stopColor={palette.facetLL[0]} stopOpacity="0.95" />
              <stop offset="100%" stopColor={palette.facetLL[1]} stopOpacity="0.78" />
            </linearGradient>
            <linearGradient
              id={`${uid}-lr`}
              x1="210"
              y1="164"
              x2="308"
              y2="306"
              gradientUnits="userSpaceOnUse"
            >
              <stop offset="0%" stopColor={palette.facetLR[0]} stopOpacity="0.9" />
              <stop offset="100%" stopColor={palette.facetLR[1]} stopOpacity="0.88" />
            </linearGradient>
            <radialGradient id={`${uid}-core`} cx="50%" cy="46%" r="38%">
              <stop offset="0%" stopColor={palette.coreGlow} stopOpacity="0.58" />
              <stop offset="55%" stopColor={palette.secondaryGlow} stopOpacity="0.2" />
              <stop offset="100%" stopColor={palette.coreGlow} stopOpacity="0" />
            </radialGradient>
            <linearGradient
              id={`${uid}-path`}
              x1="90"
              y1="306"
              x2="340"
              y2="416"
              gradientUnits="userSpaceOnUse"
            >
              <stop offset="0%" stopColor={palette.conduitStart} />
              <stop offset="100%" stopColor={palette.conduitEnd} />
            </linearGradient>
          </defs>

          {/* Layer 0: Subtle ambient optical motes */}
          <g className="vw-optical-motes">
            {OPTICAL_MOTES.map((mote, index) => (
              <circle
                key={index}
                className="vw-optical-mote"
                cx={mote.cx}
                cy={mote.cy}
                r={mote.r}
                fill={index % 2 === 0 ? palette.coreGlow : palette.secondaryGlow}
                style={{ animationDelay: mote.delay }}
              />
            ))}
          </g>

          {/* Layer 1: Symmetrical lower signal pathways emerging from sharp lower apex */}
          <g className="vw-sculpture-paths">
            <path
              d="M 210 306 C 210 344, 118 336, 108 416"
              stroke={`url(#${uid}-path)`}
              strokeWidth="1.65"
              strokeOpacity="0.65"
            />
            <path
              d="M 210 306 C 210 348, 168 352, 164 416"
              stroke={`url(#${uid}-path)`}
              strokeWidth="1.35"
              strokeOpacity="0.48"
            />
            <path
              d="M 210 306 L 210 416"
              stroke={`url(#${uid}-path)`}
              strokeWidth="2"
              strokeOpacity="0.78"
            />
            <path
              d="M 210 306 C 210 348, 252 352, 256 416"
              stroke={`url(#${uid}-path)`}
              strokeWidth="1.35"
              strokeOpacity="0.48"
            />
            <path
              d="M 210 306 C 210 344, 302 336, 312 416"
              stroke={`url(#${uid}-path)`}
              strokeWidth="1.65"
              strokeOpacity="0.65"
            />

            {/* Primary & secondary traveling signal pulses */}
            <path
              className="vw-conduit-pulse"
              d="M 210 306 C 210 344, 118 336, 108 416"
              stroke={pulseAccent}
              strokeWidth="2.4"
              strokeLinecap="round"
            />
            <path
              className="vw-conduit-pulse vw-conduit-pulse--delayed"
              d="M 210 306 L 210 416"
              stroke={palette.coreGlow}
              strokeWidth="2.4"
              strokeLinecap="round"
            />
            <path
              className="vw-conduit-pulse"
              d="M 210 306 C 210 344, 302 336, 312 416"
              stroke={palette.conduitEnd}
              strokeWidth="2.4"
              strokeLinecap="round"
            />
          </g>

          {/* Layer 2: Rear occluded facets for true front-to-back 3D volume */}
          <g className="vw-octahedron-rear">
            <polygon points="210,16 104,164 210,174" fill={palette.rearUL} fillOpacity="0.48" />
            <polygon points="210,174 316,164 210,312" fill={palette.rearLR} fillOpacity="0.48" />
            <polygon
              points="210,16 316,164 210,312 104,164"
              stroke={palette.ribStroke}
              strokeOpacity="0.22"
              strokeWidth="1"
            />
          </g>

          {/* Layer 3: Canonical front-facing elongated vertical octahedral bipyramid */}
          <g className="vw-octahedron-body">
            {/* Four principal architectural facets */}
            <polygon points="210,22 114,164 210,164" fill={`url(#${uid}-ul)`} />
            <polygon points="210,22 306,164 210,164" fill={`url(#${uid}-ur)`} />
            <polygon points="114,164 210,306 210,164" fill={`url(#${uid}-ll)`} />
            <polygon points="306,164 210,306 210,164" fill={`url(#${uid}-lr)`} />

            {/* Secondary internal refraction planes & specular slivers */}
            <polygon points="210,48 152,164 210,164" fill={palette.coreGlow} fillOpacity="0.16" />
            <polygon
              points="210,48 268,164 210,164"
              fill={palette.specularFill}
              fillOpacity="0.2"
            />
            <polygon
              points="152,164 210,278 210,164"
              fill={palette.conduitStart}
              fillOpacity="0.14"
            />
            <polygon
              points="268,164 210,278 210,164"
              fill={palette.conduitEnd}
              fillOpacity="0.18"
            />
            <polygon
              points="210,22 232,164 210,164"
              fill={palette.specularFill}
              fillOpacity="0.18"
            />

            {/* Internal optical core glow */}
            <ellipse cx="210" cy="164" rx="88" ry="116" fill={`url(#${uid}-core)`} />

            {/* Equatorial ridge & crisp architectural facet ribs */}
            <line
              x1="114"
              y1="164"
              x2="306"
              y2="164"
              stroke={palette.ribStroke}
              strokeOpacity="0.62"
              strokeWidth="1.35"
            />
            <line
              x1="210"
              y1="22"
              x2="210"
              y2="306"
              stroke={palette.ribStroke}
              strokeOpacity="0.82"
              strokeWidth="1.5"
            />
            <polygon
              points="210,22 306,164 210,306 114,164"
              stroke={palette.ribStroke}
              strokeOpacity="0.72"
              strokeWidth="1.5"
              strokeLinejoin="miter"
            />
            <polyline
              points="152,164 210,22 268,164 210,306 152,164"
              stroke={palette.ribStroke}
              strokeOpacity="0.34"
              strokeWidth="1"
            />
            <circle cx="210" cy="164" r="3" fill={palette.specularFill} fillOpacity="0.85" />
          </g>
        </svg>
      </div>
    </div>
  );
}
