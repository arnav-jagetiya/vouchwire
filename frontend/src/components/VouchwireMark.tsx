import { useId } from 'react';

export interface VouchwireMarkProps {
  size?: number;
  variant?: 'brand' | 'mono';
  className?: string;
  decorative?: boolean;
}

/**
 * Hand-crafted Attested Conduit SVG brand mark: two symmetrical conduit brackets framing
 * a central faceted keystone diamond. Scales cleanly from 16px favicon to hero display.
 */
export function VouchwireMark({
  size = 24,
  variant = 'brand',
  className,
  decorative = true,
}: VouchwireMarkProps) {
  const gradId = useId();
  const bracketStroke = variant === 'mono' ? 'currentColor' : `url(#${gradId})`;
  const keystoneFill = variant === 'mono' ? 'currentColor' : `url(#${gradId})`;

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 64 64"
      width={size}
      height={size}
      fill="none"
      className={className}
      aria-hidden={decorative ? true : undefined}
      role={decorative ? undefined : 'img'}
      aria-label={decorative ? undefined : 'Vouchwire'}
    >
      {variant === 'brand' ? (
        <defs>
          <linearGradient
            id={gradId}
            x1="10"
            y1="14"
            x2="54"
            y2="50"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor="var(--brand-conduit-start, #22D3EE)" />
            <stop offset="100%" stopColor="var(--brand-conduit-end, #34D399)" />
          </linearGradient>
        </defs>
      ) : null}
      {/* Left conduit bracket */}
      <path
        d="M21 15L9.5 32L21 49"
        stroke={bracketStroke}
        strokeWidth="5.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Right conduit bracket */}
      <path
        d="M43 15L54.5 32L43 49"
        stroke={bracketStroke}
        strokeWidth="5.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Central verified keystone diamond */}
      <path d="M32 16L43 32L32 48L21 32Z" fill={keystoneFill} fillOpacity="0.92" />
      <path
        d="M32 16V48M21 32H43"
        stroke="var(--bg-canvas, #070B12)"
        strokeWidth="1.6"
        strokeOpacity="0.45"
      />
    </svg>
  );
}
