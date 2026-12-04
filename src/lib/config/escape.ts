// C0 controls except tab and newline, DEL, and C1 controls; the Unicode bidirectional marks,
// overrides and isolates; zero-width characters and the line and paragraph separators; and the
// invisible tag characters.
// eslint-disable-next-line no-control-regex
const UNSAFE = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u061C\u200B-\u200F\u2028-\u202E\u2060\u2066-\u2069\uFEFF\u{E0000}-\u{E007F}]/gu

function codePoint(c: string): string {
  const hex = c.codePointAt(0)!.toString(16)
  return hex.length > 4 ? String.raw`\u{${hex}}` : String.raw`\u` + hex.padStart(4, '0')
}

/**
 * `s` with the characters that can change how a terminal shows text, or hide text, written as
 * `\uXXXX` (or `\u{XXXXX}` above U+FFFF). A config var printed for a person can't then move the
 * cursor, clear the screen, recolor what follows, reorder the characters around it, or carry
 * characters that don't show. Tabs and newlines are left alone.
 *
 * Use it only on output meant for a person. Output a script reads (`config:get`, `--shell`, `--json`)
 * has to keep the value exactly as it is.
 */
export function escapeControlCharacters(s: string): string {
  return s.replaceAll(UNSAFE, c => codePoint(c))
}
