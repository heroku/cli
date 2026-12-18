import ansis from 'ansis'
import {expect} from 'chai'

import {
  isShellName, parse, quote, shellNameWarning,
} from '../../../../src/lib/config/quote.js'

describe('quote', function () {
  for (const [a, b] of [
    ['abc', 'abc'],
    ['ab$c', "'ab$c'"],
    ['a\'bc', '"a\'bc"'],
    ['a\nb\nc', String.raw`"a\nb\nc"`],
    [String.raw`foo\nb:ar\bz`, String.raw`'foo\nb:ar\bz'`],
    ["it's!", '"it\'s!"'],
    ["it's $HOME `x` \"q\"", String.raw`"it's \$HOME \`x\` \"q\""`],
    [String.raw`it's \n`, String.raw`"it's \\n"`],
  ]) {
    it(`${a}===${b}`, function () {
      expect(quote(a)).to.eq(b)
    })
  }

  for (const s of [
    'abc',
    'ab$c',
    'a\'bc',
    'a\nb\nc',
    String.raw`foo\nb:ar\bz`,
    JSON.stringify({private_key: '-----BEGIN PRIVATE KEY-----\nMIIE\n-----END PRIVATE KEY-----\n', type: 'service_account'}, null, 2),
    'line1\n' + String.raw`a\nb`,
    'line1\n' + String.raw`a\\nb`,
    'line1\n' + String.raw`C:\new\temp`,
    'line1\n' + String.raw`"$` + '`' + String.raw`!\ y`,
    'line1\ny\\',
    "it's!",
    "it's $HOME `x` \"q\"",
    String.raw`it's \n`,
    String.raw`it's \\`,
    "it's\nmulti\\nline",
  ]) {
    it(`parses "${s}"`, function () {
      expect(parse(quote(s))).to.eq(s)
    })
  }
})

describe('parse', function () {
  it('reads back any mix of the characters quote escapes as it was', function () {
    const characters = ['a', 'n', ' ', '\n', '\\', '"', "'", '$', '`', '!', '#', '{', '}', '=']
    let seed = 1
    const random = (n: number) => {
      seed = (seed * 48_271) % 2_147_483_647
      return seed % n
    }

    for (let i = 0; i < 5000; i++) {
      const s = Array.from({length: 1 + random(12)}, () => characters[random(characters.length)]).join('')
      expect(parse(quote(s)), JSON.stringify(s)).to.eq(s)
    }
  })

  it('parses double-quoted strings with newlines', function () {
    expect(parse(String.raw`"hello\nworld"`)).to.eq('hello\nworld')
  })

  it('parses double-quoted strings with escaped characters', function () {
    expect(parse(String.raw`"hello\"world"`)).to.eq('hello"world')
  })

  it('keeps a backslash before ! in double-quoted strings, as a POSIX shell does', function () {
    expect(parse(String.raw`"it's a\!b"`)).to.eq(String.raw`it's a\!b`)
  })

  it('keeps backslashes in single-quoted strings, as a POSIX shell does', function () {
    expect(parse(String.raw`'hello\world'`)).to.eq(String.raw`hello\world`)
    expect(parse(String.raw`'hello\\world'`)).to.eq(String.raw`hello\\world`)
    expect(parse(String.raw`'foo\nbar'`)).to.eq(String.raw`foo\nbar`)
  })

  it('keeps a $ as written, as dotenv does, since there are no variables to expand', function () {
    for (const [a, b] of [
      ['"cost $5"', 'cost $5'],
      ["\"it's $HOME\"", "it's $HOME"],
      ['$BAR', '$BAR'],
      ['a$b', 'a$b'],
      // eslint-disable-next-line no-template-curly-in-string
      ['"${x}y"', '${x}y'],
      ['"$"', '$'],
      [String.raw`"a\$b"`, 'a$b'],
      [String.raw`"a\\$b"`, String.raw`a\$b`],
      ["'cost $5'", 'cost $5'],
      ["a'$b'", 'a$b'],
      ['"a"\'$b\'"$c"', 'a$b$c'],
      ['"it\'s $x \'y\'"', "it's $x 'y'"],
    ]) {
      expect(parse(a), a).to.eq(b)
    }
  })

  it('parses empty strings', function () {
    expect(parse('')).to.eq('')
  })

  it('parses simple unquoted strings', function () {
    expect(parse('hello')).to.eq('hello')
  })

  it('throws error for multiple tokens', function () {
    expect(() => parse('hello world')).to.throw('Invalid token: hello world')
  })

  it('throws error for operator tokens', function () {
    expect(() => parse('&&')).to.throw('Invalid token: &&')
  })
})

describe('isShellName', function () {
  for (const name of ['FOO', '_FOO', 'foo_bar1', 'A']) {
    it(`accepts ${name}`, function () {
      expect(isShellName(name)).to.equal(true)
    })
  }

  for (const name of ['FOO-BAR', 'FOO.BAR', 'FOO:BAR', 'FOO[0]', '1FOO', '']) {
    it(`rejects ${JSON.stringify(name)}`, function () {
      expect(isShellName(name)).to.equal(false)
    })
  }
})

describe('shellNameWarning', function () {
  it('is undefined when every name is a shell name', function () {
    expect(shellNameWarning(['FOO', 'BAR'])).to.equal(undefined)
  })

  it('names one invalid name', function () {
    expect(ansis.strip(shellNameWarning(['FOO', 'MY-VAR'])!)).to.equal("MY-VAR isn't a valid shell variable name. Use this output as a .env file. Don't load it into a shell with eval or source.")
  })

  it('names several invalid names', function () {
    expect(ansis.strip(shellNameWarning(['a.b', 'FOO', '1X'])!)).to.equal("a.b, 1X aren't valid shell variable names. Use this output as a .env file. Don't load it into a shell with eval or source.")
  })
})
