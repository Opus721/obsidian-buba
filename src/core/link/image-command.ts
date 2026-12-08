// Narrow signed agent command. Transfer routes still only upload bytes; callers never submit a WireOp/source/actor.
import { COMMENT_KINDS, type CommentKind } from '../storage/types.ts';
import { SPACE } from './pair-link.ts';
import { sha256Hex } from './sign.ts';
import {
  parseImageTarget,
  mediaWireId as statusId,
  mediaWireObject as statusObject,
  type ImageTarget,
} from './media-wire.ts';

export const IMAGE_LINK_COMMAND = 'image-link';
export const IMAGE_COMMAND_IDEM = /^[A-Za-z0-9_-]{8,64}$/;
export interface ImageLinkInput {
  base: string;
  row: string;
  ref: string;
  target: ImageTarget;
  idem: string;
  newComment?: { text: string; kind?: CommentKind; thread?: string };
}
export type ImageLinkInputRead =
  { ok: true; input: ImageLinkInput } | { ok: false; why: 'shape' | 'target' | 'comment' };
export function readImageLinkInput(value: unknown): ImageLinkInputRead {
  if (
    !statusObject(value) ||
    Object.keys(value).some((key) => !['base', 'row', 'ref', 'target', 'idem', 'newComment'].includes(key)) ||
    !statusId(value.base) ||
    !statusId(value.row) ||
    !statusId(value.ref) ||
    typeof value.idem !== 'string' ||
    !IMAGE_COMMAND_IDEM.test(value.idem)
  )
    return { ok: false, why: 'shape' };
  const target = parseImageTarget(value.target);
  if (!target) return { ok: false, why: 'target' };
  const input: ImageLinkInput = {
    base: value.base,
    row: value.row,
    ref: value.ref,
    target,
    idem: value.idem,
  };
  if (target.kind !== 'new-comment')
    return value.newComment === undefined ? { ok: true, input } : { ok: false, why: 'comment' };
  const comment = value.newComment;
  if (
    !statusObject(comment) ||
    Object.keys(comment).some((key) => !['text', 'kind', 'thread'].includes(key)) ||
    typeof comment.text !== 'string' ||
    !comment.text.trim() ||
    comment.text.length > 64 * 1024 ||
    (comment.kind !== undefined && !(COMMENT_KINDS as readonly unknown[]).includes(comment.kind)) ||
    (comment.thread !== undefined && !statusId(comment.thread))
  )
    return { ok: false, why: 'comment' };
  input.newComment = {
    text: comment.text.trim(),
    ...(comment.kind === undefined ? {} : { kind: comment.kind as CommentKind }),
    ...(comment.thread === undefined ? {} : { thread: comment.thread }),
  };
  return { ok: true, input };
}

/** Public deterministic slot identity; the service recomputes it from the actual authenticated signer. */
export async function imageActionOid(space: string, signerId: string, idem: string): Promise<string> {
  if (!SPACE.test(space) || !/^k\.[A-Za-z0-9_-]{8,200}$/u.test(signerId) || !IMAGE_COMMAND_IDEM.test(idem))
    throw new Error('image-command-identity');
  return `img${(await sha256Hex(`buba-image-action-v1\n${space}\n${signerId}\n${idem}`)).slice(0, 60)}`;
}
