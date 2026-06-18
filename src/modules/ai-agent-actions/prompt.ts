/**
 * Prompt template rendering. Templates use `{{path.to.value}}` placeholders that
 * are filled ONLY from the explicitly-provided input variables (AGENTS.md §9.1).
 *
 * Injected values are serialized as JSON data. This is deliberate: retrieved
 * documents, form text, and user input are rendered as *data*, never spliced in
 * as instructions, which is the structural defense against prompt injection
 * (AGENTS.md §9.2, §10.1). Unknown placeholders render as an empty string rather
 * than leaking the raw template.
 */
export function renderTemplate(
  template: string,
  variables: Record<string, unknown>,
): string {
  return template.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_match, path: string) => {
    const value = readPath(variables, path);
    if (value === undefined) return '';
    if (typeof value === 'string') return value;
    return JSON.stringify(value);
  });
}

function readPath(source: Record<string, unknown>, path: string): unknown {
  let current: unknown = source;
  for (const key of path.split('.')) {
    if (current === null || typeof current !== 'object') return undefined;
    if (!Object.prototype.hasOwnProperty.call(current, key)) return undefined;
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}
