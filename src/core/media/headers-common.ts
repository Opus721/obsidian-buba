/*                                                                                        */
export const IMAGE_HEADER_LIMITS = Object.freeze({
  bytes: 10 * 1024 * 1024,
  side: 16_384,
  pixels: 40_000_000,
  frames: 500,
});

export type ImageHeaderFailure =
  'unsupported' | 'mismatch' | 'malformed' | 'bytes' | 'dimensions' | 'pixels' | 'frames';

export class HeaderError extends Error {
  readonly code: ImageHeaderFailure;
  constructor(code: ImageHeaderFailure, detail: string) {
    super(detail);
    this.code = code;
  }
}

export function need(condition: unknown, detail: string): asserts condition {
  if (!condition) throw new HeaderError('malformed', detail);
}

export interface ImageSize {
  width: number;
  height: number;
  /** All encoded graphics, including GIF Plain Text and an APNG default image outside the animation. */
  frames: number;
}

export function size(
  width: number,
  height: number,
  frames = 1,
  maxFrames: number = IMAGE_HEADER_LIMITS.frames,
): ImageSize {
  need(width > 0 && height > 0, 'Zero image dimension');
  if (width > IMAGE_HEADER_LIMITS.side || height > IMAGE_HEADER_LIMITS.side)
    throw new HeaderError('dimensions', 'Image side exceeds 16384 pixels');
  if (frames > maxFrames) throw new HeaderError('frames', 'Image exceeds 500 frames');
  if (width * height * frames > IMAGE_HEADER_LIMITS.pixels)
    throw new HeaderError('pixels', 'Canvas pixels across all frames exceed 40000000');
  return { width, height, frames };
}

/** All reads are bounded, including reads within nested RIFF chunks. Never copies the input. */
export class Headers {
  readonly bytes: Uint8Array;
  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
  }

  has(at: number, length: number, end = this.bytes.length): boolean {
    return at >= 0 && length >= 0 && at + length <= end && end <= this.bytes.length;
  }

  check(at: number, length: number, end = this.bytes.length): void {
    need(this.has(at, length, end), 'Truncated image structure');
  }

  u8(at: number): number {
    this.check(at, 1);
    return this.bytes[at]!;
  }

  be16(at: number): number {
    this.check(at, 2);
    return this.bytes[at]! * 256 + this.bytes[at + 1]!;
  }

  le16(at: number): number {
    return this.u8(at) + this.u8(at + 1) * 256;
  }

  le24(at: number): number {
    return this.le16(at) + this.u8(at + 2) * 65_536;
  }

  be32(at: number): number {
    return this.be16(at) * 65_536 + this.be16(at + 2);
  }

  le32(at: number): number {
    return this.le16(at) + this.le16(at + 2) * 65_536;
  }

  text(at: number, length: number): string {
    this.check(at, length);
    let value = '';
    for (let n = at; n < at + length; n++) value += String.fromCharCode(this.bytes[n]!);
    return value;
  }
}
