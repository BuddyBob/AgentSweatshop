/** Reads one string field out of JSON that is still being written, so speech can appear word by word. */
export function partialField(json: string, field: string): string | null {
  const m = new RegExp(`(?<!\\\\)"${field}"\\s*:\\s*"`).exec(json);
  if (!m) return null;
  let raw = '';
  for (let i = m.index + m[0].length; i < json.length; i++) {
    const c = json[i]!;
    if (c === '"') break;
    if (c === '\\') {
      const len = json[i + 1] === 'u' ? 6 : 2;
      if (i + len > json.length) break; // escape not complete yet
      raw += json.slice(i, i + len); i += len - 1;
    } else raw += c;
  }
  try { return JSON.parse(`"${raw}"`); } catch { return null; }
}
