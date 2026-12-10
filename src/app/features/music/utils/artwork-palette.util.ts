export interface ArtworkAccentPalette {
  rgb: string;
  hex: string;
}

const paletteCache = new Map<string, ArtworkAccentPalette | null>();

function toHex(n: number): string {
  return Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
}

function clampChannel(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(val)));
}

/**
 * Extracts a vivid, accessible accent color from an album artwork image URL
 * using a tiny 8x8 offscreen canvas. Results are cached in memory per URL.
 */
export async function extractArtworkAccent(artworkSrc: string): Promise<ArtworkAccentPalette | null> {
  if (!artworkSrc || typeof document === 'undefined' || typeof Image === 'undefined') {
    return null;
  }
  if (paletteCache.has(artworkSrc)) {
    return paletteCache.get(artworkSrc) || null;
  }

  return new Promise<ArtworkAccentPalette | null>((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 8;
        canvas.height = 8;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
          paletteCache.set(artworkSrc, null);
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0, 8, 8);
        const data = ctx.getImageData(0, 0, 8, 8).data;

        let bestScore = -1;
        let bestR = 139;
        let bestG = 92;
        let bestB = 246;
        let sumR = 0;
        let sumG = 0;
        let sumB = 0;
        let count = 0;

        for (let i = 0; i < data.length; i += 4) {
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          const a = data[i + 3];
          if (a < 180) continue;

          sumR += r;
          sumG += g;
          sumB += b;
          count++;

          const max = Math.max(r, g, b);
          const min = Math.min(r, g, b);
          const luma = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
          const saturation = max > 0 ? (max - min) / max : 0;

          // Prefer vivid mid-tone hues rather than washed-out white or muddy black
          const lumaWeight = 1 - Math.abs(luma - 0.52) * 1.4;
          const score = saturation * 2.2 + Math.max(0, lumaWeight);
          if (score > bestScore) {
            bestScore = score;
            bestR = r;
            bestG = g;
            bestB = b;
          }
        }

        if (count === 0) {
          paletteCache.set(artworkSrc, null);
          resolve(null);
          return;
        }

        if (bestScore < 0.35) {
          bestR = sumR / count;
          bestG = sumG / count;
          bestB = sumB / count;
        }

        // Keep contrast vibrant and safe on both dark & light themes
        const luma = (0.299 * bestR + 0.587 * bestG + 0.114 * bestB) / 255;
        if (luma < 0.34) {
          const boost = 0.38 / Math.max(0.08, luma);
          bestR = clampChannel(bestR * boost + 24, 60, 235);
          bestG = clampChannel(bestG * boost + 24, 60, 235);
          bestB = clampChannel(bestB * boost + 30, 80, 245);
        } else if (luma > 0.78) {
          bestR = clampChannel(bestR * 0.72, 40, 210);
          bestG = clampChannel(bestG * 0.72, 40, 210);
          bestB = clampChannel(bestB * 0.72, 40, 220);
        } else {
          bestR = clampChannel(bestR, 40, 240);
          bestG = clampChannel(bestG, 40, 240);
          bestB = clampChannel(bestB, 40, 245);
        }

        const palette: ArtworkAccentPalette = {
          rgb: `${bestR}, ${bestG}, ${bestB}`,
          hex: `#${toHex(bestR)}${toHex(bestG)}${toHex(bestB)}`,
        };
        paletteCache.set(artworkSrc, palette);
        resolve(palette);
      } catch {
        paletteCache.set(artworkSrc, null);
        resolve(null);
      }
    };
    img.onerror = () => {
      paletteCache.set(artworkSrc, null);
      resolve(null);
    };
    img.src = artworkSrc;
  });
}
