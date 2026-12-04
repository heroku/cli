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
 * Whether a POSIX shell can assign `name` as a variable. Config var names can also contain `-`, `.`,
 * `:`, `[` and `]`, or start with a digit. `.env` loaders accept those, but a shell can't set them.
 */
export function isShellName(name: string): boolean {
  return /^[A-Z_a-z]\w*$/.test(name)
}

/**
 * A warning for `--shell` output that includes names a shell can't assign, or undefined when every
 * name is fine. The lines are still printed, because `.env` loaders accept those names.
 */
export function shellNameWarning(names: string[]): string | undefined {
  const invalid = names.filter(name => !isShellName(name))
  if (invalid.length === 0) return undefined
  const list = invalid.map(name => color.name(name)).join(', ')
  const [notValid, it] = invalid.length === 1 ? ["isn't a valid shell variable name", 'it'] : ["aren't valid shell variable names", 'them']
  return `${list} ${notValid}. .env loaders accept ${it}, but a shell can't set ${it} with eval or source.`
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
