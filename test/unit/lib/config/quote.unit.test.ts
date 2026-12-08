import {expect} from 'chai'

import {parse, quote} from '../../../../src/lib/config/quote.js'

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
