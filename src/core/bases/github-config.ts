//                                                                                                       
// These functions do not open bases, change formats, write files, grant rights or assert server confirmation.
import { parseBase, type BaseInfo } from './base.ts';
import { ROLE_PARTS } from './base-role.ts';
import { parseField, type FieldSchema, type SelectOption } from './fields.ts';
import { groupOf, isStatusGroup, statusOption } from './status.ts';
import { sha256Hex } from '../link/sign.ts';
import { isWireId, stableJson } from '../link/wire.ts';

export const GITHUB_CONFIG_VERSION = 1;
export const GITHUB_SIGNALS = ['opened', 'approved', 'merged'] as const;
export type GithubSignal = (typeof GITHUB_SIGNALS)[number];
export interface GithubStatusRule {
  field: string;
  option: string;
  fingerprint: string;
}
export interface GithubConfig {
  v: 1;
  rules: Record<GithubSignal, GithubStatusRule | null>;
}
type RoleBase = Pick<BaseInfo, 'template' | 'role'>;
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const hash = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

/** Upgrade/import/absence never selects an automatic status. A fresh independent object for each caller. */
export function defaultGithubConfig(): GithubConfig {
  return { v: 1, rules: { opened: null, approved: null, merged: null } };
}

export function readGithubStatusRule(raw: unknown): GithubStatusRule | null {
  if (
    !object(raw) ||
    !isWireId(raw.field) ||
    typeof raw.option !== 'string' ||
    !raw.option ||
    !hash(raw.fingerprint)
  )
    return null;
  return { field: raw.field, option: raw.option, fingerprint: raw.fingerprint };
}

/**
 * Known projection only, never a replacement serializer for the original base.json. Its owner keeps raw unknown
 * fields. Missing github defaults off; future, malformed or incomplete configurations never authorize a rule.
 */
export function readGithubConfig(raw: unknown): GithubConfig | null {
  if (raw === undefined) return defaultGithubConfig();
  if (!object(raw) || raw.v !== GITHUB_CONFIG_VERSION || !object(raw.rules)) return null;
  const config = defaultGithubConfig();
  for (const signal of GITHUB_SIGNALS) {
    const value = raw.rules[signal];
    if (value === null) continue;
    const rule = readGithubStatusRule(value);
    if (!rule) return null;
    config.rules[signal] = rule;
  }
  return config;
}

type StatusOption = Pick<SelectOption, 'name' | 'group' | 'kind' | 'extra'>;
function optionProjection(option: StatusOption) {
  if (
    (option.group === undefined && option.extra && Object.hasOwn(option.extra, 'group')) ||
    (option.kind === undefined && option.extra && Object.hasOwn(option.extra, 'kind'))
  )
    return null;
  if (
    typeof option.name !== 'string' ||
    !option.name ||
    (option.group !== undefined && !isStatusGroup(option.group))
  )
    return null;
  if (option.kind !== undefined && !['backlog', 'inbox', 'cancelled'].includes(option.kind)) return null;
  return { name: option.name, group: groupOf(option as SelectOption), kind: option.kind ?? null };
}

/** Exact v1 bytes: SHA-256 canonical {name,group:groupOf(option),kind:option.kind??null}. Color is absent. */
export async function githubStatusFingerprint(option: StatusOption): Promise<string | null> {
  const known = optionProjection(option);
  return known ? sha256Hex(stableJson(known)) : null;
}

/* 
                                                                                                             
                                                                                                                   
 */
function roleSchemas(base: RoleBase, rawSchemas: readonly unknown[] | undefined): FieldSchema[] | null {
  if (!Array.isArray(rawSchemas)) return null;
  const kind = base.role ? base.template : null;
  if (!kind) return base.role ? null : [];
  const parts = Object.hasOwn(ROLE_PARTS, kind) ? ROLE_PARTS[kind] : null;
  if (!parts) return null;
  const ids = parts.flatMap((part) =>
    base.role!.fields[part] === undefined ? [] : [base.role!.fields[part]],
  );
  const result: FieldSchema[] = [];
  for (const id of ids) {
    const matches = rawSchemas.filter((raw) => object(raw) && raw.id === id);
    if (matches.length !== 1) return null;
    const raw = matches[0] as Record<string, unknown>;
    if (raw.version !== undefined && raw.version !== 1 && raw.version !== 2) return null;
    if (raw.type === 'status') {
      // fieldData omits the options key for an empty status field; it is a supported empty list.
      if (raw.options !== undefined && !Array.isArray(raw.options)) return null;
      const names = new Set<string>();
      for (const option of raw.options ?? []) {
        if (
          !object(option) ||
          typeof option.name !== 'string' ||
          !option.name ||
          names.has(option.name) ||
          !optionProjection(option as StatusOption)
        )
          return null;
        names.add(option.name);
      }
    }
    const field = parseField(raw);
    if (!field || field.rawType || field.archived) return null;
    result.push(field);
  }
  return result;
}

/**
 * Frozen v1 digest projection shared by service/device:
 * {github:{v,rules},role:{template,dev,fields:<known role-part IDs>},fields:[{id,type,options?}]}.
 * Role schemas sort by ID; status options project {name,group,kind} and sort by canonical bytes. Display order,
 * color, labels and unknown keys are excluded. Ambiguous maps/schemas/options give null, never a usable digest.
 */
export function githubConfigProjection(
  config: GithubConfig,
  base: RoleBase,
  rawSchemas?: readonly unknown[],
): object | null {
  const knownConfig = readGithubConfig(config);
  if (!knownConfig) return null;
  const fields = roleSchemas(base, rawSchemas);
  if (!fields) return null;
  const kind = base.role ? base.template : null;
  if (kind !== null && kind !== undefined && !Object.hasOwn(ROLE_PARTS, kind)) return null;
  if (base.role && !kind) return null;
  const map: Record<string, string> = {};
  const schemas: object[] = [];
  if (base.role && kind) {
    if (base.role.unread && 'dev' in base.role.unread) return null;
    for (const part of ROLE_PARTS[kind]) {
      if (base.role.unread?.fields && Object.hasOwn(base.role.unread.fields, part)) return null;
      const id = base.role.fields[part];
      if (id === undefined) continue;
      if (!isWireId(id) || Object.values(map).includes(id)) return null;
      map[part] = id;
    }
    for (const id of Object.values(map).sort()) {
      const found = fields.filter((field) => field.id === id);
      if (found.length !== 1 || found[0]!.rawType || found[0]!.archived) return null;
      const field = found[0]!;
      if (field.type !== 'status') {
        schemas.push({ id, type: field.type });
        continue;
      }
      const options = (field.options ?? []).map(optionProjection);
      if (options.some((option) => !option)) return null;
      const names = options.map((option) => option!.name);
      if (new Set(names).size !== names.length) return null;
      options.sort((a, b) => {
        const left = stableJson(a),
          right = stableJson(b);
        return left < right ? -1 : left > right ? 1 : 0;
      });
      schemas.push({ id, type: field.type, options });
    }
  }
  return {
    github: knownConfig,
    role: { template: kind ?? null, dev: base.role?.dev === true, fields: map },
    fields: schemas,
  };
}

export async function githubConfigDigest(
  config: GithubConfig,
  base: RoleBase,
  rawSchemas?: readonly unknown[],
): Promise<string | null> {
  const known = githubConfigProjection(config, base, rawSchemas);
  return known ? sha256Hex(stableJson(known)) : null;
}

export type GithubRuleReason =
  'off' | 'configuration' | 'role' | 'field' | 'option' | 'ambiguous-option' | 'fingerprint';
export interface GithubRulesRead {
  rules: GithubConfig['rules'];
  reasons: Partial<Record<GithubSignal, GithubRuleReason>>;
}

/** Choice/validity only. Callers still enforce human-only settings, base/pair/lock/role rights and exact policy ACK. */
export async function effectiveGithubRules(
  config: GithubConfig | null,
  base: RoleBase,
  rawSchemas?: readonly unknown[],
): Promise<GithubRulesRead> {
  const result: GithubRulesRead = { rules: defaultGithubConfig().rules, reasons: {} };
  const known = config && readGithubConfig(config);
  // Check untouched records before cleanOptions. The actual status reader folds whitespace/case and picks the
  // first match: an exact GitHub target must also have one unambiguous interpretation under that same reader.
  // Reuse statusOption itself so changes to its lookup semantics cannot drift from this authorization check.
  const lookupMatches = new Map<GithubSignal, number>();
  for (const signal of GITHUB_SIGNALS) {
    const rule = known?.rules[signal];
    if (!rule) continue;
    const schemas = rawSchemas?.filter((raw) => object(raw) && raw.id === rule.field) ?? [];
    const raw = schemas.length === 1 && object(schemas[0]) ? schemas[0] : null;
    if (!raw || !Array.isArray(raw.options)) continue;
    const matches = raw.options.filter(
      (option) =>
        object(option) &&
        typeof option.name === 'string' &&
        statusOption([option as unknown as SelectOption], rule.option) !== undefined,
    );
    lookupMatches.set(signal, matches.length);
  }
  const fields = roleSchemas(base, rawSchemas);
  const ready = known && fields && githubConfigProjection(known, base, rawSchemas);
  const taskDevelopment = base.template === 'tasks' && base.role?.dev === true;
  const statusField = base.role?.fields.status;
  for (const signal of GITHUB_SIGNALS) {
    const rule = known?.rules[signal];
    let why: GithubRuleReason | null = null;
    if (!known) why = 'configuration';
    else if (!rule) why = 'off';
    else if (!taskDevelopment) why = 'role';
    else if (!ready) why = 'configuration';
    else if (rule.field !== statusField) why = 'field';
    else if (!lookupMatches.get(signal)) why = 'option';
    else if (lookupMatches.get(signal) !== 1) why = 'ambiguous-option';
    else {
      const field = fields.find((field) => field.id === rule.field);
      if (field?.type !== 'status') why = 'field';
      else {
        const matches = field.options?.filter((option) => option.name === rule.option) ?? [];
        if (matches.length !== 1) why = 'option';
        else if ((await githubStatusFingerprint(matches[0]!)) !== rule.fingerprint) why = 'fingerprint';
      }
    }
    if (why) result.reasons[signal] = why;
    else result.rules[signal] = rule!;
  }
  return result;
}

/** Lists choices from existing UI schemas only; this is never evidence of automation eligibility. */
export function githubStatusChoices(base: RoleBase, fields: readonly FieldSchema[]): readonly SelectOption[] {
  if (base.template !== 'tasks' || base.role?.dev !== true) return [];
  const matches = fields.filter((field) => field.id === base.role!.fields.status && field.type === 'status');
  return matches.length === 1 ? (matches[0]!.options ?? []) : [];
}

export type GithubConfigState =
  | { kind: 'unknown'; reason: 'base' | 'configuration' | 'schema' }
  | ({ kind: 'known'; config: GithubConfig; digest: string } & GithubRulesRead);

/** Single service/device port: raw base.json plus untouched role schema records, not parsed/cleaned UI data. */
export async function evaluateGithubConfig(
  rawBase: unknown,
  rawSchemas?: readonly unknown[],
): Promise<GithubConfigState> {
  // Digest and active rules must describe one observation even if a caller replaces/mutates its live cache
  // while WebCrypto awaits. The caller still rechecks its observation generation before enqueue/write.
  try {
    const snapshot = structuredClone({ base: rawBase, schemas: rawSchemas });
    rawBase = snapshot.base;
    rawSchemas = snapshot.schemas;
  } catch {
    return { kind: 'unknown', reason: 'schema' };
  }
  const base = parseBase(rawBase);
  if (
    !base ||
    !object(rawBase) ||
    !isWireId(base.id) ||
    (rawBase.version !== undefined &&
      rawBase.version !== 1 &&
      rawBase.version !== 2 &&
      rawBase.version !== 3 &&
      rawBase.version !== 4)
  )
    return { kind: 'unknown', reason: 'base' };
  const config = readGithubConfig(rawBase.github);
  if (!config) return { kind: 'unknown', reason: 'configuration' };
  const digest = await githubConfigDigest(config, base, rawSchemas);
  if (!digest) return { kind: 'unknown', reason: 'schema' };
  return { kind: 'known', config, digest, ...(await effectiveGithubRules(config, base, rawSchemas)) };
}

/** Used by the eventual baseNeeds integration; does not mutate or downgrade any persisted format. */
export function githubNeedsFormat3(config: GithubConfig | null): boolean {
  const known = config && readGithubConfig(config);
  return !!known && GITHUB_SIGNALS.some((signal) => known.rules[signal] !== null);
}
