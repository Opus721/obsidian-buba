import { redactSourceCredentials } from './credentials.ts';
import { CredentialSourceError } from './credential-ranges.ts';
import {
  CONNECTIONS,
  SCHEMA_ORIGIN,
  REQUIRED_SCHEMA,
  catalogDigest,
  checkSchema,
  digest,
  object,
  prepare,
} from './catalog.ts';
import type { ConnectionSpec, PreparedQuery, SourceNode } from './catalog.ts';
import type { Census, ExportError, ExportOptions, ExportPorts, ExportResult, SourcePage } from './types.ts';

class Failure extends Error {
  readonly code: string;
  readonly retryable: boolean;
  constructor(code: string, retryable = false) {
    super(code);
    this.code = code;
    this.retryable = retryable;
  }
}
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  const obj = object(value);
  return obj
    ? Object.fromEntries(
        Object.keys(obj)
          .sort()
          .map((key) => [key, canonical(obj[key])]),
      )
    : value;
}
export function retryDelay(value: string | null | undefined, now: number, attempt: number): number {
  if (value != null) {
    if (/^\d+(?:\.\d+)?$/.test(value.trim())) return Number(value) * 1000;
    const date = Date.parse(value);
    if (Number.isFinite(date)) return Math.max(0, date - now);
  }
  return Math.min(30_000, 1000 * 2 ** attempt);
}
async function request(
  ports: ExportPorts,
  query: PreparedQuery,
  retries: number,
): Promise<Record<string, unknown>> {
  for (let attempt = 0; ; attempt++) {
    let response;
    try {
      response = await ports.request(query);
    } catch {
      throw new Failure('network', true);
    }
    const body = object(response.body);
    const errors = body?.errors;
    const hasErrors = errors != null && (!Array.isArray(errors) || errors.length > 0);
    const rateLimited =
      Array.isArray(errors) &&
      errors.some((raw) => {
        const ext = object(object(raw)?.extensions);
        return ext?.code === 'RATELIMITED' || ext?.type === 'RATELIMITED';
      });
    if (response.status === 429 || rateLimited || response.status >= 500) {
      if (attempt >= retries)
        throw new Failure(rateLimited || response.status === 429 ? 'rate-limited' : 'http-server', true);
      const delay = retryDelay(response.retryAfter, ports.now(), attempt);
      // Never ignore a server's Retry-After by retrying earlier; leave a retryable checkpoint instead.
      if (!Number.isFinite(delay) || delay > 3_600_000) throw new Failure('retry-after-too-long', true);
      await ports.sleep(delay);
      continue;
    }
    if (response.status === 401 || response.status === 403) throw new Failure('access-denied');
    if (response.status !== 200) throw new Failure('http-status');
    if (hasErrors) throw new Failure('graphql-errors');
    const data = object(body?.data);
    if (!data) throw new Failure('malformed-data');
    return data;
  }
}
// Validate the exact selected shape, including nullable fields. Missing fields are never replaced by {} or [].
function shape(selection: string): Record<string, unknown> {
  const tokens = selection.match(/[A-Za-z_][A-Za-z_0-9]*|[{}]/g) ?? [];
  let at = 0;
  function read(): Record<string, unknown> {
    const result: Record<string, unknown> = {};
    while (at < tokens.length && tokens[at] !== '}') {
      const key = tokens[at++]!;
      if (tokens[at] === '{') {
        at++;
        result[key] = read();
        at++;
      } else result[key] = null;
    }
    return result;
  }
  return read();
}
const fieldSchema: Readonly<Record<string, Readonly<Record<string, { readonly type: string }>>>> =
  REQUIRED_SCHEMA;
function validate(raw: unknown, selected: Record<string, unknown>, type: string): void {
  const row = object(raw);
  if (!row) throw new Failure('malformed-node');
  for (const [key, nested] of Object.entries(selected)) {
    if (!Object.hasOwn(row, key) || row[key] === undefined) throw new Failure('missing-field');
    const fieldType = fieldSchema[type]?.[key]?.type;
    if (!fieldType) throw new Failure('schema-mismatch');
    const value = row[key];
    if (value === null) {
      if (fieldType.endsWith('!')) throw new Failure('null-required-field');
      continue;
    }
    const childType = fieldType.replace(/[[\]!]/g, '');
    const many = fieldType.startsWith('[');
    if (many && !Array.isArray(value)) throw new Failure('malformed-field');
    const values = many ? (value as unknown[]) : [value];
    for (const item of values) {
      if (nested) validate(item, nested as Record<string, unknown>, childType);
      else if (['String', 'ID', 'DateTime', 'TimelessDate'].includes(childType) && typeof item !== 'string')
        throw new Failure('malformed-field');
      else if (['Int', 'Float'].includes(childType) && (typeof item !== 'number' || !Number.isFinite(item)))
        throw new Failure('malformed-field');
      else if (childType === 'Boolean' && typeof item !== 'boolean') throw new Failure('malformed-field');
    }
  }
  if (
    Object.hasOwn(selected, 'id') &&
    (row.id !== null || fieldSchema[type]?.id?.type.endsWith('!')) &&
    (typeof row.id !== 'string' || !row.id)
  )
    throw new Failure('missing-id');
}
function scalarReferences(type: string): Record<string, string> {
  const fields: Record<string, string> = {};
  if (type === 'IssueStateSpan') fields.stateId = 'WorkflowState';
  if (type === 'Comment')
    Object.assign(fields, {
      parentId: 'Comment',
      issueId: 'Issue',
      projectId: 'Project',
      initiativeId: 'Initiative',
      projectUpdateId: 'ProjectUpdate',
      initiativeUpdateId: 'InitiativeUpdate',
      resolvingCommentId: 'Comment',
    });
  if (['Issue', 'Project', 'Initiative'].includes(type)) fields.labelIds = `${type}Label`;
  if (type === 'IssueHistory') {
    Object.assign(fields, {
      actorId: 'User',
      attachmentId: 'Attachment',
      addedLabelIds: 'IssueLabel',
      removedLabelIds: 'IssueLabel',
    });
    for (const side of ['from', 'to'])
      for (const [field, target] of Object.entries({
        Assignee: 'User',
        Cycle: 'Cycle',
        Parent: 'Issue',
        Project: 'Project',
        State: 'WorkflowState',
        Team: 'Team',
      }))
        fields[`${side}${field}Id`] = target;
    fields.toConvertedProjectId = 'Project';
  }
  return fields;
}
export async function exportLinear(ports: ExportPorts, options: ExportOptions): Promise<ExportResult> {
  const result: ExportResult = {
    status: 'partial',
    complete: false,
    census: {},
    pages: [],
    passes: 0,
    errors: [],
    limitations: [
      'source.permanently-deleted-unavailable',
      'source.previous-text-versions-unavailable',
      'source.team-key-history-not-enumerable',
      'source.application-directory-not-enumerable',
      'source.document-editor-state-not-exported',
    ],
    finishedAt: '',
  };
  let active: { query?: string; parentId?: string; after?: string | null } = {};
  const retries = Math.max(0, Math.min(10, options.retries ?? 3));
  try {
    active = { query: 'preflight' };
    const start = ports.now();
    const data = await request(ports, prepare('preflight'), retries);
    const schemaErrors = checkSchema(data.__schema);
    if (schemaErrors.length) throw new Failure('schema-mismatch');
    const organization = object(data.organization);
    if (!organization || typeof organization.id !== 'string' || organization.id !== options.workspace)
      throw new Failure('workspace-mismatch');
    const reader = object(data.viewer);
    if (
      !reader ||
      typeof reader.id !== 'string' ||
      !reader.id ||
      typeof reader.name !== 'string' ||
      typeof reader.email !== 'string' ||
      typeof reader.app !== 'boolean' ||
      typeof reader.admin !== 'boolean' ||
      typeof reader.guest !== 'boolean'
    )
      throw new Failure('reader-identity-unavailable');
    const teamsSpec = CONNECTIONS.find((s) => s.id === 'teams')!;
    const preflightTeams: SourceNode[] = [];
    const teamCursors = new Set<string>();
    let teamAfter: string | null = null;
    do {
      active = { query: 'teams' };
      const reply = await request(ports, prepare('teams', { after: teamAfter }), retries);
      const connection = object(reply.teams),
        info = object(connection?.pageInfo);
      if (
        !connection ||
        !Array.isArray(connection.nodes) ||
        connection.nodes.length > 50 ||
        !info ||
        typeof info.hasNextPage !== 'boolean' ||
        !(info.endCursor === null || typeof info.endCursor === 'string')
      )
        throw new Failure('malformed-page');
      for (const row of connection.nodes) {
        validate(row, shape(teamsSpec.selection), 'Team');
        preflightTeams.push(redactSourceCredentials(row) as SourceNode);
      }
      if (
        info.hasNextPage &&
        (!connection.nodes.length ||
          typeof info.endCursor !== 'string' ||
          !info.endCursor ||
          teamCursors.has(info.endCursor))
      )
        throw new Failure('repeated-cursor');
      if (typeof info.endCursor === 'string') teamCursors.add(info.endCursor);
      teamAfter = info.hasNextPage ? info.endCursor : null;
    } while (teamAfter !== null);
    if (new Set(preflightTeams.map((t) => t.id)).size !== preflightTeams.length)
      throw new Failure('duplicate-page-id');
    result.preflight = {
      workspace: organization.id,
      organization,
      reader: reader as NonNullable<ExportResult['preflight']>['reader'],
      teams: preflightTeams,
      schemaHash: SCHEMA_ORIGIN.sha256,
      queriesHash: await catalogDigest(),
      requiredSchemaHash: await digest(REQUIRED_SCHEMA),
      observedSchemaHash: await digest(canonical(data.__schema)),
      startedAt: new Date(start).toISOString(),
    };
    await ports.persistPreflight(result.preflight);
    const initialCensus: Census = {};
    for (const spec of CONNECTIONS.filter((s) => s.owner === 'Query')) {
      active = { query: `census.${spec.id}` };
      let after: string | null = null;
      const cursors = new Set<string>();
      const ids: Record<string, string> = (initialCensus[spec.type] = {});
      do {
        active.after = after;
        const response = await request(ports, prepare(`census.${spec.id}`, { after }), retries);
        const connection = object(response[spec.field]),
          info = object(connection?.pageInfo);
        if (
          !connection ||
          !Array.isArray(connection.nodes) ||
          connection.nodes.length > 50 ||
          !info ||
          typeof info.hasNextPage !== 'boolean' ||
          !(info.endCursor === null || typeof info.endCursor === 'string')
        )
          throw new Failure('malformed-page');
        for (const raw of connection.nodes) {
          validate(raw, { id: null, updatedAt: null, archivedAt: null }, spec.type);
          const row = raw as SourceNode;
          if (ids[row.id]) throw new Failure('duplicate-page-id');
          ids[row.id] = await digest([row.id, row.updatedAt, row.archivedAt]);
        }
        if (
          info.hasNextPage &&
          (!connection.nodes.length ||
            typeof info.endCursor !== 'string' ||
            !info.endCursor ||
            cursors.has(info.endCursor))
        )
          throw new Failure('repeated-cursor');
        if (typeof info.endCursor === 'string') cursors.add(info.endCursor);
        after = info.hasNextPage ? info.endCursor : null;
      } while (after !== null);
    }
    result.initialCensus = initialCensus;
    await ports.persistCensus({ phase: 'before', pass: 0, census: initialCensus });
    let previous: Census | undefined;
    const observed = new Map<string, { type: string; id: string }>();
    let stable = false;
    const maxPasses = Math.max(2, Math.min(10, options.maxPasses ?? 3));
    for (let pass = 1; pass <= maxPasses; pass++) {
      result.passes = pass;
      const census: Census = {};
      const membership: Census = {};
      const refs = new Map<string, { type: string; id: string }>();
      const jobs: { spec: ConnectionSpec; parentId?: string }[] = CONNECTIONS.filter(
        (s) => s.owner === 'Query',
      ).map((spec) => ({ spec }));
      const scheduled = new Set<string>();
      let changedDuringPass = false;
      for (let jobAt = 0; jobAt < jobs.length; jobAt++) {
        const job = jobs[jobAt]!;
        const spec = job.spec;
        active = { query: spec.id, ...(job.parentId ? { parentId: job.parentId } : {}) };
        let after: string | null = null;
        const cursors = new Set<string>();
        const seenIds = new Set<string>();
        const selection = shape(spec.selection);
        const queryHash = await digest(
          prepare(spec.id, { after: null, ...(job.parentId ? { parentId: job.parentId } : {}) }).query,
        );
        let resume: AsyncIterator<SourcePage> | undefined;
        if (pass === 1 && ports.resumeConnection) {
          const resumedPages = ports.resumeConnection({
            workspace: options.workspace,
            schemaHash: result.preflight.schemaHash,
            queriesHash: result.preflight.queriesHash,
            observedSchemaHash: result.preflight.observedSchemaHash,
            readerId: result.preflight.reader.id,
            queryId: spec.id,
            queryHash,
            type: spec.type,
            ...(job.parentId ? { parentId: job.parentId } : {}),
            pass: 1,
          });
          resume = resumedPages[Symbol.asyncIterator]();
        }
        let resumeDone = false;
        const memberKey = `${spec.id}:${job.parentId ?? ''}`;
        membership[memberKey] = {};
        do {
          active.after = after;
          const query = prepare(spec.id, { after, ...(job.parentId ? { parentId: job.parentId } : {}) });
          const reused: IteratorResult<SourcePage> | undefined =
            resume && !resumeDone ? await resume.next() : undefined;
          resumeDone = !reused || !!reused.done;
          const cached = !resumeDone ? (reused!.value as SourcePage) : undefined;
          if (
            cached &&
            (cached.queryId !== spec.id ||
              cached.type !== spec.type ||
              cached.parentId !== job.parentId ||
              cached.queryHash !== queryHash ||
              cached.after !== after ||
              !Array.isArray(cached.nodes) ||
              !Array.isArray(cached.ids) ||
              JSON.stringify(cached.ids) !== JSON.stringify(cached.nodes.map((n) => object(n)?.id)))
          )
            throw new Failure('invalid-resume-prefix');
          const connectionData = cached
            ? {
                nodes: cached.nodes,
                pageInfo: { endCursor: cached.endCursor, hasNextPage: cached.hasNextPage },
              }
            : undefined;
          const reply = cached
            ? spec.owner === 'Query'
              ? { [spec.field]: connectionData }
              : { ['parentField' in spec ? spec.parentField : '']: { [spec.field]: connectionData } }
            : await request(ports, query, retries);
          const owner =
            spec.owner === 'Query' ? reply : object(reply['parentField' in spec ? spec.parentField : '']);
          if (!owner) throw new Failure('inaccessible-parent');
          const connection = object(owner[spec.field]);
          const pageInfo = object(connection?.pageInfo);
          if (
            !connection ||
            !Array.isArray(connection.nodes) ||
            !pageInfo ||
            typeof pageInfo.hasNextPage !== 'boolean' ||
            !(pageInfo.endCursor === null || typeof pageInfo.endCursor === 'string') ||
            connection.nodes.length > 50
          )
            throw new Failure('malformed-page');
          const nodes: SourceNode[] = [];
          const redactions: SourcePage['redactions'] = cached?.redactions ? [...cached.redactions] : [];
          for (const raw of connection.nodes) {
            validate(raw, selection, spec.type);
            const row = redactSourceCredentials(raw, (r) =>
              redactions.push({ ...r, id: (raw as SourceNode).id }),
            ) as SourceNode;
            if (seenIds.has(row.id)) throw new Failure('duplicate-page-id');
            seenIds.add(row.id);
            const hash = await digest(canonical(row));
            const typed = (census[spec.type] ??= {});
            if (typed[row.id] && typed[row.id] !== hash) changedDuringPass = true;
            typed[row.id] = hash;
            observed.set(`${spec.type}:${row.id}`, { type: spec.type, id: row.id });
            membership[memberKey][row.id] = hash;
            for (const ref of spec.references) {
              const value = row[ref.field];
              const values = ref.many && Array.isArray(value) ? value : [value];
              for (const item of values) {
                const target = object(item);
                if (target && typeof target.id === 'string')
                  refs.set(`${ref.type}:${target.id}`, { type: ref.type, id: target.id });
              }
            }
            for (const [field, targetType] of Object.entries(scalarReferences(spec.type))) {
              const rawValue = row[field];
              for (const id of Array.isArray(rawValue) ? rawValue : [rawValue]) {
                if (typeof id === 'string') refs.set(`${targetType}:${id}`, { type: targetType, id });
              }
            }
            for (const child of CONNECTIONS) {
              if (child.owner !== spec.type) continue;
              const key = `${child.id}:${row.id}`;
              if (!scheduled.has(key)) {
                scheduled.add(key);
                jobs.push({ spec: child, parentId: row.id });
              }
            }
            nodes.push(row);
          }
          const endCursor = pageInfo.endCursor;
          const hasNextPage = pageInfo.hasNextPage;
          if (!hasNextPage && resume && !resumeDone) {
            const tail = await resume.next();
            if (!tail.done) throw new Failure('invalid-resume-prefix');
            resumeDone = true;
          }
          if (hasNextPage && (!nodes.length || !endCursor || endCursor === after || cursors.has(endCursor)))
            throw new Failure('repeated-cursor');
          if (endCursor) cursors.add(endCursor);
          const page: SourcePage = {
            pass,
            type: spec.type,
            queryId: spec.id,
            ...(job.parentId ? { parentId: job.parentId } : {}),
            queryHash: await digest(query.query),
            after,
            endCursor,
            hasNextPage,
            ids: nodes.map((n) => n.id),
            nodes,
            redactions,
          };
          const receipt = await ports.persistPage(page);
          if (!/^[a-f0-9]{64}$/.test(receipt.sha256) || !receipt.path)
            throw new Failure('invalid-page-receipt');
          const { nodes: _nodes, ...metadata } = page;
          const checkpoint = { ...metadata, ...receipt };
          await ports.checkpoint(checkpoint);
          result.pages.push(checkpoint);
          after = hasNextPage ? endCursor : null;
        } while (after !== null);
      }
      result.census = census;
      await ports.persistCensus({ phase: 'after', pass, census });
      const current = {
        ...census,
        ...Object.fromEntries(Object.entries(membership).map(([k, v]) => [`connection:${k}`, v])),
      };
      const same = previous && (await digest(canonical(previous))) === (await digest(canonical(current)));
      if (same && !changedDuringPass) {
        for (const ref of refs.values()) {
          if (!census[ref.type]?.[ref.id])
            result.errors.push({
              code: 'inaccessible-reference',
              type: ref.type,
              id: ref.id,
              retryable: false,
            });
        }
        stable = true;
        break;
      }
      previous = current;
    }
    if (!stable) result.errors.push({ code: 'source-changing', retryable: true });
    for (const item of observed.values())
      if (!result.census[item.type]?.[item.id])
        result.errors.push({ code: 'source-disappeared', type: item.type, id: item.id, retryable: false });
    for (const [type, ids] of Object.entries(initialCensus)) {
      for (const id of Object.keys(ids))
        if (!result.census[type]?.[id])
          result.errors.push({ code: 'source-disappeared', type, id, retryable: false });
    }
    const evidence = options.visibility;
    const teams = Object.keys(result.census.Team ?? {}).sort();
    if (
      !evidence ||
      evidence.workspace !== options.workspace ||
      evidence.readerId !== reader.id ||
      evidence.scope !== 'all-workspace-objects-including-private' ||
      !evidence.reference.trim() ||
      !evidence.confirmedBy.trim()
    ) {
      result.errors.push({ code: 'workspace-visibility-unproven', retryable: false });
    } else if (JSON.stringify([...new Set(evidence.expectedTeamIds)].sort()) !== JSON.stringify(teams)) {
      result.errors.push({ code: 'workspace-team-coverage', retryable: false });
    }
    if (!teams.length) result.errors.push({ code: 'empty-team-census', retryable: false });
    result.complete = stable && !result.errors.length;
    result.status = result.complete ? 'complete' : 'partial';
  } catch (raw) {
    const failure =
      raw instanceof Failure
        ? raw
        : raw instanceof CredentialSourceError
          ? new Failure(raw.code)
          : new Failure('persistence-or-port-failure', true);
    const error: ExportError = { code: failure.code, retryable: failure.retryable, ...active };
    result.errors.push(error);
    result.status =
      failure.code === 'access-denied' || failure.code === 'inaccessible-parent'
        ? 'inaccessible'
        : failure.retryable
          ? 'interrupted'
          : 'partial';
  }
  result.finishedAt = new Date(ports.now()).toISOString();
  return result;
}
