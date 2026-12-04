import * as color from '@heroku/heroku-cli-util/color'
import shell from 'shell-quote'

// slightly modified form of shell-quote to default to using single-quotes over backslashes
export function quote(s: string): string {
  // eslint-disable-next-line no-useless-escape
  if (/["\s#!$&'()*,:;<=>?@\[\\\]^`{|}]/.test(s)) {
    if (/['\n]/.test(s)) return '"'
      + s
        .replaceAll(/(["\\$`!])/g, String.raw`\$1`)
        .replaceAll('\n', String.raw`\n`)
      + '"'
    return "'" + s + "'"
  }

  return s
}

/**
 * Whether `name` is a valid POSIX shell variable name. Config var names can also contain `-`, `.`,
 * `:`, `[` and `]`, or start with a digit.
 */
export function isShellName(name: string): boolean {
  return /^[A-Z_a-z]\w*$/.test(name)
}

/**
 * A warning for `--shell` output that includes names that aren't valid shell variable names, or
 * undefined when every name is valid. The lines are still printed, for `.env` loaders that accept
 * those names. Evaluated by a shell, such a line can run code: bash and zsh read `A[x]=1` as an
 * array assignment and evaluate the subscript.
 */
export function shellNameWarning(names: string[]): string | undefined {
  const invalid = names.filter(name => !isShellName(name))
  if (invalid.length === 0) return undefined
  const list = invalid.map(name => color.name(name)).join(', ')
  const notValid = invalid.length === 1 ? "isn't a valid shell variable name" : "aren't valid shell variable names"
  return `${list} ${notValid}. Use this output as a .env file. Don't load it into a shell with eval or source.`
}

export function parse(a: string): string {
  if (a.startsWith('"')) {
    a = a.replaceAll(String.raw`\n`, '\n')
  } else if (a.startsWith("'")) {
    // single-quoted strings are literal in POSIX sh — no unescaping needed
  }

  const parsed = shell.parse(a)
  if (parsed.length > 1) throw new Error(`Invalid token: ${a}`)
  if (parsed.length === 0) return ''
  const result = parsed[0]
  if (typeof result !== 'string') throw new Error(`Invalid token: ${a}`)
  return result
}
