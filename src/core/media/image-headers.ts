import { HeaderError, Headers, IMAGE_HEADER_LIMITS } from './headers-common.ts';
import type { ImageHeaderFailure, ImageSize } from './headers-common.ts';
import { pngHeaders } from './png-headers.ts';
import { jpegHeaders } from './jpeg-headers.ts';
import { gifHeaders } from './gif-headers.ts';
import { webpHeaders } from './webp-headers.ts';

export { IMAGE_HEADER_LIMITS };
export type { ImageHeaderFailure };
export type ImageMime = 'image/png' | 'image/apng' | 'image/jpeg' | 'image/gif' | 'image/webp';
type ImageFamily = Exclude<ImageMime, 'image/apng'>;
export interface ImageMetadata extends ImageSize {
  mime: ImageMime;
  bytes: number;
}
export type ImageHeaderResult =
  { ok: true; metadata: ImageMetadata } | { ok: false; code: ImageHeaderFailure; detail: string };

const extensions = new Map<string, ImageMime>([
  ['png', 'image/png'],
  ['apng', 'image/apng'],
  ['jpg', 'image/jpeg'],
  ['jpeg', 'image/jpeg'],
  ['jpe', 'image/jpeg'],
  ['gif', 'image/gif'],
  ['webp', 'image/webp'],
]);

/**
 * Validate original bytes before admitting an image to the relay. MIME, extension and container must agree.
 * Work and reads are O(bytes), bounded by 10 MiB, with constant auxiliary memory and no image decoding,
 * decompression, network, filesystem access or input mutation. A success verifies structural metadata, not
 * the decodability of the compressed pixels (which cannot be proven by a headers-only validator).
 */
export function validateImageHeaders(bytes: Uint8Array, name: string, mime: string): ImageHeaderResult {
  try {
    if (bytes.byteLength > IMAGE_HEADER_LIMITS.bytes) throw new HeaderError('bytes', 'Image exceeds 10 MiB');
    const claimed = mime.trim().toLowerCase();
    if (![...extensions.values()].includes(claimed as ImageMime))
      throw new HeaderError('unsupported', 'Only PNG, JPEG, GIF and WebP can be relayed');
    const extension = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase();
    const named = extension ? extensions.get(extension) : undefined;
    if (!named) throw new HeaderError('unsupported', 'Unsupported image filename extension');
    if (named !== claimed) throw new HeaderError('mismatch', 'Filename extension and MIME disagree');
    const h = new Headers(bytes);
    const actual: ImageFamily | undefined =
      h.has(0, 8) && h.text(0, 8) === '\x89PNG\r\n\x1a\n'
        ? 'image/png'
        : h.has(0, 2) && h.be16(0) === 0xffd8
          ? 'image/jpeg'
          : h.has(0, 6) && ['GIF87a', 'GIF89a'].includes(h.text(0, 6))
            ? 'image/gif'
            : h.has(0, 12) && h.text(0, 4) === 'RIFF' && h.text(8, 4) === 'WEBP'
              ? 'image/webp'
              : undefined;
    if (!actual) throw new HeaderError('malformed', 'Image signature is missing or truncated');
    if (actual !== named && !(actual === 'image/png' && named === 'image/apng'))
      throw new HeaderError('mismatch', 'Image signature and MIME disagree');
    const parsers = {
      'image/png': pngHeaders,
      'image/jpeg': jpegHeaders,
      'image/gif': gifHeaders,
      'image/webp': webpHeaders,
    };
    const dimensions = actual === 'image/png' ? pngHeaders(h, named === 'image/apng') : parsers[actual](h);
    // The container family can be PNG while the verified source Content-Type remains registered image/apng.
    return { ok: true, metadata: { ...dimensions, mime: named, bytes: bytes.byteLength } };
  } catch (error) {
    if (error instanceof HeaderError) return { ok: false, code: error.code, detail: error.message };
    throw error;
  }
}
