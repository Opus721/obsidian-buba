import type { PreparedQuery, SourceNode } from './catalog.ts';
import type { SourceRedaction } from './credentials.ts';
export type ExportError = {
  code: string;
  query?: string;
  parentId?: string;
  after?: string | null;
  id?: string;
  type?: string;
  retryable: boolean;
};
export type Reply = { status: number; retryAfter?: string | null; body: unknown };
export type SourcePage = {
  pass: number;
  type: string;
  queryId: string;
  parentId?: string;
  queryHash: string;
  after: string | null;
  endCursor: string | null;
  hasNextPage: boolean;
  ids: string[];
  nodes: SourceNode[];
  redactions: (SourceRedaction & { id: string })[];
};
export type PageReceipt = { sha256: string; path: string };
export type PageCheckpoint = Omit<SourcePage, 'nodes'> & PageReceipt;
export type Preflight = {
  workspace: string;
  organization: Record<string, unknown>;
  reader: { id: string; name: string; email: string; app: boolean; admin: boolean; guest: boolean };
  teams: SourceNode[];
  schemaHash: string;
  queriesHash: string;
  requiredSchemaHash: string;
  observedSchemaHash: string;
  startedAt: string;
};
export type ResumeConnection = {
  workspace: string;
  schemaHash: string;
  queriesHash: string;
  observedSchemaHash: string;
  readerId: string;
  queryId: string;
  queryHash: string;
  type: string;
  parentId?: string;
  pass: 1;
};
export type ExportPorts = {
  request(query: PreparedQuery): Promise<Reply>;
  /** A verified contiguous prefix only; fresh preflight/initial census and all later dirty passes remain live. */
  resumeConnection?(context: ResumeConnection): AsyncIterable<SourcePage>;
  sleep(milliseconds: number): Promise<void>;
  now(): number;
  /** Resolve only after page bytes and their containing directory are durable. */
  persistPage(page: SourcePage): Promise<PageReceipt>;
  /** Called strictly after persistPage has resolved; error checkpoints contain no invented empty page. */
  checkpoint(page: PageCheckpoint): Promise<void>;
  persistPreflight(preflight: Preflight): Promise<void>;
  persistCensus(snapshot: { phase: 'before' | 'after'; pass: number; census: Census }): Promise<void>;
};
export type VisibilityEvidence = {
  workspace: string;
  expectedTeamIds: string[];
  /** Out-of-band authority/evidence, never inferred from a successful API list. */
  confirmedBy: string;
  readerId?: string;
  scope?: 'all-workspace-objects-including-private';
  reference: string;
};
export type ExportOptions = {
  workspace: string;
  visibility?: VisibilityEvidence;
  maxPasses?: number;
  retries?: number;
};
export type Census = Record<string, Record<string, string>>;
export type ExportResult = {
  status: 'complete' | 'partial' | 'interrupted' | 'inaccessible';
  complete: boolean;
  preflight?: Preflight;
  initialCensus?: Census;
  census: Census;
  pages: PageCheckpoint[];
  passes: number;
  errors: ExportError[];
  limitations: string[];
  finishedAt: string;
};
