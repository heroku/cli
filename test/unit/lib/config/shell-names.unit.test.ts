import ansis from 'ansis'
import {expect} from 'chai'

import {isShellName, shellNameWarning} from '../../../../src/lib/config/quote.js'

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
    expect(ansis.strip(shellNameWarning(['FOO', 'MY-VAR'])!)).to.equal("MY-VAR isn't a valid shell variable name. .env loaders accept it, but a shell can't set it with eval or source.")
  })

  it('names several invalid names', function () {
    expect(ansis.strip(shellNameWarning(['a.b', 'FOO', '1X'])!)).to.equal("a.b, 1X aren't valid shell variable names. .env loaders accept them, but a shell can't set them with eval or source.")
  })
})
