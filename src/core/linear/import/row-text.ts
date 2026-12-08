/** Flow JSON values are YAML 1.2 values. One property per line preserves native row stamp ordering. */
export function importedRowText(frontmatter: Record<string, unknown>, body: string): string {
  const properties = Object.entries(frontmatter)
    .map(
      ([key, value]) =>
        `${/^[A-Za-z_][\w.-]*$/.test(key) ? key : JSON.stringify(key)}: ${JSON.stringify(value)}`,
    )
    .join('\n');
  return `---\n${properties}\n---\n${body}${body && !body.endsWith('\n') ? '\n' : ''}`;
}

/** Reads this import's standard YAML subset, after the file's full digest has been independently checked. */
export function importedFrontmatter(text: string): Record<string, unknown> | null {
  if (!text.startsWith('---\n')) return null;
  const end = text.indexOf('\n---\n', 4);
  if (end < 0) return null;
  const result: Record<string, unknown> = {};
  try {
    for (const line of text.slice(4, end).split('\n')) {
      const match = /^("(?:[^"\\]|\\.)*"|[A-Za-z_][\w.-]*): (.+)$/.exec(line);
      if (!match) return null;
      const key = match[1]!.startsWith('"') ? (JSON.parse(match[1]!) as string) : match[1]!;
      if (Object.hasOwn(result, key)) return null;
      Object.defineProperty(result, key, {
        value: JSON.parse(match[2]!),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    return result;
  } catch {
    return null;
  }
}
