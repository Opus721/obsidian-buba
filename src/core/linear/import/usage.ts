import type { PreparedLinearObject } from './types.ts';

const id = (value: unknown): string => {
  if (typeof value === 'string') return value;
  const identity = value && typeof value === 'object' ? (value as Record<string, unknown>).id : undefined;
  return typeof identity === 'string' ? identity : '';
};

/** Actual assignments and historical foreign keys supplement inherited team connections. */
export function linearSourceUsage(sources: readonly PreparedLinearObject[]): {
  states: Map<string, Set<string>>;
  labels: Map<string, Set<string>>;
} {
  const states = new Map<string, Set<string>>();
  const labels = new Map<string, Set<string>>();
  const issues = new Map(
    sources.filter((source) => source.type === 'Issue').map((source) => [source.id, source]),
  );
  const labelObjects = new Map(
    sources.filter((source) => source.type === 'IssueLabel').map((source) => [source.id, source]),
  );
  const add = (map: Map<string, Set<string>>, team: string, value: string) => {
    if (!team || !value) return;
    const set = map.get(team) ?? new Set<string>();
    set.add(value);
    map.set(team, set);
  };
  for (const issue of issues.values()) {
    const team = id(issue.node.team);
    add(states, team, id(issue.node.state));
    for (const label of Array.isArray(issue.node.labelIds) ? issue.node.labelIds : [])
      if (typeof label === 'string') add(labels, team, label);
  }
  for (const source of sources) {
    if (source.type === 'IssueLabel')
      for (const parent of source.parents) {
        const issue = parent.type === 'Issue' ? issues.get(parent.id) : undefined;
        if (issue) add(labels, id(issue.node.team), source.id);
      }
    if (source.type === 'IssueHistory' || source.type === 'IssueStateSpan') {
      const owner = id(source.node.issue) || source.parents.find((parent) => parent.type === 'Issue')?.id;
      const issue = owner ? issues.get(owner) : undefined;
      if (!issue) continue;
      const team = id(issue.node.team);
      for (const state of source.type === 'IssueStateSpan'
        ? [source.node.state ?? source.node.stateId]
        : [source.node.fromState ?? source.node.fromStateId, source.node.toState ?? source.node.toStateId])
        add(states, team, id(state));
    }
  }
  for (const values of labels.values())
    for (const value of [...values]) {
      let parent = id(labelObjects.get(value)?.node.parent);
      const seen = new Set<string>();
      while (parent && !seen.has(parent)) {
        seen.add(parent);
        values.add(parent);
        parent = id(labelObjects.get(parent)?.node.parent);
      }
    }
  return { states, labels };
}
