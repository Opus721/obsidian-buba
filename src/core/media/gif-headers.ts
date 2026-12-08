import { Headers, need, size } from './headers-common.ts';
import type { ImageSize } from './headers-common.ts';

// GIF89a: https://www.w3.org/Graphics/GIF/spec-gif89a.txt. Skip length-delimited LZW subblocks.
function blocks(h: Headers, at: number): { end: number; bytes: number } {
  let bytes = 0;
  for (;;) {
    const length = h.u8(at++);
    if (!length) return { end: at, bytes };
    h.check(at, length);
    bytes += length;
    at += length;
  }
}

export function gifHeaders(h: Headers): ImageSize {
  h.check(0, 13);
  const width = h.le16(6);
  const height = h.le16(8);
  size(width, height);
  const packed = h.u8(10);
  const globalColors = packed & 128 ? 2 << (packed & 7) : 0;
  need(!globalColors || h.u8(11) < globalColors, 'GIF background outside palette');
  let at = 13 + globalColors * 3;
  h.check(13, globalColors * 3);
  let frames = 0;
  let control = false;
  let transparent: number | undefined;
  while (at < h.bytes.length) {
    const kind = h.u8(at++);
    if (kind === 0x3b) {
      need(frames > 0 && !control && at === h.bytes.length, 'Invalid GIF trailer');
      return size(width, height, frames);
    }
    if (kind === 0x2c) {
      h.check(at, 9);
      const fw = h.le16(at + 4);
      const fh = h.le16(at + 6);
      need(
        fw > 0 && fh > 0 && h.le16(at) + fw <= width && h.le16(at + 2) + fh <= height,
        'GIF frame outside canvas',
      );
      const flags = h.u8(at + 8);
      need(!(flags & 24), 'Reserved GIF image flags');
      const localColors = flags & 128 ? 2 << (flags & 7) : 0;
      const colors = localColors || globalColors;
      need(colors > 0, 'GIF image has no color table');
      need(transparent === undefined || transparent < colors, 'GIF transparency outside palette');
      at += 9;
      h.check(at, localColors * 3 + 1);
      at += localColors * 3;
      const codeSize = h.u8(at++);
      need(codeSize >= 2 && codeSize <= 8, 'Invalid GIF LZW code size');
      const payload = blocks(h, at);
      need(payload.bytes > 0, 'Empty GIF image data');
      at = payload.end;
      size(width, height, ++frames);
      control = false;
      transparent = undefined;
    } else if (kind === 0x21) {
      need(h.text(0, 6) === 'GIF89a', 'GIF87a contains an extension');
      const label = h.u8(at++);
      if (label === 0xf9) {
        h.check(at, 6);
        need(!control && h.u8(at) === 4 && h.u8(at + 5) === 0, 'Invalid GIF graphics control');
        const flags = h.u8(at + 1);
        need(!(flags & 224) && ((flags >>> 2) & 7) <= 3, 'Invalid GIF graphics control flags');
        transparent = flags & 1 ? h.u8(at + 4) : undefined;
        control = true;
        at += 6;
      } else if (label === 0xfe) {
        at = blocks(h, at).end;
      } else if (label === 0xff) {
        need(h.u8(at) === 11, 'Invalid GIF application header');
        h.check(at + 1, 11);
        at = blocks(h, at + 12).end;
      } else if (label === 0x01) {
        h.check(at, 13);
        need(h.u8(at) === 12, 'Invalid GIF plain-text header');
        const fw = h.le16(at + 5);
        const fh = h.le16(at + 7);
        need(
          fw > 0 && fh > 0 && h.le16(at + 1) + fw <= width && h.le16(at + 3) + fh <= height,
          'GIF text grid outside canvas',
        );
        need(h.u8(at + 9) > 0 && h.u8(at + 10) > 0, 'Invalid GIF text cell size');
        need(globalColors > 0, 'GIF text has no global color table');
        need(h.u8(at + 11) < globalColors && h.u8(at + 12) < globalColors, 'GIF text color outside palette');
        need(transparent === undefined || transparent < globalColors, 'GIF transparency outside palette');
        at = blocks(h, at + 13).end;
        // Plain Text is a graphic rendering block too: its canvas counts and it consumes the pending GCE.
        size(width, height, ++frames);
        control = false;
        transparent = undefined;
      } else need(false, 'Unknown GIF extension');
    } else need(false, 'Unknown GIF block');
  }
  need(false, 'Missing GIF trailer');
}
