import heroAbyssal960 from '../../assets/hero/hero-abyssal-960.webp';
import heroAbyssal1600 from '../../assets/hero/hero-abyssal-1600.webp';
import heroGlacier960 from '../../assets/hero/hero-glacier-960.webp';
import heroGlacier1600 from '../../assets/hero/hero-glacier-1600.webp';
import heroSolarEmber960 from '../../assets/hero/hero-solar-ember-960.webp';
import heroSolarEmber1600 from '../../assets/hero/hero-solar-ember-1600.webp';
import { useTheme } from '../../lib/theme-context';
import type { ResolvedTheme } from '../../lib/theme-context';

const HERO_MEDIA: Record<ResolvedTheme, { src960: string; src1600: string }> = {
  'abyssal-aurora': { src960: heroAbyssal960, src1600: heroAbyssal1600 },
  glacier: { src960: heroGlacier960, src1600: heroGlacier1600 },
  'solar-ember': { src960: heroSolarEmber960, src1600: heroSolarEmber1600 },
};

/**
 * Theme-synchronized responsive WebP hero backdrop with directional contrast scrim.
 * Decorative only (alt="" and aria-hidden="true"); zero essential text or controls in raster art.
 */
export function HeroOpticalBackdrop() {
  const { resolvedTheme } = useTheme();
  const media = HERO_MEDIA[resolvedTheme];

  return (
    <div className="vw-hero-backdrop" aria-hidden="true">
      <img
        key={resolvedTheme}
        src={media.src1600}
        srcSet={`${media.src960} 960w, ${media.src1600} 1600w`}
        sizes="(max-width: 960px) 100vw, 1440px"
        alt=""
        width={1600}
        height={900}
        decoding="async"
        fetchPriority="high"
        className="vw-hero-backdrop-img"
      />
      <div className="vw-hero-backdrop-scrim" />
    </div>
  );
}
