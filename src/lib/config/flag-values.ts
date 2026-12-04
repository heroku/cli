/**
 * The first of the boolean flags `names` given a value (`--json=true`), or undefined. On commands
 * that take any number of KEY arguments (`strict = false`), oclif reads `--json=true` as `--json`
 * followed by a `true` argument: `config:unset FOO --json=true` would also unset a var named `true`,
 * and JSON output would stay off, because oclif only switches it on for a bare `--json`. Tokens
 * after `--` are arguments, not flags.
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
