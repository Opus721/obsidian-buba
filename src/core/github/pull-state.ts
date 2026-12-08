//                                                                                               
export interface GitHubPullState {
  id: number;
  number: number;
  repositoryId: number;
  state: 'open' | 'closed';
  draft: boolean;
  merged: boolean;
  headSha: string;
  headBranch: string;
  title: string;
  body: string | null;
  updatedAt: string;
}

export interface GitHubReview {
  id: number;
  userId: number | null;
  commitId: string;
  state: 'APPROVED' | 'CHANGES_REQUESTED' | 'DISMISSED' | 'COMMENTED' | 'PENDING';
  submittedAt: string | null;
}
/** List endpoints do not return the authoritative `merged` boolean. */
export type GitHubPullSummary = Omit<GitHubPullState, 'merged'>;

export type GitHubOpenedTrigger = 'opened' | 'reopened' | 'ready_for_review';
export type GitHubPullSignal = 'opened' | 'approved' | 'merged';
export type GitHubObservationMode = 'baseline' | 'live';

export interface GitHubPullSignals {
  signals: GitHubPullSignal[];
  approval: 'approved' | 'none' | 'blocked' | 'unknown';
}

/**
 * `reviewsComplete` means all pages of the same, freshly rechecked PR/head have been read. A caller must not turn
 * an incomplete page or the method's Reviewer comment into this flag. The mode is mandatory: baseline only links,
 * even for complete approvals and old merged PRs. A missing/unknown mode never authorizes a signal.
 */
export function githubPullSignals(
  pull: GitHubPullState,
  reviews: readonly GitHubReview[],
  reviewsComplete: boolean,
  mode: GitHubObservationMode,
  trigger?: GitHubOpenedTrigger,
): GitHubPullSignals {
  if (mode === 'baseline') return { signals: [], approval: 'none' };
  if (mode !== 'live') return { signals: [], approval: 'unknown' };
  if (pull.merged === true) return { signals: ['merged'], approval: 'none' };
  if (pull.merged !== false) return { signals: [], approval: 'unknown' };
  if (pull.state !== 'open' || pull.draft !== false) return { signals: [], approval: 'none' };
  const signals: GitHubPullSignal[] =
    trigger && ['opened', 'reopened', 'ready_for_review'].includes(trigger) ? ['opened'] : [];
  if (!reviewsComplete) return { signals, approval: 'unknown' };
  const ids = new Map<number, GitHubReview>();
  const latest = new Map<number, GitHubReview>();
  let unknownChanges = false;
  let unknownDismissal = false;
  for (const review of reviews) {
    const duplicate = ids.get(review.id);
    if (
      duplicate &&
      (duplicate.commitId === pull.headSha || review.commitId === pull.headSha) &&
      (duplicate.userId !== review.userId ||
        duplicate.state !== review.state ||
        duplicate.submittedAt !== review.submittedAt ||
        duplicate.commitId !== review.commitId)
    )
      return { signals, approval: 'unknown' };
    ids.set(review.id, review);
  }
  for (const review of ids.values()) {
    if (review.commitId !== pull.headSha || review.state === 'COMMENTED' || review.state === 'PENDING')
      continue;
    if (
      !Number.isSafeInteger(review.id) ||
      review.id < 1 ||
      !review.submittedAt ||
      !Number.isFinite(Date.parse(review.submittedAt)) ||
      !['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED'].includes(review.state)
    )
      return { signals, approval: 'unknown' };
    if (!Number.isSafeInteger(review.userId) || review.userId === null || review.userId < 1) {
      if (review.state === 'CHANGES_REQUESTED') unknownChanges = true;
      if (review.state === 'DISMISSED') unknownDismissal = true;
      continue;
    }
    const previous = latest.get(review.userId);
    const at = Date.parse(review.submittedAt);
    const before = previous ? Date.parse(previous.submittedAt!) : -Infinity;
    if (!previous || at > before || (at === before && review.id > previous.id))
      latest.set(review.userId, review);
  }
  if (unknownChanges || [...latest.values()].some((review) => review.state === 'CHANGES_REQUESTED'))
    return { signals, approval: 'blocked' };
  if (unknownDismissal) return { signals, approval: 'unknown' };
  if ([...latest.values()].some((review) => review.state === 'APPROVED')) {
    signals.push('approved');
    return { signals, approval: 'approved' };
  }
  return { signals, approval: 'none' };
}
