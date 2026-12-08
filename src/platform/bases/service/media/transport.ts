import type { LinkClient } from '../client.ts';
import { utf8 } from '../../../../core/link/sign.ts';
import {
  MEDIA_ACTIONS,
  MEDIA_JSON_BYTES,
  MediaError,
  object,
  requireMedia,
  type MediaTransport,
} from './protocol.ts';

/** Use the existing paired device client, including its verified responses and per-attempt consent hooks. */
export function deviceMediaTransport(client: Pick<LinkClient, 'call'>): MediaTransport {
  return {
    async call(action, input, guard) {
      requireMedia(MEDIA_ACTIONS.includes(action), 'path', 'Unknown media action');
      const body = JSON.stringify(input);
      requireMedia(utf8(body).byteLength <= MEDIA_JSON_BYTES, 'chunk', 'Media request exceeds 256 KiB');
      const answer = await client.call(`/v1/media/${action}`, body, 'POST', {
        prepare: () => guard.prepare(),
        canSend: () => guard.canSend(),
      });
      if (!answer.ok)
        throw new MediaError(
          answer.refusal?.error ?? answer.error,
          'The signed media request was refused',
          answer.error === 'network' ||
            answer.refusal?.error === 'unavailable' ||
            answer.refusal?.error === 'rate-limit' ||
            answer.refusal?.error === 'quota',
          { reason: answer.refusal?.reason, limit: answer.refusal?.limit },
        );
      requireMedia(
        answer.body.byteLength <= MEDIA_JSON_BYTES && object(answer.json) && answer.json.ok === true,
        'answer',
        'Invalid signed media answer',
      );
      requireMedia(guard.canSend(), 'stopped', 'Image access changed before accepting the answer');
      return answer.json;
    },
  };
}
