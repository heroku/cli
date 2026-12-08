import shell from 'shell-quote'

/**
 * `s` quoted for one `KEY=value` line of a `.env` file, as `config --shell` prints it and
 * `config:edit` writes it. A value with shell syntax in it is single-quoted, unless it has a `'` or
 * a newline: then it's double-quoted, with `"`, `\`, `$` and `` ` `` escaped as a POSIX shell
 * expects. Newlines are written as `\n`, so the value stays on one line: `.env` loaders such as
 * dotenv read that back as a newline, and {@link parse} does too, but a shell doesn't.
 */
export function quote(s: string): string {
  // eslint-disable-next-line no-useless-escape
  if (/["\s#!$&'()*,:;<=>?@\[\\\]^`{|}]/.test(s)) {
    if (/['\n]/.test(s)) return '"'
      + s
        .replaceAll(/(["\\$`])/g, String.raw`\$1`)
        .replaceAll('\n', String.raw`\n`)
      + '"'
    return "'" + s + "'"
  }

  return s
}

/**
 * The value a `.env`-style value reads as: the inverse of {@link quote}, and lenient about values
 * typed by hand in `config:edit`. In a double-quoted value, `\n` is a newline, and `"`, `\`, `$`
 * and `` ` `` can be escaped with a backslash. Each backslash
 * escape is read as a pair, so the `\\n` that {@link quote} writes for a backslash followed by
 * `n` stays a backslash followed by `n`. Single-quoted values are literal, as in a POSIX shell. A `$`
 * is kept as written, as dotenv does: there are no variables to expand, so `"cost $5"` reads as
 * `cost $5`.
 */
export function parse(a: string): string {
  if (a.startsWith('"')) {
    // shell-quote leaves \` as written, so it's read here with \n.
    a = a.replaceAll(/\\[\s\S]/g, escape => ({'\\`': '`', [String.raw`\n`]: '\n'}[escape] ?? escape))
  }

  // shell-quote reads a $ outside single quotes as a variable, and expands it to nothing, so escape each
  // one. Single-quoted parts and backslash escapes are matched first, so they're left as written.
  a = a.replaceAll(/'[^']*'?|"(?:[^"\\]|\\[\s\S])*"?|\\[\s\S]|\$/g, token => {
    if (token === '$') return String.raw`\$`
    if (token.startsWith('"')) return token.replaceAll(/\\[\s\S]|\$/g, t => (t === '$' ? String.raw`\$` : t))
    return token
  })

  const parsed = shell.parse(a)
  if (parsed.length > 1) throw new Error(`Invalid token: ${a}`)
  if (parsed.length === 0) return ''
  const result = parsed[0]
  if (typeof result !== 'string') throw new Error(`Invalid token: ${a}`)
  return result
}
