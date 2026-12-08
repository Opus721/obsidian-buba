//                                                                                                                
// answers one. Grouping is the thread view's (`commentThreads`); messages are given as stored — id, text, date,
// device, the agent's sign — not as the panel words them. No `obsidian` import.
import { commentThreads } from '../comments/comments.ts';
import type { FileComment } from '../storage/types.ts';

/** A message of a thread in a command's answer. */
export interface ThreadMessageInfo {
  id: string;
  text: string;
  at: string;
  device: string;
  by?: FileComment['by'];
}

/** An open thread in a command's answer: the id answers name, the quoted piece of text, the messages by time. */
export interface ThreadInfo {
  id: string;
  quote: string | null;
  messages: ThreadMessageInfo[];
}

/** The file's open threads (resolved ones are done with), by the time of their first message. */
export function openThreads(comments: readonly FileComment[]): ThreadInfo[] {
  const byId = new Map(comments.map((c) => [c.id, c]));
  return commentThreads(comments, undefined)
    .filter((th) => !th.resolved)
    .map((th) => ({
      id: th.id,
      quote: th.quote,
      messages: th.messages.map((m) => {
        const raw = byId.get(m.id);
        return {
          id: m.id,
          text: m.text,
          at: raw?.at ?? '',
          device: raw?.device ?? '',
          ...(raw?.by ? { by: raw.by } : {}),
        };
      }),
    }));
}

/** The open thread `id` names — its first message or any of its messages — or `null`. */
export function openThreadOf(comments: readonly FileComment[], id: string): string | null {
  const th = commentThreads(comments, undefined).find(
    (each) => !each.resolved && (each.id === id || each.messages.some((m) => m.id === id)),
  );
  return th?.id ?? null;
}
