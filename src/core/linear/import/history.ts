import {
  logLineText,
  logValue,
  TITLE_FIELD,
  type LogLine,
  type LinearHistorySource,
} from '../../bases/log/line.ts';
import { logDir, PART_MAX, PART_LAST, partName, splitForParts } from '../../bases/log/parts.ts';
import { NUMBER_KEY, parseNumberText } from '../../bases/log/numbers.ts';
import { importTime } from './prepare.ts';
import { attachImportRecord, IMPORT_DEVICE, word, ref, type ImportModel, type ImportRow } from './model.ts';
import type { LinearImportInput, PreparedLinearObject } from './types.ts';
import { MILESTONE_KEY, readMilestoneMarker } from '../../bases/milestone.ts';
import { encodeMilestoneState } from '../../bases/milestone-state.ts';

/** Imported history is historical data, never replayed over the source's current row value. */
export function linearHistoryFiles(model: ImportModel, input: LinearImportInput): Map<string, string> {
  const byBase = new Map<string, LogLine[]>();
  const add = (base: string, line: LogLine) => {
    const lines = byBase.get(base) ?? [];
    lines.push(line);
    byBase.set(base, lines);
  };
  const fail = (code: string, source: PreparedLinearObject) =>
    model.errors.push({ code, type: source.type, id: source.id, retryable: false });
  for (const row of model.rows.values())
    add(row.base.id, {
      v: 1,
      at: row.source.createdAt,
      dev: IMPORT_DEVICE,
      op: 'row.new',
      row: row.id,
      via: 'auto',
    });
  for (const row of model.rows.values()) {
    if (row.source.type !== 'ProjectMilestone') continue;
    const marker = readMilestoneMarker(row.fm[MILESTONE_KEY]),
      revision = model.facts.milestones?.initialRevisions?.[row.id];
    if (!marker?.revision || marker.revision !== revision) continue;
    const at = row.source.createdAt,
      value = encodeMilestoneState({ archived: marker.archived === true, revision, parents: [] });
    add(row.base.id, {
      v: 1,
      at,
      dev: IMPORT_DEVICE,
      op: 'row.set',
      row: row.id,
      f: '@milestone',
      was: value,
      now: value,
      via: 'linear',
      source: {
        kind: 'linear',
        id: row.source.id,
        type: row.source.type,
        workspace: input.workspace,
        originalAt: at,
        sourceHash: row.source.sourceHash,
      },
    });
    model.facts.histories.push({
      key: row.source.key,
      path: '',
      row: row.id,
      field: '@milestone',
      originalAt: at,
    });
  }
  for (const base of model.bases.filter((base) => base.kind === 'tasks')) {
    const prefixes = new Set([base.prefix!, ...(base.slots[NUMBER_KEY]?.prefixPast ?? [])]);
    const claimed = new Map<number, string>();
    const assignments: { row: string; n: number }[] = [];
    for (const row of model.rows.values()) {
      if (row.source.type !== 'Issue') continue;
      const currentBase = row.base.id === base.id;
      const now = Number(row.fm['buba-number']);
      const past = Array.isArray(row.source.node.previousIdentifiers)
        ? row.source.node.previousIdentifiers
        : [];
      const previous = [
        ...new Set(
          past.flatMap((value) => {
            const parsed = parseNumberText(word(value));
            return parsed && prefixes.has(parsed.prefix) ? [parsed.n] : [];
          }),
        ),
      ]
        .filter((n) => !currentBase || n !== now)
        .sort((a, b) => a - b);
      // The existing lookup follows a moved row's ID from its original team's log.
      for (const n of currentBase ? [...previous, now] : previous) {
        if (!Number.isSafeInteger(n) || n <= 0) {
          fail('invalid-number-log', row.source);
          continue;
        }
        if (claimed.has(n) && claimed.get(n) !== row.id) fail('historical-number-conflict', row.source);
        claimed.set(n, row.id);
        assignments.push({ row: row.id, n });
      }
    }
    // Deterministic technical clocks make each row's old assignments precede its current assignment.
    let clock = 0;
    for (const assignment of assignments)
      add(base.id, {
        v: 1,
        at: new Date(clock++).toISOString(),
        dev: IMPORT_DEVICE,
        op: 'num.assign',
        ...assignment,
      });
    let max = 0;
    for (const n of claimed.keys()) max = Math.max(max, n);
    add(base.id, {
      v: 1,
      at: new Date(clock).toISOString(),
      dev: IMPORT_DEVICE,
      op: 'num.hold',
      from: max + 1,
    });
  }
  const option = (row: ImportRow, type: string, value: unknown): string | null => {
    const id = ref(value);
    if (!id) return null;
    for (const field of row.base.fields)
      for (const choice of field.options ?? []) {
        const source = choice.extra?.linearSource as Record<string, unknown> | undefined;
        if (source?.type === type && source.id === id) return choice.name;
      }
    return null;
  };
  const historyMatches = new Map<string, { count: number; history: PreparedLinearObject }>();
  for (const source of model.sources.values())
    if (source.type === 'IssueHistory') {
      const issue = ref(source.node.issue) || source.parents.find((parent) => parent.type === 'Issue')?.id;
      const state = ref(source.node.toState ?? source.node.toStateId);
      if (!issue || !state) continue;
      const key = `${issue}:${source.createdAt}:${state}`;
      const had = historyMatches.get(key);
      historyMatches.set(key, { count: (had?.count ?? 0) + 1, history: source });
    }
  for (const source of model.sources.values()) {
    if (source.type !== 'IssueHistory' && source.type !== 'IssueStateSpan') continue;
    const row = attachImportRecord(model, source, input.workspace);
    if (!row) continue;
    const at = importTime(source.node.createdAt ?? source.node.startedAt);
    if (!at) {
      fail('historical-event-time-invalid', source);
      continue;
    }
    const matched =
      source.type === 'IssueStateSpan'
        ? historyMatches.get(`${row.source.id}:${at}:${ref(source.node.state ?? source.node.stateId)}`)
        : undefined;
    const correlation = matched?.count === 1 ? matched.history : undefined;
    const actorNode = source.type === 'IssueStateSpan' ? correlation?.node : source.node;
    if (actorNode?.actorId != null && typeof actorNode.actorId !== 'string') {
      fail('historical-actor-invalid', source);
      continue;
    }
    const actor = actorNode ? ref(actorNode.actor) || word(actorNode.actorId) : '';
    const person = actor ? model.people.get(`User:${actor}`) : undefined;
    if (actor && !person) {
      fail('historical-actor-missing', source);
      continue;
    }
    const origin: LinearHistorySource = {
      kind: 'linear',
      id: source.id,
      workspace: input.workspace,
      originalAt: at,
      ...(actor ? { actorId: actor } : {}),
      sourceHash: source.sourceHash,
      type: source.type,
      ...(correlation ? { historyId: correlation.id } : {}),
    };
    const changes: { field: string; before: unknown; after: unknown }[] = [];
    if (source.type === 'IssueStateSpan') {
      const status = option(row, 'WorkflowState', source.node.state ?? source.node.stateId);
      if (status === null) {
        fail('historical-status-missing', source);
        continue;
      }
      changes.push({
        field: row.base.slots.Status!.id,
        before: correlation
          ? option(row, 'WorkflowState', correlation.node.fromState ?? correlation.node.fromStateId)
          : null,
        after: status,
      });
    } else {
      const node = source.node;
      if (
        node.fromState != null ||
        node.toState != null ||
        node.fromStateId != null ||
        node.toStateId != null
      ) {
        const before = option(row, 'WorkflowState', node.fromState ?? node.fromStateId);
        const after = option(row, 'WorkflowState', node.toState ?? node.toStateId);
        if (
          (ref(node.fromState ?? node.fromStateId) && before === null) ||
          (ref(node.toState ?? node.toStateId) && after === null)
        ) {
          fail('historical-status-missing', source);
          continue;
        }
        changes.push({ field: row.base.slots.Status!.id, before, after });
      }
      if (node.fromTitle != null || node.toTitle != null)
        changes.push({ field: TITLE_FIELD, before: node.fromTitle ?? null, after: node.toTitle ?? null });
      if (node.fromDueDate != null || node.toDueDate != null)
        changes.push({
          field: row.base.slots.Due!.id,
          before: node.fromDueDate ?? null,
          after: node.toDueDate ?? null,
        });
      if (node.fromPriority != null || node.toPriority != null) {
        const priority = (value: unknown) =>
          typeof value === 'number' && value >= 1 && value <= 4
            ? ['urgent', 'high', 'medium', 'low'][value - 1]
            : null;
        changes.push({
          field: row.base.slots.Priority!.id,
          before: priority(node.fromPriority),
          after: priority(node.toPriority),
        });
      }
      if (
        node.fromAssignee != null ||
        node.toAssignee != null ||
        node.fromAssigneeId != null ||
        node.toAssigneeId != null
      ) {
        const name = (value: unknown) => {
          const id = ref(value);
          if (id && !model.people.has(`User:${id}`)) fail('historical-assignee-missing', source);
          return id ? (model.people.get(`User:${id}`)?.name ?? null) : null;
        };
        changes.push({
          field: row.base.slots.Assignee!.id,
          before: name(node.fromAssignee ?? node.fromAssigneeId),
          after: name(node.toAssignee ?? node.toAssigneeId),
        });
      }
    }
    for (const change of changes) {
      add(row.base.id, {
        v: 1,
        at,
        dev: IMPORT_DEVICE,
        op: 'row.set',
        row: row.id,
        f: change.field,
        was: logValue(change.before),
        now: logValue(change.after),
        ...(person ? { by: person.id } : {}),
        via: 'linear',
        source: origin,
      });
      model.facts.histories.push({
        key: source.key,
        path: '',
        row: row.id,
        field: change.field,
        originalAt: at,
      });
    }
  }
  const files = new Map<string, string>();
  const facts = new Map(
    model.facts.histories.map((fact) => [`${fact.key}:${fact.row}:${fact.field}:${fact.originalAt}`, fact]),
  );
  for (const [base, lines] of byBase) {
    const months = new Map<string, LogLine[]>();
    for (const line of lines) {
      const month = line.at.slice(0, 7);
      const group = months.get(month) ?? [];
      group.push(line);
      months.set(month, group);
    }
    for (const [month, group] of [...months].sort(([a], [b]) => (a < b ? -1 : 1))) {
      const sorted = group
        .map((line) => ({ line, text: `${logLineText(line)}\n` }))
        .sort((a, b) =>
          a.line.at < b.line.at
            ? -1
            : a.line.at > b.line.at
              ? 1
              : a.text < b.text
                ? -1
                : a.text > b.text
                  ? 1
                  : 0,
        )
        .map((entry) => entry.text);
      const parts = splitForParts(sorted, PART_MAX);
      if (parts.length > PART_LAST)
        parts.splice(PART_LAST - 1, parts.length - PART_LAST + 1, parts.slice(PART_LAST - 1).flat());
      for (let index = 0; index < parts.length; index++) {
        const path = `${logDir(base)}/${partName({ device: IMPORT_DEVICE, month, n: index + 1 })}`;
        files.set(path, parts[index]!.join(''));
        for (const text of parts[index]!) {
          const line = JSON.parse(text) as {
            source?: { id: string; type: string; originalAt: string };
            row?: string;
            f?: string;
          };
          if (!line.source) continue;
          const fact = facts.get(
            `${line.source.type}:${line.source.id}:${line.row}:${line.f}:${line.source.originalAt}`,
          );
          if (fact) fact.path = path;
        }
      }
    }
  }
  return files;
}
