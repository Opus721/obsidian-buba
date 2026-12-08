/** An Obsidian-compatible fenced block even when a diagram label contains backticks. */
export function mermaidMarkdown(source: string): string {
  let length = 3;
  for (const run of source.matchAll(/`+/g)) length = Math.max(length, run[0].length + 1);
  const fence = '`'.repeat(length);
  return fence + 'mermaid\n' + source + '\n' + fence;
}
