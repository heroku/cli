import {expect} from 'chai'

import {escapeControlCharacters} from '../../../../src/lib/config/escape.js'

describe('escapeControlCharacters', function () {
  for (const [input, expected] of [
    ['plain', 'plain'],
    ['tab\there', 'tab\there'],
    ['line\nbreak', 'line\nbreak'],
    ['\u001B[2J cleared', String.raw`\u001b[2J cleared`],
    ['carriage\rreturn', String.raw`carriage\u000dreturn`],
    ['bell\u0007', String.raw`bell\u0007`],
    ['del\u007F', String.raw`del\u007f`],
    ['c1\u009B', String.raw`c1\u009b`],
    ['bidi\u202Eevil', String.raw`bidi\u202eevil`],
    ['isolate\u2066x\u2069', String.raw`isolate\u2066x\u2069`],
    ['mark\u200Ex\u200F\u061C', String.raw`mark\u200ex\u200f\u061c`],
    ['zero\u200Bwidth\u200D\u2060\uFEFF', String.raw`zero\u200bwidth\u200d\u2060\ufeff`],
    ['line\u2028para\u2029', String.raw`line\u2028para\u2029`],
    ['tag\u{E0041}\u{E007F}', String.raw`tag\u{e0041}\u{e007f}`],
    ['unicode é ✓', 'unicode é ✓'],
    ['emoji 👍', 'emoji 👍'],
  ]) {
    it(`escapes ${JSON.stringify(input)}`, function () {
      expect(escapeControlCharacters(input)).to.equal(expected)
    })
  }
})
