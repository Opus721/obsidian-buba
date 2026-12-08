/*                                                                  */
export type GitHubAccount = { id: number; login: string };
export type GitHubApp = { id: number; slug: string; name: string };
export type GitHubRepository = { id: number; fullName: string };
export const GITHUB_CONNECTION_STATES = [
  'unprepared',
  'disconnected',
  'pending',
  'connected',
  'no-repositories',
  'revoked',
  'suspended',
  'offline',
] as const;
export type GitHubConnectionState = (typeof GITHUB_CONNECTION_STATES)[number];
export type GitHubConnectionStatus = {
  v: 1;
  state: GitHubConnectionState;
  app: GitHubApp | null;
  account: GitHubAccount | null;
  repositories: GitHubRepository[];
  checkedAt: string | null;
  reason?: string;
};
export type GitHubConnectRequest = { idem: string; human: true };
export type GitHubDisconnectRequest = { idem: string; human: true };
export type GitHubConnectResult = { v: 1; url: string; expiresAt: string };
/** Separate read mode: the UI connection snapshot never authorizes applying a system operation. */
export type GitHubRepositoryStatusRequest = {
  v: 1;
  mode: 'repository';
  space: string;
  installationId: number;
  repositoryId: number;
};
export type GitHubRepositoryStatus = {
  v: 1;
  mode: 'repository';
  state: 'verified' | 'denied' | 'unknown';
  space: string;
  epoch: string | null;
  installationId: number;
  repositoryId: number;
  generation: number | null;
  /** Durable actual installation authorization counter; ordinary snapshot generation is unrelated. */
  authorizationFence: number | null;
  bindingFingerprint: string | null;
  checkedAt: string | null;
};
export const GITHUB_REPOSITORY_STATUS_MAX_AGE_MS = 30_000;
const object = (x: unknown): x is Record<string, unknown> =>
  !!x && typeof x === 'object' && !Array.isArray(x);
const id = (x: unknown): x is number => Number.isSafeInteger(x) && Number(x) > 0;
const text = (x: unknown): x is string =>
  typeof x === 'string' &&
  x.length > 0 &&
  x.length <= 256 &&
  ![...x].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127);
const date = (x: unknown): x is string =>
  typeof x === 'string' && /^\d{4}-\d\d-\d\dT/.test(x) && Number.isFinite(Date.parse(x));
export function readGitHubRepositoryStatusRequest(x: unknown): GitHubRepositoryStatusRequest | null {
  if (
    !object(x) ||
    x.v !== 1 ||
    x.mode !== 'repository' ||
    typeof x.space !== 'string' ||
    !/^[a-z0-9][a-z0-9-]{0,31}$/.test(x.space) ||
    !id(x.installationId) ||
    !id(x.repositoryId) ||
    Object.keys(x).some((k) => !['v', 'mode', 'space', 'installationId', 'repositoryId'].includes(k))
  )
    return null;
  return {
    v: 1,
    mode: 'repository',
    space: x.space,
    installationId: x.installationId,
    repositoryId: x.repositoryId,
  };
}
export function readGitHubRepositoryStatus(x: unknown): GitHubRepositoryStatus | null {
  if (
    !object(x) ||
    !readGitHubRepositoryStatusRequest({
      v: x.v,
      mode: x.mode,
      space: x.space,
      installationId: x.installationId,
      repositoryId: x.repositoryId,
    }) ||
    typeof x.state !== 'string' ||
    !['verified', 'denied', 'unknown'].includes(x.state)
  )
    return null;
  if (x.epoch !== null && (typeof x.epoch !== 'string' || !/^[A-Za-z0-9_-]{16}$/.test(x.epoch))) return null;
  if (x.generation !== null && (!Number.isSafeInteger(x.generation) || Number(x.generation) < 0)) return null;
  if (
    x.authorizationFence !== null &&
    (!Number.isSafeInteger(x.authorizationFence) || Number(x.authorizationFence) < 0)
  )
    return null;
  if (
    x.bindingFingerprint !== null &&
    (typeof x.bindingFingerprint !== 'string' || !/^([a-f0-9]{64})$/.test(x.bindingFingerprint))
  )
    return null;
  if (x.checkedAt !== null && !date(x.checkedAt)) return null;
  if (
    x.state === 'verified' &&
    (x.epoch === null ||
      x.generation === null ||
      Number(x.generation) < 1 ||
      x.authorizationFence === null ||
      x.bindingFingerprint === null ||
      x.checkedAt === null)
  )
    return null;
  if (
    x.state !== 'verified' &&
    (x.bindingFingerprint !== null || x.checkedAt !== null || x.authorizationFence !== null)
  )
    return null;
  return {
    v: 1,
    mode: 'repository',
    state: x.state as GitHubRepositoryStatus['state'],
    space: x.space as string,
    epoch: x.epoch,
    installationId: x.installationId as number,
    repositoryId: x.repositoryId as number,
    generation: x.generation as number | null,
    authorizationFence: x.authorizationFence as number | null,
    bindingFingerprint: x.bindingFingerprint,
    checkedAt: x.checkedAt,
  };
}
export function readGitHubConnectionStatus(x: unknown): GitHubConnectionStatus | null {
  if (!object(x) || x.v !== 1 || !(GITHUB_CONNECTION_STATES as readonly unknown[]).includes(x.state))
    return null;
  if (x.app !== null && (!object(x.app) || !id(x.app.id) || !text(x.app.slug) || !text(x.app.name)))
    return null;
  if (x.account !== null && (!object(x.account) || !id(x.account.id) || !text(x.account.login))) return null;
  const rawRepositories: unknown = x.repositories;
  if (!Array.isArray(rawRepositories) || rawRepositories.length > 1000) return null;
  const repositories: GitHubRepository[] = [];
  const repositoryValues: readonly unknown[] = rawRepositories;
  for (const raw of repositoryValues) {
    if (!object(raw) || !id(raw.id) || !text(raw.fullName)) return null;
    repositories.push({ id: raw.id, fullName: raw.fullName });
  }
  if (
    new Set(repositories.map((r) => r.id)).size !== repositories.length ||
    (x.checkedAt !== null && !date(x.checkedAt)) ||
    (x.reason !== undefined && !text(x.reason))
  )
    return null;
  return {
    v: 1,
    state: x.state as GitHubConnectionState,
    app: x.app as GitHubApp | null,
    account: x.account as GitHubAccount | null,
    repositories,
    checkedAt: x.checkedAt,
    ...(x.reason === undefined ? {} : { reason: x.reason }),
  };
}
export function readGitHubConnectResult(x: unknown): GitHubConnectResult | null {
  if (!object(x) || x.v !== 1 || typeof x.url !== 'string' || !date(x.expiresAt)) return null;
  try {
    const u = new URL(x.url);
    if (
      u.protocol !== 'https:' ||
      u.username ||
      u.password ||
      u.hash ||
      u.pathname !== '/github/setup' ||
      !/^[A-Za-z0-9_-]{43}$/.test(u.searchParams.get('flow') ?? '') ||
      [...u.searchParams.keys()].some((k) => k !== 'flow')
    )
      return null;
  } catch {
    return null;
  }
  return { v: 1, url: x.url, expiresAt: x.expiresAt };
}
/** Compatibility spelling used by callers validating an untrusted response. */
export const readConnectResult = readGitHubConnectResult;
