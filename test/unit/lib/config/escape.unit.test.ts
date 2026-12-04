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
    ['unicode é ✓', 'unicode é ✓'],
  ]) {
    it(`escapes ${JSON.stringify(input)}`, function () {
      expect(escapeControlCharacters(input)).to.equal(expected)
    })
  }
})
