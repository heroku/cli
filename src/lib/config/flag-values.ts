/**
 * The first of the boolean flags `names` given a value (`--json=true`), or undefined. oclif reads
 * `--json=true` as `--json` followed by a `true` argument, and on a command whose argument takes
 * several values (`multiple: true`), that argument takes it: `config:unset FOO --json=true` would
 * also unset a var named `true`. JSON output would also stay off, because oclif only switches it on
 * for a bare `--json`, and the same goes for the global `--prompt`. Tokens after `--` are arguments,
 * not flags.
 */
export function booleanFlagWithValue(argv: string[], names: string[]): string | undefined {
  const end = argv.indexOf('--')
  const tokens = end === -1 ? argv : argv.slice(0, end)
  for (const token of tokens) {
    const name = names.find(name => token.startsWith(`--${name}=`))
    if (name) return name
  }

  return undefined
}
