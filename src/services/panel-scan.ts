import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

import { detectPanels } from '@/domain/panels/detect';
import { base64ToBytes, decodePngGray, PngError } from '@/domain/panels/png';
import type { NormRect, ReadingDirection } from '@/domain/types';

/**
 * Device side of automatic panel detection. The platform's image engine
 * decodes the page and shrinks it to a small PNG (off the JS thread); the
 * pure detector in src/domain/panels does the rest. Nothing leaves the device.
 */

/** Detection width in pixels. Gutters stay several pixels wide, and the work stays small. */
export const SCAN_WIDTH = 320;

/**
 * Panels for one page file, in reading order. An unreadable or unsupported
 * thumbnail counts as "no panels"; a failure of the image engine itself throws,
 * so the page is tried again next time rather than marked empty for good.
 */
export async function scanPageFile(uri: string, pageWidth: number, direction: ReadingDirection): Promise<NormRect[]> {
  const context = ImageManipulator.manipulate(uri);
  try {
    const image = await context.resize({ width: Math.min(SCAN_WIDTH, Math.max(32, pageWidth)) }).renderAsync();
    try {
      const out = await image.saveAsync({ format: SaveFormat.PNG, base64: true });
      if (!out.base64) throw new Error('Image engine returned no data');
      try {
        return detectPanels(decodePngGray(base64ToBytes(out.base64)), { direction });
      } catch (e) {
        if (e instanceof PngError) return [];
        throw e;
      }
    } finally {
      image.release();
    }
  } finally {
    context.release();
  }
}
