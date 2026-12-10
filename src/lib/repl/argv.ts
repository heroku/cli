// cspell:ignore avalue
import * as shellQuote from 'shell-quote'

/**
 * Splits a REPL line into words with shell quoting rules, and returns them to be passed to oclif
 * unchanged, so `--`, numeric and empty values, repeated flags and short flags reach it as typed.
 *
 * Unquoted shell syntax is refused rather than changed. The REPL doesn't run a shell, so a glob
 * (`web.*`), operator (`|`, `;`), comment (`#`) or variable (`$X`) can't do what it would in one,
 * and shell-quote would otherwise drop it or expand it to "": `ps:restart web.*` would restart
 * every dyno. Inside single quotes all of these are literal.
 *
 * @param {string} input the line typed at the prompt
 * @returns {string[]} the command name followed by its arguments
 * @throws {Error} if the line has unquoted shell syntax or a malformed `${`
 */
export function parseLine(input: string): string[] {
  // Returning an object for a variable makes shell-quote emit it as a token instead of expanding
  // it. A `$` with no name after it, as in `5$`, stays literal.
  const tokens = shellQuote.parse(input, key => (key === '' ? undefined : {variable: key}))
  return tokens.map(token => {
    if (typeof token === 'string') {
      return token
    }

    let syntax: string
    if ('variable' in token) {
      syntax = `"$${token.variable}" is a variable`
    } else if ('comment' in token) {
      syntax = '"#" starts a comment'
    } else if (token.op === 'glob') {
      syntax = `"${token.pattern}" is a glob`
    } else {
      syntax = `"${token.op}" is an operator`
    }

    throw new Error(`The REPL does not run shell syntax: ${syntax}. Put the value in single quotes to pass it as typed.`)
  })
}

/** The parts of an oclif flag definition that decide how argv is read. */
type FlagDefinition = {
  aliases?: string[]
  allowNo?: boolean
  char?: string
  charAliases?: string[]
  multiple?: boolean
  multipleNonGreedy?: boolean
  type?: string
}

/** What `scanArgs` found in argv. */
export type ScannedArgs = {
  /** The positionals. */
  args: string[]
  /** The index of the `--` that ends the flags, or argv's length if there is none. */
  end: number
  /** The flags passed, in order. A flag the command doesn't define is listed as typed, without dashes. */
  flags: string[]
  /** The option flag that would take a word added at the end: one still waiting for its value, or a greedy `multiple` flag. */
  pending?: string
  /** The last value given to each option flag the command defines. */
  values: Record<string, string>
}

/**
 * Reads argv the way oclif's parser does, to find which flags it passes. Flags are resolved to
 * their names through aliases, characters (including bundled ones such as `-ta`) and `--no-`.
 * The word after an option flag is read as its value. oclif does the same, except that it reports
 * a missing value when that word is one of the command's flags (`--description -a`), so such a
 * line never runs.
 *
 * @param {string[]} argv the arguments after the command name
 * @param {Record<string, FlagDefinition>} flags the command's flag definitions
 * @returns {ScannedArgs} the positionals, flags and flag values found
 */
export function scanArgs(argv: string[], flags: Record<string, FlagDefinition>): ScannedArgs {
  const byName = (name: string): string | undefined => {
    if (Object.hasOwn(flags, name)) {
      return name
    }

    // oclif reads both kinds of alias after `--`, so `--R` is the same as `-R`.
    const aliased = Object.keys(flags).find(key => flags[key].aliases?.includes(name) || flags[key].charAliases?.includes(name))
    if (aliased || !name.startsWith('no-')) {
      return aliased
    }

    const negated = byName(name.slice(3))
    return negated && flags[negated].type === 'boolean' && flags[negated].allowNo ? negated : undefined
  }

  const byChar = (char: string): string | undefined => Object.keys(flags)
    .find(key => flags[key].char === char || flags[key].charAliases?.includes(char))

  const found: string[] = []
  const args: string[] = []
  const values: Record<string, string> = {}
  // oclif gives every later non-flag word to a greedy `multiple` flag, until another option flag.
  let greedy: string | undefined
  // An option flag that is the last word, still waiting for its value.
  let waiting: string | undefined
  // Reads an option flag's value from the rest of its word, or else from the next word, and
  // returns the index of the last word read.
  const readValue = (key: string, rest: string | undefined, i: number): number => {
    if (rest !== undefined) {
      values[key] = rest
      return i
    }

    if (i + 1 === argv.length) {
      waiting = key
    } else {
      values[key] = argv[i + 1]
    }

    return i + 1
  }

  const readsValue = (key: string | undefined): key is string => {
    if (key === undefined || flags[key].type !== 'option') {
      return false
    }

    greedy = flags[key].multiple && !flags[key].multipleNonGreedy ? key : undefined
    return true
  }

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--') {
      args.push(...argv.slice(i + 1))
      return {
        args, end: i, flags: found, values,
      }
    }

    if (arg.startsWith('--')) {
      const equals = arg.indexOf('=')
      const name = arg.slice(2, equals === -1 ? undefined : equals)
      const key = byName(name)
      found.push(key ?? name)
      if (readsValue(key)) {
        i = readValue(key, equals === -1 ? undefined : arg.slice(equals + 1), i)
      }
    } else if (arg.startsWith('-') && arg !== '-' && !(byChar(arg[1]) === undefined && /^-\d/.test(arg))) {
      // Short flags can be bundled: booleans first, then at most one flag that takes a value,
      // which is the rest of the word (`-avalue`, `-a=value`) or the next word.
      for (let j = 1; j < arg.length; j++) {
        const key = byChar(arg[j])
        found.push(key ?? arg[j])
        if (key === undefined) {
          break
        }

        if (readsValue(key)) {
          const rest = arg.slice(j + 1)
          i = readValue(key, rest === '' ? undefined : rest.replace(/^=/, ''), i)
          break
        }
      }
    } else if (!greedy) {
      args.push(arg)
    }
  }

  const pending = waiting ?? greedy
  return {
    args, end: argv.length, flags: found, values, ...(pending === undefined ? {} : {pending}),
  }
}
