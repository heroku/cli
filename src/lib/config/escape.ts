// C0 controls except tab and newline, DEL, C1 controls, and the Unicode bidirectional overrides and isolates.
// eslint-disable-next-line no-control-regex
const UNSAFE = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g

/**
 * `s` with the characters that can change how a terminal shows text written as `\uXXXX`. A config
 * var printed for a person can't then move the cursor, clear the screen, recolor what follows, or
 * reorder the characters around it. Tabs and newlines are left alone.
 *
 * Use it only on output meant for a person. Output a script reads (`config:get`, `--shell`, `--json`)
 * has to keep the value exactly as it is.
 */
export function escapeControlCharacters(s: string): string {
  return s.replaceAll(UNSAFE, c => String.raw`\u` + c.codePointAt(0)!.toString(16).padStart(4, '0'))
}
