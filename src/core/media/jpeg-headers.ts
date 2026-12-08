import { HeaderError, Headers, need, size } from './headers-common.ts';
import type { ImageSize } from './headers-common.ts';

// ITU T.81 Annex B: https://www.w3.org/Graphics/JPEG/itu-t81.pdf.
// Non-hierarchical Huffman/arithmetic DCT and lossless JPEG, including DNL after the first scan. Multi-frame
// DHP/EXP requires a separate structural model; its aggregate limits are not inferred from the first SOF alone.
export function jpegHeaders(h: Headers): ImageSize {
  let at = 2;
  let width = 0;
  let height = 0;
  let progressive = false;
  let lossless = false;
  let arithmetic = false;
  let precision = 0;
  let scans = 0;
  let afterFirstScan = false;
  let requiresDnl = false;
  let dnl = false;
  let restartInterval = 0;
  const components = new Map<number, number>();
  const samplingFactors = new Map<number, number>();
  let maxHorizontal = 0;
  const progression = new Map<number, Int8Array>();
  const seenComponents = new Set<number>();
  const quantization = new Set<number>();
  const huffman = new Set<number>();
  while (at < h.bytes.length) {
    need(h.u8(at++) === 0xff, 'Missing JPEG marker');
    while (h.u8(at) === 0xff) at++;
    const marker = h.u8(at++);
    const firstScanBoundary = afterFirstScan;
    afterFirstScan = false;
    if (requiresDnl && scans > 0)
      need(marker === 0xdc && firstScanBoundary, 'Missing JPEG DNL after first scan');
    if (marker === 0xd9) {
      need(
        scans > 0 && at === h.bytes.length && seenComponents.size === components.size,
        'Incomplete JPEG image',
      );
      return size(width, height);
    }
    need(
      marker !== 0 && marker !== 0xd8 && marker !== 1 && !(marker >= 0xd0 && marker <= 0xd7),
      'Unexpected JPEG marker',
    );
    const length = h.be16(at);
    need(length >= 2, 'Invalid JPEG segment length');
    h.check(at, length);
    const data = at + 2;
    const end = at + length;
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      if (![0xc0, 0xc1, 0xc2, 0xc3, 0xc9, 0xca, 0xcb].includes(marker))
        throw new HeaderError(
          'unsupported',
          'Hierarchical JPEG differential frames require DHP/EXP validation',
        );
      need(!width, 'Multiple JPEG frame headers');
      h.check(data, 6, end);
      progressive = marker === 0xc2 || marker === 0xca;
      lossless = marker === 0xc3 || marker === 0xcb;
      arithmetic = marker >= 0xc9;
      precision = h.u8(data);
      need(
        marker === 0xc0
          ? precision === 8
          : lossless
            ? precision >= 2 && precision <= 16
            : precision === 8 || precision === 12,
        'Invalid JPEG sample precision for coding mode',
      );
      height = h.be16(data + 1);
      width = h.be16(data + 3);
      requiresDnl = height === 0;
      // A zero Y defers only the height: the width is still bounded now. No success is possible until DNL gives
      // a nonzero final height immediately after the first scan (T.81 B.2.2/B.2.5).
      size(width, height || 1);
      const count = h.u8(data + 5);
      need(
        count >= 1 && (!progressive || count <= 4) && length === 8 + 3 * count,
        'Invalid JPEG frame components',
      );
      for (let n = 0; n < count; n++) {
        const p = data + 6 + n * 3;
        const id = h.u8(p);
        const sampling = h.u8(p + 1);
        const table = h.u8(p + 2);
        need(
          !components.has(id) &&
            sampling >>> 4 >= 1 &&
            sampling >>> 4 <= 4 &&
            (sampling & 15) >= 1 &&
            (sampling & 15) <= 4 &&
            (lossless ? table === 0 : table <= 3),
          'Invalid JPEG component descriptor',
        );
        components.set(id, table);
        samplingFactors.set(id, sampling);
        maxHorizontal = Math.max(maxHorizontal, sampling >>> 4);
        progression.set(id, new Int8Array(64).fill(-1));
      }
    } else if (marker === 0xdb) {
      let p = data;
      need(p < end, 'Empty JPEG quantization tables');
      while (p < end) {
        const info = h.u8(p++);
        const precision = info >>> 4;
        need(precision <= 1 && (info & 15) <= 3, 'Invalid JPEG quantization table');
        const bytes = precision ? 128 : 64;
        h.check(p, bytes, end);
        for (let i = 0; i < 64; i++)
          need((precision ? h.be16(p + i * 2) : h.u8(p + i)) > 0, 'Zero JPEG quantization value');
        quantization.add(info & 15);
        p += bytes;
      }
    } else if (marker === 0xc4) {
      let p = data;
      need(p < end, 'Empty JPEG Huffman tables');
      while (p < end) {
        h.check(p, 17, end);
        const info = h.u8(p++);
        need(info >>> 4 <= 1 && (info & 15) <= 3, 'Invalid JPEG Huffman table identifier');
        let count = 0;
        let leaves = 1;
        for (let bits = 0; bits < 16; bits++) {
          const n = h.u8(p++);
          count += n;
          leaves = leaves * 2 - n;
          need(leaves > 0, 'Oversubscribed JPEG Huffman tree');
        }
        need(count > 0 && count <= 256, 'Invalid JPEG Huffman symbol count');
        h.check(p, count, end);
        huffman.add(info);
        p += count;
      }
    } else if (marker === 0xcc) {
      // SOI establishes default arithmetic conditioning. DAC may replace any destination before its scan.
      need(length >= 4 && (length - 2) % 2 === 0, 'Invalid JPEG arithmetic conditioning length');
      for (let p = data; p < end; p += 2) {
        const info = h.u8(p);
        const value = h.u8(p + 1);
        need(info >>> 4 <= 1 && (info & 15) <= 3, 'Invalid JPEG arithmetic table identifier');
        need(
          info >>> 4 === 0 ? (value & 15) <= value >>> 4 : value >= 1 && value <= 63,
          'Invalid JPEG arithmetic conditioning value',
        );
      }
    } else if (marker === 0xdc) {
      need(
        width && scans === 1 && firstScanBoundary && !dnl && length === 4,
        'Invalid JPEG DNL order or size',
      );
      const lines = h.be16(data);
      size(width, lines);
      height = lines;
      requiresDnl = false;
      dnl = true;
    } else if (marker === 0xdd) {
      need(length === 4, 'Invalid JPEG restart interval');
      restartInterval = h.be16(data);
    } else if (marker === 0xda) {
      need(width && components.size, 'JPEG scan without frame');
      h.check(data, 1, end);
      const count = h.u8(data);
      need(
        count >= 1 && count <= 4 && count <= components.size && length === 6 + count * 2,
        'Invalid JPEG scan components',
      );
      const spectral = data + 1 + 2 * count;
      const start = h.u8(spectral);
      const stop = h.u8(spectral + 1);
      const approximation = h.u8(spectral + 2);
      if (lossless) {
        need(
          start >= 1 &&
            start <= 7 &&
            stop === 0 &&
            approximation >>> 4 === 0 &&
            (approximation & 15) < precision,
          'Invalid lossless JPEG predictor or point transform',
        );
      } else if (progressive) {
        need(
          start <= stop && stop <= 63 && (start !== 0 || stop === 0) && (start === 0 || count === 1),
          'Invalid progressive JPEG spectral range',
        );
        const high = approximation >>> 4;
        const low = approximation & 15;
        need(
          high <= 13 && low <= 13 && (high === 0 || high === low + 1),
          'Invalid progressive JPEG approximation',
        );
      } else
        need(start === 0 && stop === 63 && approximation === 0, 'Invalid sequential JPEG scan parameters');
      const scanComponents = new Set<number>();
      let units = 0;
      let singleHorizontal = 1;
      for (let n = 0; n < count; n++) {
        const id = h.u8(data + 1 + 2 * n);
        const tables = h.u8(data + 2 + 2 * n);
        need(components.has(id) && !scanComponents.has(id), 'Unknown or duplicate JPEG scan component');
        const sampling = samplingFactors.get(id)!;
        singleHorizontal = sampling >>> 4;
        units += singleHorizontal * (sampling & 15);
        need(lossless || quantization.has(components.get(id)!), 'Missing JPEG quantization table');
        const dc = tables >>> 4;
        const ac = tables & 15;
        need(dc <= 3 && ac <= 3, 'Invalid JPEG scan table selectors');
        need(!lossless || ac === 0, 'Lossless JPEG AC selector must be zero');
        need(
          arithmetic || (progressive && (start !== 0 || approximation >>> 4 !== 0)) || huffman.has(dc),
          'Missing JPEG DC table',
        );
        need(
          arithmetic || lossless || (progressive && start === 0) || huffman.has(16 | ac),
          'Missing JPEG AC table',
        );
        const previous = progression.get(id)!;
        if (progressive) {
          need(start === 0 || previous[0]! >= 0, 'JPEG AC scan precedes DC scan');
          const high = approximation >>> 4;
          const low = approximation & 15;
          for (let coefficient = start; coefficient <= stop; coefficient++) {
            need(previous[coefficient] === (high === 0 ? -1 : high), 'Invalid JPEG refinement order');
            previous[coefficient] = low;
          }
        } else {
          need(!seenComponents.has(id), 'Repeated sequential JPEG component');
        }
        scanComponents.add(id);
        seenComponents.add(id);
      }
      need(count === 1 || units <= 10, 'JPEG interleaved MCU exceeds ten data units');
      if (lossless && restartInterval) {
        // A lossless data unit is one sample, not an 8x8 DCT block. H.1 requires whole MCU rows per restart;
        // a non-interleaved component has its own scaled width, while an interleaved scan uses the frame's Hmax.
        const columns = Math.ceil((width * (count === 1 ? singleHorizontal : 1)) / maxHorizontal);
        need(restartInterval % columns === 0, 'Lossless JPEG restart interval splits an MCU row');
      }
      // Scan entropy only for marker boundaries, stuffing and restart order; no Huffman decoding.
      let p = end;
      let payload = 0;
      let restart = 0;
      for (;;) {
        const value = h.u8(p++);
        if (value !== 0xff) {
          payload++;
          continue;
        }
        const mark = p - 1;
        while (h.u8(p) === 0xff) p++;
        const next = h.u8(p);
        if (next === 0) {
          need(p === mark + 1, 'Invalid JPEG byte stuffing');
          payload++;
          p++;
        } else if (next >= 0xd0 && next <= 0xd7) {
          need(restartInterval > 0 && next === 0xd0 + (restart++ % 8), 'Invalid JPEG restart marker');
          p++;
        } else {
          // Arithmetic termination may discard every final zero byte (T.81 D.1.8). A scan is still bounded by
          // its next marker; Huffman scans do not have that termination rule and require actual entropy bytes.
          need(arithmetic || payload > 0, 'Empty JPEG entropy scan');
          at = mark;
          scans++;
          afterFirstScan = scans === 1;
          break;
        }
      }
      continue;
    } else if (marker === 0xde || marker === 0xdf || marker === 0xc8) {
      throw new HeaderError(
        'unsupported',
        'JPEG hierarchy or reserved structural extension cannot be verified',
      );
    } else {
      need((marker >= 0xe0 && marker <= 0xef) || marker === 0xfe, 'Unknown JPEG segment');
    }
    at = end;
  }
  need(false, 'Missing JPEG EOI');
}
