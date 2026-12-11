import type { UiLanguage } from '../../i18n/index.ts';

/** Pure input from the checked exportRoot reader. The raw API object is never rewritten. */
export interface LinearImportObject {
  type: string;
  node: Record<string, unknown>;
  parent?: { type: string; id: string };
  connection?: string;
}

export interface LinearImportBlob {
  sourceType: string;
  sourceId: string;
  url: string;
  sha256: string;
  bytes: number;
  /** Exactly source/blobs/<sha256>, relative to the checked exportRoot. */
  sourceBlob: string;
  extension?: string;
}

export interface LinearMappingEntry {
  base?: string;
  row?: string;
  comment?: string;
  person?: string;
  path?: string;
  number?: number;
  url?: string;
  sourceHash: string;
  targetHash?: string;
}

export interface LinearImportMapping {
  v: 1;
  workspace: string;
  exportDigest: string;
  ids: Record<string, LinearMappingEntry>;
  /** Exact source identifier/previousIdentifier and URL to its source type:id key. */
  identifiers: Record<string, string>;
  urls: Record<string, string>;
  /** Source-directed edges and the ordinary fields presenting them; presentation can be changed reversibly. */
  relations?: Record<
    string,
    {
      kind: string;
      from: { base: string; row: string };
      to: { base: string; row: string };
      field?: string;
      reverseField?: string;
      archived?: true;
    }[]
  >;
  files?: Record<
    string,
    {
      sourceType: string;
      sourceId: string;
      base: string;
      /** Omitted for a team cycle's file, preserved with the team's source metadata. */
      row?: string;
      path: string;
      sha256: string;
      bytes: number;
    }[]
  >;
}

export interface LinearImportInput {
  /** Generated display names only. The planner snapshots the UI language when this is absent. */
  language?: UiLanguage;
  workspace: string;
  run: string;
  exportDigest: string;
  /** False includes pending/inaccessible files and incomplete census or pagination. */
  complete: boolean;
  objects: readonly LinearImportObject[];
  blobs: readonly LinearImportBlob[];
  /** G6 starts with {} in a new empty vault; resume reuses its durable plan, never replans owner edits. */
  before: Readonly<Record<string, string>>;
  occupiedIds?: readonly string[];
}

export interface LinearImportDiagnostic {
  code: string;
  type?: string;
  id?: string;
  path?: string;
  retryable: boolean;
}

export interface LinearImportWrite {
  path: string;
  before: string | null;
  beforeSha256: string | null;
  desired: string;
  sha256: string;
}

export interface LinearImportMaterialization {
  path: string;
  sourceBlob: string;
  sha256: string;
  bytes: number;
  beforeSha256: null;
}

export interface LinearImportFacts {
  /** Typed catalogue/field identity; assignments and owners are independently read from raw source. */
  milestones?: {
    v: 1 | 2;
    catalogBase: string;
    projectsBase: string;
    ownerField: string;
    dueField: string;
    projectField: string;
    tasks: { base: string; field: string; projectField: string }[];
    /** Required on newly planned initial markers; absent on older immutable plans. */
    initialRevisions?: Record<string, string>;
  };
  /** Reader-visible expectations, keyed by permanent target id/path, for independent G6 verification. */
  bases: { id: string; path: string; kind: 'tasks' | 'projects' | 'areas' | 'documents'; fields: string[] }[];
  rows: { key: string; base: string; row: string; path: string; archived: boolean; number?: number }[];
  people: { key: string; person: string; path: string }[];
  relations: { from: string; to: string; kind: string; source: string; field?: string; archived?: true }[];
  comments: {
    key: string;
    path: string;
    comment: string;
    person?: string;
    thread?: string;
    quote?: string;
    files: string[];
  }[];
  histories: { key: string; path: string; row: string; field: string; originalAt: string }[];
  memberships?: { key: string; parent?: { type: string; id: string }; connection?: string }[];
}

export interface PureLinearImportPlan {
  /** Pinned generated-label language. Historical plans without this field used Russian. */
  language?: UiLanguage;
  v: 1;
  workspace: string;
  run: string;
  exportDigest: string;
  writes: LinearImportWrite[];
  materializations: LinearImportMaterialization[];
  mapping: LinearImportMapping;
  errors: [];
  warnings: LinearImportDiagnostic[];
  coverage: { expected: number; mapped: number; missing: string[] };
  counts: Record<
    string,
    { expected: number; imported: number; exported?: number; mapped?: number; embedded?: true }
  >;
  facts: LinearImportFacts;
}

export type LinearImportResult =
  | { ok: true; plan: PureLinearImportPlan }
  | { ok: false; errors: LinearImportDiagnostic[]; writes: []; materializations: [] };

export interface PreparedLinearObject {
  key: string;
  type: string;
  id: string;
  targetId: string;
  node: Record<string, unknown>;
  sourceHash: string;
  parents: { type: string; id: string }[];
  connections: string[];
  memberships?: { parent?: { type: string; id: string }; connection?: string }[];
  createdAt: string;
  updatedAt: string;
}

export type PreparedLinearImport =
  { ok: true; objects: PreparedLinearObject[] } | { ok: false; errors: LinearImportDiagnostic[] };
