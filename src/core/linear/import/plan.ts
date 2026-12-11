import { importTranslator } from '../../i18n/dict/linear-import.ts';
import { currentLanguage } from '../../i18n/index.ts';
import { JOURNAL_DIR } from '../../storage/types.ts';
import { baseJson } from '../../bases/base.ts';
import { fieldJson } from '../../bases/fields.ts';
import { toYaml } from '../../bases/notion.ts';
import { basePaths, fieldPath, rowFilesDir, rowsFilter, VIEW_TYPE } from '../../bases/paths.ts';
import { personJson, personPath } from '../../bases/people.ts';
import { fileLink } from '../../bases/links.ts';
import { sha256Hex } from '../../link/sign.ts';
import { convertAgentNotes } from '../agent-notes.ts';
import { linearHistoryFiles } from './history.ts';
import { linearCommentFiles } from './comments.ts';
import { attachImportRecord, buildLinearModel, importOwner, word } from './model.ts';
import { prepareLinearImport } from './prepare.ts';
import { importedRowText } from './row-text.ts';
import {
  initialMilestoneRevision,
  MILESTONE_KEY,
  milestoneRowData,
  readMilestoneMarker,
  validateStageOwner,
} from '../../bases/milestone.ts';
import { rewriteLinearMarkdown, type LinearMarkdownMap } from './rewrite.ts';
import type { LinearImportInput, LinearImportResult, PureLinearImportPlan } from './types.ts';

/** A real, deterministic Bases file plan. G6 only checks paths/CAS and durably materializes these bytes. */
export async function planLinearImport(input: LinearImportInput): Promise<LinearImportResult> {
  const language = input.language ?? currentLanguage();
  const t = importTranslator(language);
  const prepared = await prepareLinearImport(input);
  if (!prepared.ok) return { ok: false, errors: prepared.errors, writes: [], materializations: [] };
  const model = buildLinearModel({ ...input, language }, prepared.objects);
  const milestoneEvidence = model.facts.milestones;
  if (milestoneEvidence) {
    milestoneEvidence.v = 2;
    milestoneEvidence.initialRevisions = {};
    const ownerField = model.bases
      .find((base) => base.id === milestoneEvidence.catalogBase)
      ?.fields.find((field) => field.id === milestoneEvidence.ownerField);
    for (const row of model.rows.values()) {
      if (row.source.type !== 'ProjectMilestone' || !ownerField) continue;
      const marker = readMilestoneMarker(row.fm[MILESTONE_KEY]),
        owner = validateStageOwner(row.fm, ownerField);
      if (!marker || !owner) continue; // The model already records a blocking ownership diagnostic.
      const revision = await initialMilestoneRevision({
        catalogBase: row.base.id,
        rowId: row.id,
        owner,
        archived: marker.archived === true,
      });
      row.fm = milestoneRowData(row.fm, { ...marker, revision });
      milestoneEvidence.initialRevisions[row.id] = revision;
    }
  }
  const desired = new Map<string, string>();
  const materializations: PureLinearImportPlan['materializations'] = [];
  const links: LinearMarkdownMap = { references: {}, files: {} };
  const ownerFiles = new Map<string, LinearMarkdownMap['files']>();
  const materialized = new Set<string>();
  const fail = (code: string, type?: string, id?: string, path?: string) =>
    model.errors.push({
      code,
      ...(type ? { type } : {}),
      ...(id ? { id } : {}),
      ...(path ? { path } : {}),
      retryable: false,
    });
  const histories = linearHistoryFiles(model, input);
  for (const source of prepared.objects) {
    if (['Attachment', 'ProjectAttachment', 'EntityExternalLink'].includes(source.type)) {
      const owner = attachImportRecord(model, source, input.workspace);
      if (
        owner &&
        source.node.url &&
        /^https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/\d+(?:$|[?#])/.test(word(source.node.url))
      ) {
        const current = Array.isArray(owner.fm.PR) ? (owner.fm.PR as string[]) : [];
        owner.fm.PR = [...new Set([...current, word(source.node.url)])];
      }
    }
    if (source.type === 'ProjectRelation' || source.type === 'InitiativeToProject')
      attachImportRecord(model, source, input.workspace);
  }
  const sortedInput = {
    ...input,
    blobs: [...input.blobs].sort((a, b) =>
      `${a.sourceType}:${a.sourceId}:${a.url}:${a.sha256}` <
      `${b.sourceType}:${b.sourceId}:${b.url}:${b.sha256}`
        ? -1
        : 1,
    ),
  };
  for (const blob of sortedInput.blobs) {
    const source = model.sources.get(`${blob.sourceType}:${blob.sourceId}`)!;
    const owner = importOwner(model, source);
    const cycle = model.cycles.get(source.key);
    const base = owner?.base.id ?? cycle?.base.id;
    if (!base) {
      fail('blob-owner-missing', source.type, source.id);
      continue;
    }
    const dir = owner ? rowFilesDir(base, owner.id) : `${basePaths(base).dir}/linear-cycle-files`;
    const path = `${dir}/${blob.sha256}${blob.extension ? `.${blob.extension}` : ''}`;
    if (!materialized.has(path)) {
      materialized.add(path);
      materializations.push({
        path,
        sourceBlob: blob.sourceBlob,
        sha256: blob.sha256,
        bytes: blob.bytes,
        beforeSha256: null,
      });
    }
    if (owner) {
      const link = fileLink(path, path.split('/').at(-1)!);
      const files = Array.isArray(owner.fm.Files) ? (owner.fm.Files as string[]) : [];
      owner.fm.Files = [...new Set([...files, link])];
    } else if (cycle) {
      const files = (cycle.metadata.files ??= []) as { url: string; path: string }[];
      if (!files.some((file) => file.url === blob.url && file.path === path))
        files.push({ url: blob.url, path });
    }
    const scope = owner?.id ?? source.targetId;
    const scoped = ownerFiles.get(scope) ?? {};
    const previous = Object.hasOwn(scoped, blob.url) ? scoped[blob.url] : undefined;
    if (previous && previous.path !== path) fail('source-blob-address-conflict', source.type, source.id);
    Object.defineProperty(scoped, blob.url, {
      value: { path },
      enumerable: true,
      writable: true,
      configurable: true,
    });
    ownerFiles.set(scope, scoped);
    if (!Object.hasOwn(links.files, blob.url))
      Object.defineProperty(links.files, blob.url, { value: { path }, enumerable: true });
    const fileMappings = model.mapping.files ?? {};
    const scopedFiles = Object.hasOwn(fileMappings, blob.url) ? fileMappings[blob.url]! : [];
    if (
      !scopedFiles.some(
        (file) =>
          file.sourceType === blob.sourceType && file.sourceId === blob.sourceId && file.path === path,
      )
    )
      scopedFiles.push({
        sourceType: blob.sourceType,
        sourceId: blob.sourceId,
        base,
        ...(owner ? { row: owner.id } : {}),
        path,
        sha256: blob.sha256,
        bytes: blob.bytes,
      });
    Object.defineProperty(fileMappings, blob.url, {
      value: scopedFiles,
      enumerable: true,
      writable: true,
      configurable: true,
    });
    model.mapping.files = fileMappings;
  }
  const link = (address: string, key: string) => {
    const row = model.rows.get(key);
    if (!row) return;
    const before = Object.hasOwn(links.references, address) ? links.references[address] : undefined;
    if (before && before.row !== row.id) {
      fail('source-address-collision', row.source.type, row.source.id);
      return;
    }
    Object.defineProperty(links.references, address, {
      value: { row: row.id, title: word(row.fm.title) },
      enumerable: true,
      writable: true,
      configurable: true,
    });
  };
  for (const row of model.rows.values()) link(row.source.id, row.source.key);
  for (const [address, key] of [
    ...Object.entries(model.mapping.identifiers),
    ...Object.entries(model.mapping.urls),
  ])
    link(address, key);
  const comments = await linearCommentFiles(model, sortedInput, links, ownerFiles);
  for (const row of model.rows.values()) {
    const bodyParts: string[] = [];
    let valid = true;
    for (const sourcePart of row.bodyParts) {
      const notes = convertAgentNotes(sourcePart);
      if (!notes.ok) {
        fail('agent-notes-conversion', row.source.type, row.source.id);
        valid = false;
        continue;
      }
      const rewritten = rewriteLinearMarkdown(notes.text, { ...links, files: ownerFiles.get(row.id) ?? {} });
      if (!rewritten.ok) {
        fail('markdown-conversion', row.source.type, row.source.id);
        valid = false;
        continue;
      }
      for (const warning of rewritten.warnings)
        model.warnings.push({
          code: `markdown-${warning.code}`,
          type: row.source.type,
          id: row.source.id,
          retryable: false,
        });
      bodyParts.push(rewritten.text);
    }
    if (!valid) continue;
    row.body = bodyParts.join('\n\n');
    desired.set(row.path, importedRowText(row.fm, row.body));
  }
  for (const base of model.bases) {
    desired.set(basePaths(base.id).json, baseJson(base.info));
    for (const field of base.fields) desired.set(fieldPath(base.id, field.id), fieldJson(field));
    const file = `${basePaths(base.id).dir}/${base.id}.base`;
    const order = ['title', ...base.fields.map((field) => field.prop.slice('note.'.length))];
    desired.set(
      file,
      `${toYaml({
        filters: { and: [rowsFilter(base.id)] },
        views: [
          {
            type: VIEW_TYPE,
            name: t('all'),
            layout: 'list',
            order,
            filters: { and: ['note.Archived != true'] },
          },
          {
            type: VIEW_TYPE,
            name: t('archived'),
            layout: 'list',
            order,
            filters: { and: ['note.Archived == true'] },
          },
        ],
      })}\n`,
    );
    model.facts.bases.push({
      id: base.id,
      path: basePaths(base.id).json,
      kind: base.kind,
      fields: base.fields.map((field) => field.id),
    });
  }
  for (const person of model.people.values()) desired.set(personPath(person.id), personJson(person));
  for (const [path, text] of histories) desired.set(path, text);
  for (const [path, text] of comments) desired.set(path, text);
  const missing = prepared.objects
    .filter((source) => !model.mapping.ids[source.key]?.path)
    .map((source) => source.key);
  for (const key of missing) {
    const source = model.sources.get(key)!;
    fail('unmapped-source', source.type, source.id);
  }
  const digestByPath = new Map<string, string>();
  for (const [path, text] of desired) digestByPath.set(path, await sha256Hex(text));
  for (const mapping of Object.values(model.mapping.ids))
    if (mapping.path) mapping.targetHash = digestByPath.get(mapping.path);
  const paths = new Set<string>();
  for (const path of [...desired.keys(), ...materializations.map((file) => file.path)]) {
    const key = path.toLowerCase();
    if (
      paths.has(key) ||
      !path.startsWith(`${JOURNAL_DIR}/`) ||
      path
        .split('/')
        .some(
          (part) =>
            !part ||
            part === '..' ||
            part === '.' ||
            /[\\:]/.test(part) ||
            Array.from(part).some((character) => character.charCodeAt(0) < 32),
        )
    )
      fail('unsafe-target-path', undefined, undefined, path);
    paths.add(key);
  }
  for (const [path, before] of Object.entries(input.before))
    if (!desired.has(path) || desired.get(path) !== before)
      fail('target-content-conflict', undefined, undefined, path);
  if (model.errors.length) return { ok: false, errors: model.errors, writes: [], materializations: [] };
  const writes: PureLinearImportPlan['writes'] = [];
  for (const [path, text] of [...desired].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const before = Object.hasOwn(input.before, path) ? input.before[path]! : null;
    writes.push({
      path,
      before,
      beforeSha256: before === null ? null : await sha256Hex(before),
      desired: text,
      sha256: digestByPath.get(path)!,
    });
  }
  const counts: PureLinearImportPlan['counts'] = {};
  for (const source of prepared.objects) {
    const count = counts[source.type] ?? { expected: 0, imported: 0 };
    count.expected++;
    count.imported++;
    counts[source.type] = count;
  }
  const rootKeys = new Set(prepared.objects.map((source) => source.key));
  for (const key of Object.keys(model.mapping.ids))
    if (!rootKeys.has(key)) {
      const type = key.slice(0, key.indexOf(':'));
      const count = counts[type] ?? { expected: 0, imported: 0 };
      count.expected++;
      count.imported++;
      count.exported = count.expected;
      count.mapped = count.imported;
      count.embedded = true;
      counts[type] = count;
    }
  return {
    ok: true,
    plan: {
      v: 1,
      language,
      workspace: input.workspace,
      run: input.run,
      exportDigest: input.exportDigest,
      writes,
      materializations: materializations.sort((a, b) => (a.path < b.path ? -1 : 1)),
      mapping: model.mapping,
      errors: [],
      warnings: model.warnings,
      coverage: {
        expected: Object.keys(model.mapping.ids).length,
        mapped: Object.keys(model.mapping.ids).length,
        missing: [],
      },
      counts,
      facts: model.facts,
    },
  };
}
