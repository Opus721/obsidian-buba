import { basePaths, fieldPath, rowFilesDir } from '../../bases/paths.ts';
import { logDir } from '../../bases/log/parts.ts';
import { JOURNAL_DIR } from '../../storage/types.ts';
import { parseBase } from '../../bases/base.ts';
import { noteKey, parseField, type FieldSchema } from '../../bases/fields.ts';
import { parsePerson } from '../../bases/people.ts';
import { fieldsKey, linksOf, RelationIndex } from '../../bases/relations.ts';
import { RecordIndex } from '../../storage/record-index.ts';
import { parseLog, type LogLine } from '../../bases/log/line.ts';
import { foldLines } from '../../bases/log/fold.ts';
import { acceptance, historyEntries, shapeBroken } from '../../bases/log/history.ts';
import { foldNumbers, nextNumber, parseNumberText, rowOfNumber } from '../../bases/log/numbers.ts';
import { ID_KEY, titleOf } from '../../bases/row.ts';
import { exactCanonicalJson, stableJson } from '../../link/canonical.ts';
import { sha256Hex } from '../../link/sign.ts';
import { convertAgentNotes } from '../agent-notes.ts';
import { rewriteLinearMarkdown, type LinearMarkdownMap } from './rewrite.ts';
import { importPrefixOwners } from './model.ts';
import { importTime } from './prepare.ts';
import { importedFrontmatter } from './row-text.ts';
import { verifyImportedMilestones } from './milestones.ts';
import { encodeMilestoneState, readMilestoneState } from '../../bases/milestone-state.ts';
import type { BaseInfo } from '../../bases/base.ts';
import type { LinearImportDiagnostic, PureLinearImportPlan } from './types.ts';

const referenceId = (value: unknown): string => {
  if (typeof value === 'string') return value;
  const identity = value && typeof value === 'object' ? (value as Record<string, unknown>).id : undefined;
  return typeof identity === 'string' ? identity : '';
};

export interface ActualImportFile {
  sha256: string;
  bytes: number;
}
export interface VerifyLinearImportInput {
  plan: PureLinearImportPlan;
  /** Text files are read as text; binary files are hashed/length-checked by G6's streaming filesystem reader. */
  actualFiles: Readonly<Record<string, string | ActualImportFile>>;
}

/** Independent readback: file digests plus native Bases/schema/people/number/history readers, never plan text reparsing alone. */
export async function verifyLinearImport({ plan, actualFiles }: VerifyLinearImportInput): Promise<{
  ok: boolean;
  errors: LinearImportDiagnostic[];
  checked: {
    files: number;
    bases: number;
    rows: number;
    people: number;
    numbers: number;
    relations: number;
    histories: number;
    comments: number;
  };
}> {
  const errors: LinearImportDiagnostic[] = [];
  const fail = (code: string, path?: string) =>
    errors.push({ code, ...(path ? { path } : {}), retryable: false });
  const actorId = (raw: Record<string, unknown>): string => {
    if (raw.actorId != null && typeof raw.actorId !== 'string') fail('historical-actor-invalid');
    return referenceId(raw.actor) || (typeof raw.actorId === 'string' ? raw.actorId : '');
  };
  const checked = {
    files: 0,
    bases: 0,
    rows: 0,
    people: 0,
    numbers: 0,
    relations: 0,
    histories: 0,
    comments: 0,
  };
  const expected = new Set([
    ...plan.writes.map((file) => file.path),
    ...plan.materializations.map((file) => file.path),
  ]);
  for (const path of Object.keys(actualFiles)) if (!expected.has(path)) fail('unexpected-target-file', path);
  for (const file of plan.writes) {
    const actual = actualFiles[file.path];
    if (typeof actual !== 'string') {
      fail('target-text-missing', file.path);
      continue;
    }
    if ((await sha256Hex(actual)) !== file.sha256) fail('target-digest-difference', file.path);
    else checked.files++;
  }
  for (const file of plan.materializations) {
    const actual = actualFiles[file.path];
    if (!actual || typeof actual === 'string' || actual.sha256 !== file.sha256 || actual.bytes !== file.bytes)
      fail('target-blob-difference', file.path);
    else checked.files++;
  }
  const json = (path: string): unknown => {
    try {
      const text = actualFiles[path];
      return typeof text === 'string' ? JSON.parse(text) : null;
    } catch {
      return null;
    }
  };
  const fields = new Map<string, FieldSchema>();
  const milestoneBases = new Map<string, BaseInfo>();
  const roles = new Map<string, Record<string, string>>();
  const peopleNames = new Map<string, string>();
  const baseFields = new Map<string, FieldSchema[]>();
  const frontmatter = new Map<string, Record<string, unknown>>();
  const rowFacts = new Map(plan.facts.rows.map((row) => [row.row, row]));
  const sourceSeen = new Map<string, Set<string>>();
  const sourceData = new Map<
    string,
    { metadata: Record<string, unknown>; raw: Record<string, unknown>; path: string }
  >();
  const historicalLines: LogLine[] = [];
  const initialMilestoneFacts = new Map<string, number>();
  const sourceMemberships = new Set<string>();
  const numberStates = new Map<string, ReturnType<typeof foldNumbers>>();
  const rowHistory = new Map<string, ReturnType<typeof foldLines>>();
  const events = new Set<string>();
  const metadata = async (value: unknown, path: string): Promise<void> => {
    if (!value || typeof value !== 'object') return;
    const node = value as Record<string, unknown>;
    if (
      node.workspace === plan.workspace &&
      typeof node.type === 'string' &&
      typeof node.id === 'string' &&
      typeof node.sourceHash === 'string' &&
      node.raw
    ) {
      const raw = exactCanonicalJson(node.raw, 32 * 1024 * 1024);
      if (raw === null || (await sha256Hex(`${raw}\n`)) !== node.sourceHash)
        fail('source-provenance-difference', path);
      else {
        const key = `${node.type}:${node.id}`;
        if (plan.mapping.ids[key]?.sourceHash !== node.sourceHash) fail('source-provenance-difference', path);
        const paths = sourceSeen.get(key) ?? new Set<string>();
        paths.add(path);
        sourceSeen.set(key, paths);
        if (node.raw && typeof node.raw === 'object' && !Array.isArray(node.raw) && !sourceData.has(key))
          sourceData.set(key, { metadata: node, raw: node.raw as Record<string, unknown>, path });
        if (Array.isArray(node.memberships))
          for (const membership of node.memberships)
            sourceMemberships.add(`${key}:${stableJson(membership)}`);
      }
    }
    for (const [key, child] of Object.entries(node))
      if (key !== 'raw') {
        if (Array.isArray(child)) {
          for (const item of child) await metadata(item, path);
        } else if (child && typeof child === 'object') await metadata(child, path);
      }
  };
  for (const base of plan.facts.bases) {
    const raw = json(base.path);
    const info = parseBase(raw, base.id);
    if (info) milestoneBases.set(base.id, info);
    if (
      !info ||
      info.id !== base.id ||
      info.agents === true ||
      !info.history ||
      (base.kind === 'documents' ? !!info.role : info.template !== base.kind || !info.role)
    )
      fail('base-contract-difference', base.path);
    else checked.bases++;
    await metadata(raw, base.path);
    const own: FieldSchema[] = [];
    for (const fieldId of base.fields) {
      const path = fieldPath(base.id, fieldId);
      const rawField = json(path);
      const field = parseField(rawField);
      if (!field || field.id !== fieldId) fail('schema-contract-difference', path);
      else {
        fields.set(fieldId, field);
        own.push(field);
      }
      await metadata(rawField, path);
    }
    baseFields.set(base.id, own);
    if (info?.role) {
      roles.set(base.id, info.role.fields);
      const required =
        base.kind === 'tasks'
          ? {
              status: 'status',
              priority: 'priority',
              assignee: 'select',
              due: 'date',
              number: 'uid',
              parent: 'relation',
              blocks: 'relation',
              blockedBy: 'relation',
              project: 'relation',
            }
          : base.kind === 'projects'
            ? {
                status: 'status',
                priority: 'priority',
                lead: 'select',
                due: 'date',
                tasks: 'relation',
                area: 'relation',
              }
            : { projects: 'relation' };
      for (const [part, type] of Object.entries(required)) {
        const field = fields.get(info.role.fields[part] ?? '');
        if (!field || field.type !== type || (['assignee', 'lead'].includes(part) && field.people !== true))
          fail('role-field-contract-difference', base.path);
      }
    }
    const ownLogs: LogLine[] = [];
    for (const [path, text] of Object.entries(actualFiles))
      if (path.startsWith(`${logDir(base.id)}/`) && typeof text === 'string') {
        const parsed = parseLog(text);
        if (parsed.broken || parsed.unknown) fail('unreadable-import-history', path);
        for (const line of parsed.lines) {
          if ('via' in line && line.via === 'ui') fail('synthetic-owner-acceptance', path);
          if (line.op === 'row.set' && line.via === 'linear' && line.source) historicalLines.push(line);
          ownLogs.push(line);
        }
      }
    const folded = foldLines([ownLogs]);
    numberStates.set(base.id, foldNumbers(folded));
    for (const line of folded) {
      if ('row' in line.line) {
        const list = rowHistory.get(line.line.row) ?? [];
        list.push(line);
        rowHistory.set(line.line.row, list);
      }
      if (line.line.op === 'row.set' && line.line.via === 'linear' && line.line.source) {
        events.add(`${line.line.source.id}:${line.line.row}:${line.line.f}:${line.line.source.originalAt}`);
      }
    }
  }
  for (const person of plan.facts.people) {
    const raw = json(person.path);
    const read = parsePerson(raw, person.person);
    if (!read || read.me || read.kind !== 'person' || read.extra?.keys)
      fail('imported-person-authority', person.path);
    else checked.people++;
    if (read) peopleNames.set(person.person, read.name);
    await metadata(raw, person.path);
  }
  for (const row of plan.facts.rows) {
    const text = actualFiles[row.path];
    const fm = typeof text === 'string' ? importedFrontmatter(text) : null;
    if (!fm || fm[ID_KEY] !== row.row || !titleOf(fm) || !!fm.Archived !== row.archived) {
      fail('row-contract-difference', row.path);
      continue;
    }
    frontmatter.set(row.row, fm);
    checked.rows++;
    await metadata(fm, row.path);
    const origin = fm.linearSource as Record<string, unknown> | undefined;
    const raw = origin?.raw as Record<string, unknown> | undefined;
    if (raw) {
      const sourceType = typeof origin?.type === 'string' ? origin.type : '';
      const parts = roles.get(row.base) ?? {};
      if (sourceType === 'Issue' || sourceType === 'Project') {
        const reference = sourceType === 'Issue' ? raw.state : raw.status;
        const state = referenceId(reference);
        if (reference != null && !state) fail('current-source-status-difference', row.path);
        const statusField = fields.get(parts.status ?? '');
        const choice = statusField?.options?.find(
          (choice) => (choice.extra?.linearSource as Record<string, unknown> | undefined)?.id === state,
        );
        if (
          state &&
          (!choice ||
            fm[noteKey(statusField!.prop)!] !== choice.name ||
            fm.SourceStatusType !== (choice.extra?.linearSource as { raw?: { type?: unknown } })?.raw?.type ||
            fm.SourceStatusGroup !== choice.group)
        )
          fail('current-source-status-difference', row.path);
        const assignee = sourceType === 'Issue' ? raw.assignee : raw.lead;
        const sourcePerson = referenceId(assignee);
        if (assignee != null && !sourcePerson) fail('current-source-person-difference', row.path);
        if (sourcePerson) {
          const target = plan.mapping.ids[`User:${sourcePerson}`]?.person;
          const field = fields.get(parts[sourceType === 'Issue' ? 'assignee' : 'lead'] ?? '');
          if (!target || !field || fm[noteKey(field.prop)!] !== peopleNames.get(target))
            fail('current-source-person-difference', row.path);
        }
      }
      if (sourceType === 'Issue') {
        if (fm['buba-number'] !== raw.number) fail('current-source-number-difference', row.path);
        const previousIdentifiers: unknown[] = Array.isArray(raw.previousIdentifiers)
          ? raw.previousIdentifiers
          : [];
        for (const alias of [raw.identifier, ...previousIdentifiers])
          if (typeof alias === 'string' && (!Array.isArray(fm.aliases) || !fm.aliases.includes(alias)))
            fail('current-source-alias-difference', row.path);
      }
    }
    for (const field of baseFields.get(row.base) ?? []) {
      const key = noteKey(field.prop);
      if (key && shapeBroken(field, fm[key])) fail('row-field-type-difference', row.path);
    }
    const status = (baseFields.get(row.base) ?? []).find((field) => field.type === 'status');
    if (status) {
      const accepted = acceptance(
        historyEntries(rowHistory.get(row.row) ?? []),
        status,
        'Me',
        fm[noteKey(status.prop) ?? ''],
      );
      if (accepted) fail('synthetic-owner-acceptance', row.path);
    }
    if (row.number !== undefined) {
      const numbers = numberStates.get(row.base)!;
      if (
        numbers.numbers.get(row.row) !== row.number ||
        fm['buba-number'] !== row.number ||
        numbers.holder !== 'linear00' ||
        nextNumber(numbers, 'linear00') !== numbers.max + 1
      )
        fail('number-readback-difference', row.path);
      else checked.numbers++;
    }
  }
  const references: LinearMarkdownMap['references'] = {};
  const putReference = (address: string, key: string) => {
    const entry = plan.mapping.ids[key];
    const fm = entry?.row ? frontmatter.get(entry.row) : undefined;
    if (entry?.row && fm)
      Object.defineProperty(references, address, {
        value: { row: entry.row, title: titleOf(fm) },
        enumerable: true,
        configurable: true,
        writable: true,
      });
  };
  for (const row of plan.facts.rows) putReference(row.key.slice(row.key.indexOf(':') + 1), row.key);
  for (const [address, key] of [
    ...Object.entries(plan.mapping.identifiers),
    ...Object.entries(plan.mapping.urls),
  ])
    putReference(address, key);
  const scopedFiles = new Map<string, LinearMarkdownMap['files']>();
  const materialized = new Map(plan.materializations.map((file) => [file.path, file]));
  for (const [url, entries] of Object.entries(plan.mapping.files ?? {}))
    for (const entry of entries) {
      const file = materialized.get(entry.path);
      const cycle =
        entry.sourceType === 'Cycle' && plan.mapping.ids[`Cycle:${entry.sourceId}`]?.base === entry.base;
      const dir = entry.row
        ? rowFilesDir(entry.base, entry.row)
        : cycle
          ? `${basePaths(entry.base).dir}/linear-cycle-files`
          : null;
      if (
        !file ||
        file.sha256 !== entry.sha256 ||
        file.bytes !== entry.bytes ||
        !dir ||
        !entry.path.startsWith(`${dir}/`)
      )
        fail('file-mapping-difference', entry.path);
      if (!entry.row) continue;
      const map = scopedFiles.get(entry.row) ?? {};
      Object.defineProperty(map, url, { value: { path: entry.path }, enumerable: true, configurable: true });
      scopedFiles.set(entry.row, map);
    }
  // Read both independent source columns; a body hash alone cannot prove that a planner kept content.
  for (const row of plan.facts.rows) {
    const source = sourceData.get(row.key);
    const text = actualFiles[row.path];
    if (!source || typeof text !== 'string') continue;
    const raw = source.raw;
    const dc =
      raw.documentContent && typeof raw.documentContent === 'object'
        ? (raw.documentContent as Record<string, unknown>)
        : undefined;
    const independent = source.metadata.type === 'Project' || source.metadata.type === 'Initiative';
    const sourcePieces = independent
      ? [
          ...new Set(
            [raw.description, raw.content ?? dc?.content].filter(
              (piece): piece is string => typeof piece === 'string' && piece.length > 0,
            ),
          ),
        ]
      : [raw.description ?? raw.content ?? raw.body ?? dc?.content ?? ''];
    const end = text.indexOf('\n---\n', 4);
    const body = end >= 0 ? text.slice(end + 5) : '';
    const projected: string[] = [];
    for (const piece of sourcePieces) {
      if (typeof piece !== 'string') continue;
      const notes = convertAgentNotes(piece);
      const rewritten = notes.ok
        ? rewriteLinearMarkdown(notes.text, { references, files: scopedFiles.get(row.row) ?? {} })
        : null;
      if (!notes.ok || !rewritten?.ok) fail('current-source-body-difference', row.path);
      else projected.push(rewritten.text);
    }
    const expectedBody = projected.join('\n\n');
    if (body !== `${expectedBody}${expectedBody && !expectedBody.endsWith('\n') ? '\n' : ''}`)
      fail('current-source-body-difference', row.path);
    if (source.metadata.type === 'Issue' && Array.isArray(raw.labelIds))
      for (const value of raw.labelIds) {
        const entry = typeof value === 'string' ? plan.mapping.ids[`IssueLabel:${value}`] : undefined;
        const label = entry ? sourceData.get(`IssueLabel:${value}`) : undefined;
        const field = (baseFields.get(row.base) ?? []).find((field) =>
          field.options?.some(
            (option) =>
              (option.extra?.linearSource as Record<string, unknown> | undefined)?.type === 'IssueLabel' &&
              (option.extra?.linearSource as Record<string, unknown>).id === value,
          ),
        );
        const option = field?.options?.find(
          (option) => (option.extra?.linearSource as Record<string, unknown> | undefined)?.id === value,
        );
        const fm = frontmatter.get(row.row);
        const key = field ? noteKey(field.prop) : null;
        const values = key ? fm?.[key] : undefined;
        if (!label || !option || !(Array.isArray(values) ? values : [values]).includes(option.name))
          fail('current-source-label-difference', row.path);
      }
  }
  const correlated = new Map<string, { count: number; actor: string; history: string }>();
  for (const [key, source] of sourceData)
    if (source.metadata.type === 'IssueHistory') {
      const issue = referenceId(source.raw.issue);
      const state = referenceId(source.raw.toState ?? source.raw.toStateId);
      const at = importTime(source.raw.createdAt);
      if (!issue || !state || !at) continue;
      const matchKey = `${issue}:${at}:${state}`;
      const old = correlated.get(matchKey);
      correlated.set(matchKey, {
        count: (old?.count ?? 0) + 1,
        actor: actorId(source.raw),
        history: key.slice(key.indexOf(':') + 1),
      });
    }
  for (const line of historicalLines) {
    if (line.op !== 'row.set' || line.via !== 'linear' || !line.source) continue;
    if (typeof line.source.type !== 'string') {
      fail('historical-source-difference');
      continue;
    }
    const key = `${line.source.type}:${line.source.id}`;
    const source = sourceData.get(key);
    if (!source) {
      fail('historical-source-difference');
      continue;
    }
    const raw = source.raw;
    if (line.source.type === 'ProjectMilestone' && line.f === '@milestone') {
      const revision = plan.facts.milestones?.initialRevisions?.[line.row],
        state = readMilestoneState(line.now),
        metadata = source.metadata;
      if (
        !revision ||
        plan.mapping.ids[key]?.row !== line.row ||
        line.source.workspace !== plan.workspace ||
        line.source.workspace !== metadata.workspace ||
        line.source.sourceHash !== metadata.sourceHash ||
        !state ||
        state.revision !== revision ||
        state.parents.length !== 0 ||
        state.archived !== (!!raw.archivedAt || raw.trashed === true) ||
        stableJson(line.was) !== stableJson(encodeMilestoneState(state)) ||
        line.at !== metadata.createdAt ||
        line.source.originalAt !== metadata.createdAt ||
        line.by !== undefined ||
        line.source.actorId !== undefined
      )
        fail('milestone-initial-history-difference');
      else initialMilestoneFacts.set(line.row, (initialMilestoneFacts.get(line.row) ?? 0) + 1);
    }
    let actor = actorId(raw);
    if (source.metadata.type === 'IssueStateSpan') {
      const members = Array.isArray(source.metadata.memberships)
        ? (source.metadata.memberships as { parent?: { type: string; id: string } }[])
        : [];
      const issue =
        referenceId(raw.issue) || members.find((member) => member.parent?.type === 'Issue')?.parent?.id;
      const match = issue
        ? correlated.get(`${issue}:${importTime(raw.startedAt)}:${referenceId(raw.state ?? raw.stateId)}`)
        : undefined;
      actor = match?.count === 1 ? match.actor : '';
      if (
        line.source.actorId !== (actor || undefined) ||
        line.by !== (actor ? plan.mapping.ids[`User:${actor}`]?.person : undefined) ||
        line.source.historyId !== (match?.count === 1 ? match.history : undefined)
      )
        fail('historical-span-actor-difference');
    } else if (source.metadata.type === 'IssueHistory') {
      if (
        line.source.actorId !== (actor || undefined) ||
        line.by !== (actor ? plan.mapping.ids[`User:${actor}`]?.person : undefined)
      )
        fail('historical-actor-difference');
      const base = rowFacts.get(line.row)?.base;
      const parts = base ? roles.get(base) : undefined;
      const pairs =
        line.f === '@title'
          ? [raw.fromTitle, raw.toTitle]
          : line.f === parts?.status
            ? [raw.fromState, raw.fromStateId, raw.toState, raw.toStateId]
            : line.f === parts?.due
              ? [raw.fromDueDate, raw.toDueDate]
              : line.f === parts?.priority
                ? [raw.fromPriority, raw.toPriority]
                : line.f === parts?.assignee
                  ? [raw.fromAssignee, raw.fromAssigneeId, raw.toAssignee, raw.toAssigneeId]
                  : null;
      if (pairs && !pairs.some((value) => value != null)) fail('historical-empty-change');
    }
  }
  if (plan.facts.milestones?.v === 2)
    for (const row of plan.facts.rows.filter((row) => row.key.startsWith('ProjectMilestone:')))
      if (initialMilestoneFacts.get(row.row) !== 1) fail('milestone-initial-history-missing', row.path);
  const relationFields = plan.facts.bases.flatMap((base) =>
    (baseFields.get(base.id) ?? [])
      .filter((field) => field.type === 'relation' && field.target && !field.reverseOf)
      .map((field) => ({ baseId: base.id, prop: field.prop, target: field.target! })),
  );
  const relationIndex = new RelationIndex();
  relationIndex.reset(fieldsKey(relationFields));
  for (const row of plan.facts.rows)
    relationIndex.setRow(
      row.path,
      row.base,
      linksOf(
        frontmatter.get(row.row),
        relationFields.filter((field) => field.baseId === row.base),
        () => null,
      ),
    );
  for (const edge of plan.facts.relations) {
    if (edge.archived) {
      const record = sourceData.get(edge.source);
      const presentations = plan.mapping.relations?.[edge.source];
      if (
        (!record?.raw.archivedAt && !record?.raw.trashed) ||
        !presentations?.some(
          (entry) => entry.archived && entry.from.row === edge.from && entry.to.row === edge.to,
        )
      )
        fail('archived-relation-difference');
      else checked.relations++;
      continue;
    }
    const from = rowFacts.get(edge.from);
    const to = rowFacts.get(edge.to);
    const field = edge.field ? fields.get(edge.field) : undefined;
    const reverse = field?.reverseOf ? fields.get(field.reverseOf) : undefined;
    const targets =
      from && field
        ? reverse
          ? relationIndex.reverse(from.path, field.target!, reverse.prop)
          : relationIndex.forward(from.path, field.prop)
        : [];
    if (!from || !to || !targets.includes(to.path)) fail('relation-readback-difference');
    else checked.relations++;
  }
  errors.push(
    ...(await verifyImportedMilestones({
      plan,
      bases: milestoneBases,
      fields,
      rows: frontmatter,
      sources: sourceData,
      actualFiles,
      forward: (path, prop) => relationIndex.forward(path, prop),
    })),
  );
  const journalFiles = Object.entries(actualFiles)
    .filter(
      ([path, text]) =>
        path.startsWith(`${JOURNAL_DIR}/`) &&
        /^[a-z0-9]{8}-\d{4}-\d{2}\.jsonl$/.test(path.slice(JOURNAL_DIR.length + 1)) &&
        typeof text === 'string',
    )
    .map(([file, text]) => ({ file, text: text as string }));
  const comments = new RecordIndex(journalFiles);
  if (comments.stats().broken || comments.stats().unknown) fail('unreadable-import-comments');
  for (const fact of plan.facts.comments) {
    const comment = comments.get(fact.path).comments.find((comment) => comment.id === fact.comment);
    const mapping = plan.mapping.ids[fact.key];
    if (
      !comment ||
      comment.role ||
      comment.by === 'agent' ||
      comment.person !== fact.person ||
      comment.thread !== fact.thread ||
      comment.quote !== fact.quote ||
      JSON.stringify(comment.files ?? []) !== JSON.stringify(fact.files) ||
      comment.source?.sourceHash !== mapping?.sourceHash ||
      comment.source?.id !== fact.key.slice(fact.key.indexOf(':') + 1) ||
      comment.source?.kind !== 'linear' ||
      (comment.source.resolvedAt && !comment.done)
    )
      fail('comment-readback-difference', fact.path);
    else checked.comments++;
  }
  const teamKeys = new Map<string, string>();
  const issues: Record<string, unknown>[] = [];
  for (const { raw, metadata } of sourceData.values()) {
    if (metadata.type === 'Team' && typeof raw.key === 'string' && typeof raw.id === 'string')
      teamKeys.set(raw.key, raw.id);
    if (metadata.type === 'Issue') issues.push(raw);
  }
  const numberOwners = importPrefixOwners(teamKeys, issues);
  for (const [identifier, key] of Object.entries(plan.mapping.identifiers)) {
    const parsed = parseNumberText(identifier);
    const target = plan.mapping.ids[key];
    if (!parsed || !target?.row || !target.base) {
      fail('identifier-readback-difference');
      continue;
    }
    const field = (baseFields.get(target.base) ?? []).find((field) => field.type === 'uid');
    const raw = sourceData.get(key)?.raw;
    const aliases = frontmatter.get(target.row)?.aliases;
    const originTeam = numberOwners.get(parsed.prefix);
    const originBase = originTeam && plan.mapping.ids[`Team:${originTeam}`]?.base;
    const originNumbers = originBase ? numberStates.get(originBase) : undefined;
    const local = originTeam === referenceId(raw?.team);
    const acceptedPrefix = [field?.prefix, ...(field?.prefixPast ?? [])].includes(parsed.prefix);
    if (
      !Array.isArray(aliases) ||
      !aliases.includes(identifier) ||
      acceptedPrefix !== local ||
      (originTeam !== undefined && (!originNumbers || rowOfNumber(originNumbers, parsed.n) !== target.row)) ||
      (local
        ? originBase !== target.base
        : !Array.isArray(raw?.previousIdentifiers) || !raw.previousIdentifiers.includes(identifier))
    )
      fail('identifier-readback-difference', target.path);
  }
  for (const history of plan.facts.histories) {
    const sourceId = history.key.slice(history.key.indexOf(':') + 1);
    if (!events.has(`${sourceId}:${history.row}:${history.field}:${history.originalAt}`))
      fail('historical-source-difference', history.path);
    else checked.histories++;
  }
  for (const [key, entry] of Object.entries(plan.mapping.ids))
    if (!entry.path || !sourceSeen.get(key)?.has(entry.path)) fail('source-coverage-difference', entry.path);
  for (const { key, ...membership } of plan.facts.memberships ?? [])
    if (!sourceMemberships.has(`${key}:${stableJson(membership)}`))
      fail('source-membership-difference', plan.mapping.ids[key]?.path);
  return { ok: errors.length === 0, errors, checked };
}
