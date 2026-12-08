import { HeaderError, Headers, need, size } from './headers-common.ts';
import type { ImageSize } from './headers-common.ts';

// PNG 3: https://www.w3.org/TR/png-3/ (§5, §11.2 and §11.3.6). CRC covers type and payload.
const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

function crc(h: Headers, start: number, end: number): number {
  let value = 0xffffffff;
  for (let at = start; at < end; at++) value = crcTable[(value ^ h.bytes[at]!) & 255]! ^ (value >>> 8);
  return (value ^ 0xffffffff) >>> 0;
}

/** Minimal zlib envelope check across split IDAT/fdAT chunks; never inflates a byte. */
class ZlibHeader {
  length = 0;
  first = 0;
  add(h: Headers, at: number, end: number): void {
    if (this.length === 0 && at < end) this.first = h.u8(at);
    const second = this.length === 0 ? at + 1 : at;
    if (this.length <= 1 && second < end) {
      const flags = h.u8(second);
      need((this.first & 15) === 8 && this.first >>> 4 <= 7, 'Invalid PNG compression header');
      need(((this.first << 8) + flags) % 31 === 0 && !(flags & 32), 'Invalid PNG zlib flags');
    }
    this.length += end - at;
  }
  finish(): void {
    // Two-byte zlib header, at least a two-byte deflate block, four-byte Adler trailer.
    need(this.length >= 8, 'Missing PNG compressed image data');
  }
}

//                                                                                                      
const pngSize = (width: number, height: number, frames = 1): ImageSize =>
  size(width, height, frames, Infinity);

export function pngHeaders(h: Headers, requireAnimation = false): ImageSize {
  let at = 8;
  let width = 0;
  let height = 0;
  let color = -1;
  let depth = 0;
  let palette = 0;
  let transparency = false;
  let idat = false;
  let idatEnded = false;
  const defaultData = new ZlibHeader();
  let declared = 0;
  let animated = 0;
  let sequence = 0;
  let includedDefault = false;
  let frameData: ZlibHeader | undefined;
  let defaultFrame = false;
  while (at < h.bytes.length) {
    h.check(at, 12);
    const length = h.be32(at);
    const kind = h.text(at + 4, 4);
    need(/^[A-Za-z]{2}[A-Z][A-Za-z]$/.test(kind), 'Invalid PNG chunk type');
    const data = at + 8;
    const end = data + length;
    h.check(data, length + 4);
    need(h.be32(end) === crc(h, at + 4, end), 'PNG chunk CRC mismatch');
    need(at === 8 ? kind === 'IHDR' : kind !== 'IHDR', 'PNG requires one initial IHDR');
    if (idat && kind !== 'IDAT') idatEnded = true;
    if (kind === 'IHDR') {
      need(length === 13, 'Invalid PNG IHDR size');
      width = h.be32(data);
      height = h.be32(data + 4);
      pngSize(width, height);
      depth = h.u8(data + 8);
      color = h.u8(data + 9);
      const depths: Record<number, readonly number[]> = {
        0: [1, 2, 4, 8, 16],
        2: [8, 16],
        3: [1, 2, 4, 8],
        4: [8, 16],
        6: [8, 16],
      };
      need(depths[color]?.includes(depth), 'Invalid PNG color type or bit depth');
      need(
        h.u8(data + 10) === 0 && h.u8(data + 11) === 0 && h.u8(data + 12) <= 1,
        'Invalid PNG IHDR methods',
      );
    } else if (kind === 'PLTE') {
      need(!palette && !idat && !transparency && color !== 0 && color !== 4, 'Invalid PNG palette order');
      need(length > 0 && length % 3 === 0 && length <= 768, 'Invalid PNG palette size');
      palette = length / 3;
      need(color !== 3 || palette <= 2 ** depth, 'PNG palette exceeds bit depth');
    } else if (kind === 'tRNS') {
      need(!transparency && !idat, 'Invalid PNG transparency order');
      need(
        (color === 0 && length === 2) ||
          (color === 2 && length === 6) ||
          (color === 3 && length > 0 && length <= palette),
        'Invalid PNG transparency',
      );
      transparency = true;
    } else if (kind === 'acTL') {
      need(!declared && !idat && length === 8, 'Invalid APNG animation control');
      declared = h.be32(data);
      need(declared > 0, 'APNG must declare frames');
      pngSize(width, height, declared);
    } else if (kind === 'fcTL') {
      need(declared && length === 26, 'APNG frame without animation control');
      frameData?.finish();
      need(h.be32(data) === sequence++, 'APNG frame sequence mismatch');
      const fw = h.be32(data + 4);
      const fh = h.be32(data + 8);
      const x = h.be32(data + 12);
      const y = h.be32(data + 16);
      need(fw > 0 && fh > 0 && x + fw <= width && y + fh <= height, 'APNG frame outside canvas');
      need(h.u8(data + 24) <= 2 && h.u8(data + 25) <= 1, 'Invalid APNG frame methods');
      defaultFrame = !idat;
      if (defaultFrame) {
        need(
          animated === 0 && fw === width && fh === height && x === 0 && y === 0,
          'Invalid APNG default frame',
        );
        includedDefault = true;
      }
      animated++;
      need(animated <= declared, 'APNG has more frames than declared');
      pngSize(width, height, animated + (includedDefault ? 0 : 1));
      frameData = defaultFrame ? defaultData : new ZlibHeader();
    } else if (kind === 'IDAT') {
      need(!idatEnded && (color !== 3 || palette > 0), 'Invalid PNG image data order');
      idat = true;
      defaultData.add(h, data, end);
    } else if (kind === 'fdAT') {
      need(idat && declared && frameData && !defaultFrame && length >= 4, 'APNG data without a frame');
      need(h.be32(data) === sequence++, 'APNG data sequence mismatch');
      frameData.add(h, data + 4, end);
    } else if (kind === 'IEND') {
      need(length === 0 && end + 4 === h.bytes.length && idat, 'Invalid PNG end');
      defaultData.finish();
      frameData?.finish();
      need(!declared || animated === declared, 'APNG declared and actual frames disagree');
      if (requireAnimation && !declared)
        throw new HeaderError('mismatch', 'APNG MIME requires animation control');
      return pngSize(width, height, declared ? animated + (includedDefault ? 0 : 1) : 1);
    } else {
      need((h.u8(at + 4) & 32) !== 0, 'Unknown critical PNG chunk');
    }
    at = end + 4;
  }
  need(false, 'Missing PNG IEND');
}
