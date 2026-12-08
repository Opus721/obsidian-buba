import { seededId } from '../../bases/ids.ts';
import { personPath, type Person } from '../../bases/people.ts';
import { stableJson } from '../../link/canonical.ts';
import { sha256Hex } from '../../link/sign.ts';
import { readCommentSource, type LinearCommentPerson } from '../../storage/comment-source.ts';
import { COMMENT_FILES_MAX, formatLine, parseLine, QUOTE_MAX } from '../../storage/journal.ts';
import { journalPath, type JournalLine } from '../../storage/types.ts';
import { convertAgentNotes } from '../agent-notes.ts';
import { attachImportRecord, IMPORT_DEVICE, object, ref, word, type ImportModel } from './model.ts';
import { importTime } from './prepare.ts';
import { rewriteLinearMarkdown, type LinearMarkdownMap } from './rewrite.ts';
import type { LinearImportInput, PreparedLinearObject } from './types.ts';

/** Ordinary comment.add/done words with historical source, never synthetic role/owner events. */
export async function linearCommentFiles(
  model: ImportModel,
  input: LinearImportInput,
  links: LinearMarkdownMap,
  ownerFiles: ReadonlyMap<string, LinearMarkdownMap['files']>,
): Promise<Map<string, string>> {
  const files = new Map<string, JournalLine[]>();
  const fail = (code: string, source: PreparedLinearObject) =>
    model.errors.push({ code, type: source.type, id: source.id, retryable: false });
  const importedAuthors = new Map<string, Person>();
  const used = new Set(
    [...model.sources.values()].map((source) => source.targetId).concat(input.occupiedIds ?? []),
  );
  for (const base of model.bases) {
    used.add(base.id);
    for (const field of base.fields) used.add(field.id);
  }
  const actor = async (
    value: unknown,
    source: PreparedLinearObject,
    kind: 'User' | 'ExternalUser' | 'BotActor' = 'User',
  ): Promise<{ original: LinearCommentPerson | null; person?: Person }> => {
    const identity = ref(value);
    if (!identity) return { original: null };
    const known = model.sources.get(`${kind}:${identity}`);
    const raw = known?.node ?? object(value);
    const name = word(raw?.displayName) || word(raw?.name) || word(raw?.userDisplayName);
    if (!raw || !name) {
      fail('comment-author-source-missing', source);
      return { original: null };
    }
    const original = { id: identity, name };
    const key = `${kind}:${identity}`;
    const existing = model.people.get(known?.key ?? '') ?? importedAuthors.get(key);
    if (existing) return { original, person: existing };
    const createdAt = importTime(raw.createdAt) ?? (kind === 'BotActor' ? '1970-01-01T00:00:00.000Z' : null);
    const updatedAt = importTime(raw.updatedAt) ?? createdAt;
    if (!createdAt || !updatedAt) {
      fail('comment-author-time-missing', source);
      return { original };
    }
    let suffix = 0;
    let id: string;
    do {
      id = seededId(
        Date.parse(createdAt),
        `linear:${input.workspace}:${kind}:${identity}${suffix ? `:${suffix}` : ''}`,
      );
      suffix++;
    } while (used.has(id));
    used.add(id);
    const sourceHash = await sha256Hex(`${stableJson(raw)}\n`);
    const person: Person = {
      id,
      name: `${name} · Linear ${identity}`,
      color: 'gray',
      kind: 'person',
      extra: {
        linearSource: {
          v: 1,
          workspace: input.workspace,
          type: kind,
          id: identity,
          url: '',
          createdAt,
          updatedAt,
          sourceHash,
          raw,
        },
      },
    };
    importedAuthors.set(key, person);
    model.people.set(key, person);
    model.mapping.ids[key] = { person: id, path: personPath(id), sourceHash };
    model.facts.people.push({ key, person: id, path: personPath(id) });
    return { original, person };
  };
  const root = (source: PreparedLinearObject): PreparedLinearObject | undefined => {
    const seen = new Set<string>();
    let current = source;
    while (true) {
      if (seen.has(current.key)) {
        fail('comment-parent-cycle', source);
        return undefined;
      }
      seen.add(current.key);
      const id = ref(current.node.parent ?? current.node.parentId);
      if (!id) return current;
      const parent = model.sources.get(`Comment:${id}`);
      if (!parent) {
        fail('comment-parent-missing', source);
        return undefined;
      }
      if (parent.createdAt > current.createdAt) {
        fail('comment-parent-time', source);
        return undefined;
      }
      current = parent;
    }
  };
  const allPaths = new Set(
    [...ownerFiles.values()].flatMap((map) => Object.values(map).map((file) => file.path)),
  );
  const add = (line: JournalLine) => {
    const path = journalPath(IMPORT_DEVICE, Date.parse(line.at));
    const group = files.get(path) ?? [];
    group.push(line);
    files.set(path, group);
  };
  for (const source of model.sources.values()) {
    if (source.type !== 'Comment') continue;
    const owner = attachImportRecord(model, source, input.workspace);
    const first = root(source);
    if (!owner || !first) continue;
    const author = await actor(
      source.node.user ?? source.node.externalUser ?? source.node.botActor,
      source,
      source.node.user != null ? 'User' : source.node.externalUser != null ? 'ExternalUser' : 'BotActor',
    );
    const behalf = source.node.onBehalfOf ? await actor(source.node.onBehalfOf, source) : undefined;
    const edited = source.node.editedAt ? importTime(source.node.editedAt) : null;
    const resolved = source.node.resolvedAt ? importTime(source.node.resolvedAt) : null;
    if (
      (source.node.editedAt && !edited) ||
      (source.node.resolvedAt && !resolved) ||
      (resolved && resolved < source.createdAt)
    ) {
      fail('comment-time-invalid', source);
      continue;
    }
    const quote = word(source.node.quotedText);
    const notes = convertAgentNotes(word(source.node.body ?? object(source.node.documentContent)?.content));
    if (!notes.ok) {
      fail('comment-notes-conversion', source);
      continue;
    }
    const currentLinks = { ...links, files: ownerFiles.get(owner.id) ?? {} };
    const rewritten = rewriteLinearMarkdown(notes.text, currentLinks);
    if (!rewritten.ok) {
      fail('comment-markdown-conversion', source);
      continue;
    }
    for (const warning of rewritten.warnings)
      model.warnings.push({
        code: `markdown-${warning.code}`,
        type: source.type,
        id: source.id,
        retryable: false,
      });
    const attachments = [
      ...new Set([
        ...rewritten.replacements
          .filter((replacement) => allPaths.has(replacement.target))
          .map((replacement) => replacement.target),
        ...input.blobs
          .filter((blob) => blob.sourceType === 'Comment' && blob.sourceId === source.id)
          .flatMap((blob) => (currentLinks.files[blob.url] ? [currentLinks.files[blob.url]!.path] : [])),
      ]),
    ];
    const provenance = readCommentSource({
      kind: 'linear',
      v: 1,
      workspace: input.workspace,
      id: source.id,
      originalAt: source.createdAt,
      sourceHash: source.sourceHash,
      author: author.original,
      ...(behalf ? { onBehalfOf: behalf.original } : {}),
      ...(edited ? { editedAt: edited, latestRevisionOnly: true } : {}),
      ...(resolved ? { resolvedAt: resolved } : {}),
      ...(ref(source.node.parent ?? source.node.parentId)
        ? { parentId: ref(source.node.parent ?? source.node.parentId) }
        : {}),
      ...(quote.length > QUOTE_MAX ? { originalQuote: quote } : {}),
      ...(attachments.length > COMMENT_FILES_MAX ? { originalFiles: attachments } : {}),
    });
    if (!provenance) {
      fail('comment-provenance-invalid', source);
      continue;
    }
    const thread = first.id === source.id ? undefined : first.targetId;
    const line: JournalLine = {
      v: 1,
      at: source.createdAt,
      dev: IMPORT_DEVICE,
      op: 'comment.add',
      path: owner.path,
      id: source.targetId,
      text: rewritten.text,
      when: source.createdAt,
      ...(author.person ? { person: author.person.id } : {}),
      ...(thread ? { thread } : {}),
      ...(quote ? { quote: quote.slice(0, QUOTE_MAX) } : {}),
      ...(attachments.length ? { files: attachments.slice(0, COMMENT_FILES_MAX) } : {}),
      source: provenance,
    };
    if (parseLine(formatLine(line)).kind !== 'line') {
      fail('comment-journal-invalid', source);
      continue;
    }
    add(line);
    if (resolved) {
      const resolver = source.node.resolvingUser ? await actor(source.node.resolvingUser, source) : undefined;
      add({
        v: 1,
        at: resolved,
        dev: IMPORT_DEVICE,
        op: 'comment.done',
        path: owner.path,
        id: source.targetId,
        done: true,
        ...(resolver?.person ? { doneBy: resolver.person.id } : {}),
      });
    }
    Object.assign(model.mapping.ids[source.key]!, {
      base: owner.base.id,
      row: owner.id,
      path: owner.path,
      comment: source.targetId,
    });
    model.facts.comments.push({
      key: source.key,
      path: owner.path,
      comment: source.targetId,
      ...(author.person ? { person: author.person.id } : {}),
      ...(thread ? { thread } : {}),
      ...(quote ? { quote } : {}),
      files: attachments,
    });
  }
  return new Map(
    [...files].map(([path, lines]) => [
      path,
      lines
        .map((line) => formatLine(line))
        .sort((a, b) => {
          const left = JSON.parse(a) as { at: string };
          const right = JSON.parse(b) as { at: string };
          return left.at < right.at ? -1 : left.at > right.at ? 1 : a < b ? -1 : a > b ? 1 : 0;
        })
        .join(''),
    ]),
  );
}
