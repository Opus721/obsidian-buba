import { Headers, need, size } from './headers-common.ts';
import type { ImageSize } from './headers-common.ts';

// https://developers.google.com/speed/webp/docs/riff_container. No recursive chunk descent.
interface Chunk {
  kind: string;
  data: number;
  end: number;
  next: number;
}
const known = new Set(['VP8X', 'ANIM', 'ANMF', 'ALPH', 'VP8 ', 'VP8L', 'ICCP', 'EXIF', 'XMP ', 'RIFF']);
const isUnknown = (kind: string): boolean => !known.has(kind);

function chunk(h: Headers, at: number, end: number): Chunk {
  h.check(at, 8, end);
  const length = h.le32(at + 4);
  const data = at + 8;
  const next = data + length + (length & 1);
  h.check(data, length + (length & 1), end);
  need(!(length & 1) || h.u8(next - 1) === 0, 'Nonzero WebP chunk padding');
  return { kind: h.text(at, 4), data, end: data + length, next };
}

function bitstream(h: Headers, c: Chunk): ImageSize & { alpha: boolean } {
  if (c.kind === 'VP8L') {
    h.check(c.data, 6, c.end);
    need(h.u8(c.data) === 0x2f, 'Invalid WebP lossless signature');
    const bits = h.le32(c.data + 1);
    need(bits >>> 29 === 0, 'Unknown WebP lossless version');
    return { ...size((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1), alpha: !!(bits & 0x10000000) };
  }
  need(c.kind === 'VP8 ', 'Missing WebP bitstream');
  h.check(c.data, 11, c.end);
  const tag = h.le24(c.data);
  need(!(tag & 1) && ((tag >>> 1) & 7) <= 3 && !!(tag & 16), 'Invalid WebP VP8 keyframe');
  need(h.text(c.data + 3, 3) === '\x9d\x01\x2a', 'Invalid WebP VP8 start code');
  const partition = tag >>> 5;
  need(partition > 0 && c.data + 10 + partition < c.end, 'Truncated WebP VP8 partition');
  const w = h.le16(c.data + 6);
  const v = h.le16(c.data + 8);
  need(!(w & 0xc000) && !(v & 0xc000), 'Scaled WebP VP8 frame is unsupported');
  return { ...size(w, v), alpha: false };
}

function alphaHeader(h: Headers, c: Chunk, width: number, height: number): void {
  h.check(c.data, 2, c.end);
  const flags = h.u8(c.data);
  need(!(flags & 0xc0) && ((flags >>> 4) & 3) <= 1 && (flags & 3) <= 1, 'Invalid WebP alpha header');
  if ((flags & 3) === 0)
    need(c.end - c.data - 1 === width * height, 'WebP raw alpha size disagrees with canvas');
}

/** Parse one ANMF image sequence, never nested ANMF/RIFF. */
function frame(h: Headers, at: number, end: number, width: number, height: number): boolean {
  let image = false;
  let alpha: Chunk | undefined;
  let transparent = false;
  while (at < end) {
    const c = chunk(h, at, end);
    if (c.kind === 'ALPH') {
      need(!image && !alpha, 'Invalid WebP frame alpha order');
      alphaHeader(h, c, width, height);
      alpha = c;
    } else if (c.kind === 'VP8 ' || c.kind === 'VP8L') {
      need(!image && (!alpha || c.kind === 'VP8 '), 'Multiple WebP frame bitstreams');
      const dimensions = bitstream(h, c);
      need(
        dimensions.width === width && dimensions.height === height,
        'WebP frame and bitstream dimensions disagree',
      );
      transparent = !!alpha || dimensions.alpha;
      image = true;
    } else {
      need(isUnknown(c.kind), 'Invalid WebP frame chunk');
    }
    at = c.next;
  }
  need(image, 'Missing WebP frame image');
  return transparent;
}

export function webpHeaders(h: Headers): ImageSize {
  need(h.le32(4) + 8 === h.bytes.length && !(h.bytes.length & 1), 'WebP RIFF size mismatch');
  let first = chunk(h, 12, h.bytes.length);
  // Unknown metadata does not participate in the order of reconstruction chunks. Its bounded RIFF envelope is
  // still checked, even before the first known chunk or between ALPH and its bitstream.
  while (isUnknown(first.kind)) {
    need(first.next < h.bytes.length, 'Missing WebP image');
    first = chunk(h, first.next, h.bytes.length);
  }
  if (first.kind !== 'VP8X') {
    const dimensions = bitstream(h, first);
    let at = first.next;
    while (at < h.bytes.length) {
      const extra = chunk(h, at, h.bytes.length);
      need(isUnknown(extra.kind), 'Simple WebP contains extra reconstruction chunks');
      at = extra.next;
    }
    return size(dimensions.width, dimensions.height);
  }
  need(first.end - first.data === 10, 'Invalid WebP VP8X size');
  const flags = h.u8(first.data);
  need(!(flags & 0xc1) && h.le24(first.data + 1) === 0, 'Reserved WebP VP8X flags');
  const width = h.le24(first.data + 4) + 1;
  const height = h.le24(first.data + 7) + 1;
  size(width, height);
  const animation = !!(flags & 2);
  let anim = false;
  let frames = 0;
  let alpha: Chunk | undefined;
  let transparent = false;
  let icc = false;
  let exif = false;
  let xmp = false;
  let at = first.next;
  while (at < h.bytes.length) {
    const c = chunk(h, at, h.bytes.length);
    if (c.kind === 'ICCP') {
      need(!icc && !anim && !frames && !alpha && c.end > c.data, 'Invalid WebP profile order');
      icc = true;
    } else if (c.kind === 'ANIM') {
      need(animation && !anim && !frames && c.end - c.data === 6, 'Invalid WebP animation control');
      anim = true;
    } else if (c.kind === 'ANMF') {
      need(animation && anim, 'WebP frame without animation control');
      h.check(c.data, 16, c.end);
      const x = h.le24(c.data) * 2;
      const y = h.le24(c.data + 3) * 2;
      const fw = h.le24(c.data + 6) + 1;
      const fh = h.le24(c.data + 9) + 1;
      need(
        x + fw <= width && y + fh <= height && !(h.u8(c.data + 15) & 0xfc),
        'Invalid WebP frame rectangle or flags',
      );
      size(width, height, ++frames);
      transparent = frame(h, c.data + 16, c.end, fw, fh) || transparent;
    } else if (c.kind === 'ALPH') {
      need(!animation && !alpha && !frames, 'Invalid WebP alpha order');
      alphaHeader(h, c, width, height);
      alpha = c;
    } else if (c.kind === 'VP8 ' || c.kind === 'VP8L') {
      need(!animation && !frames && (!alpha || c.kind === 'VP8 '), 'Invalid WebP still image order');
      const dimensions = bitstream(h, c);
      need(
        dimensions.width === width && dimensions.height === height,
        'WebP canvas and bitstream dimensions disagree',
      );
      transparent = !!alpha || dimensions.alpha;
      frames = 1;
    } else if (c.kind === 'EXIF' || c.kind === 'XMP ') {
      need(c.end > c.data, 'Empty WebP metadata');
      if (c.kind === 'EXIF') {
        need(!exif, 'Duplicate WebP EXIF');
        exif = true;
      } else {
        need(!xmp, 'Duplicate WebP XMP');
        xmp = true;
      }
    } else {
      need(isUnknown(c.kind), 'Invalid WebP chunk order');
    }
    at = c.next;
  }
  need(frames > 0 && (!animation || anim), 'Missing WebP image frames');
  need(
    icc === !!(flags & 32) && exif === !!(flags & 8) && xmp === !!(flags & 4),
    'WebP metadata flags disagree with chunks',
  );
  need(!transparent || !!(flags & 16), 'WebP transparency flag is missing');
  return size(width, height, frames);
}
