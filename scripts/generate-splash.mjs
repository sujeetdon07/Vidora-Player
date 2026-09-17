/**
 * generate-splash.mjs
 * Generates all Android density-specific splash_icon.png files and the
 * full-screen splash.png from the VidoVista logo source image.
 *
 * Splash icon sizes follow the Android adaptive icon spec:
 *   - The icon is centered on a white/dark background for the splash
 *   - splash_icon.png: just the logo (transparent bg) used by the Android 12+ splash screen
 *   - splash.png: full-screen background with centered logo (legacy Capacitor splash)
 */

import sharp from 'sharp';
import { promises as fs } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SOURCE = path.join(ROOT, 'src/assets/vidovista-logo.png');
const RES = path.join(ROOT, 'android/app/src/main/res');

// Android 12+ Splash Screen icon sizes (splash_icon.png)
// These are the sizes for the animated icon in the new splash API
const ICON_SIZES = [
  { dir: 'drawable',        size: 432 },  // default (xxhdpi baseline)
  { dir: 'drawable-mdpi',   size: 108 },
  { dir: 'drawable-hdpi',   size: 162 },
  { dir: 'drawable-xhdpi',  size: 216 },
  { dir: 'drawable-xxhdpi', size: 324 },
  { dir: 'drawable-xxxhdpi',size: 432 },
];

// Full-screen splash sizes (splash.png) - portrait canvas
const SPLASH_SIZES = [
  { dir: 'drawable-port-mdpi',   w: 320,  h: 480,  logoSize: 160 },
  { dir: 'drawable-port-hdpi',   w: 480,  h: 800,  logoSize: 240 },
  { dir: 'drawable-port-xhdpi',  w: 720,  h: 1280, logoSize: 360 },
  { dir: 'drawable-port-xxhdpi', w: 960,  h: 1600, logoSize: 480 },
  { dir: 'drawable-port-xxxhdpi',w: 1280, h: 1920, logoSize: 640 },
  // landscape
  { dir: 'drawable-land-mdpi',   w: 480,  h: 320,  logoSize: 160 },
  { dir: 'drawable-land-hdpi',   w: 800,  h: 480,  logoSize: 240 },
  { dir: 'drawable-land-xhdpi',  w: 1280, h: 720,  logoSize: 360 },
  { dir: 'drawable-land-xxhdpi', w: 1600, h: 960,  logoSize: 480 },
  { dir: 'drawable-land-xxxhdpi',w: 1920, h: 1280, logoSize: 640 },
  // generic (used as fallback)
  { dir: 'drawable',             w: 960,  h: 1600, logoSize: 480, filename: 'splash.png' },
];

// Background color matching the app dark theme
const BG_DARK = { r: 7, g: 9, b: 19, alpha: 1 };

async function generateSplashIcons() {
  console.log('🎨 Generating splash_icon.png for all densities...');
  for (const { dir, size } of ICON_SIZES) {
    const outPath = path.join(RES, dir, 'splash_icon.png');
    await sharp(SOURCE)
      .resize(size, size, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png()
      .toFile(outPath);
    console.log(`  ✅ ${dir}/splash_icon.png (${size}x${size})`);
  }
}

async function generateSplashScreens() {
  console.log('\n🖼️  Generating splash.png full-screen backgrounds...');
  for (const { dir, w, h, logoSize, filename = 'splash.png' } of SPLASH_SIZES) {
    const outPath = path.join(RES, dir, filename);

    // Resize logo to fit within logoSize x logoSize, keeping transparency
    const logoBuffer = await sharp(SOURCE)
      .resize(logoSize, logoSize, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png()
      .toBuffer();

    // Create dark background canvas and composite the logo centered
    await sharp({
      create: {
        width: w,
        height: h,
        channels: 4,
        background: BG_DARK,
      }
    })
    .composite([{
      input: logoBuffer,
      gravity: 'centre',
    }])
    .png()
    .toFile(outPath);

    console.log(`  ✅ ${dir}/${filename} (${w}x${h}, logo: ${logoSize}px)`);
  }
}

async function main() {
  console.log('🚀 VidoVista Splash Screen Generator\n');
  console.log(`📁 Source: ${SOURCE}`);

  // Verify source exists
  await fs.access(SOURCE);

  await generateSplashIcons();
  await generateSplashScreens();

  console.log('\n✨ All splash assets generated successfully!');
  console.log('📦 Run: npx cap sync android  (to sync to Android project)');
}

main().catch(err => {
  console.error('❌ Error:', err.message);
  process.exit(1);
});
