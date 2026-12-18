import {expect} from 'chai'

import {
  median, medianInterval, pairedDeltas, pairedSummary, percentile,
} from '../../../../scripts/perf/timing-stats.mjs'

// 15 paired runs: off runs around offMs, on runs offMs + deltas[i].
function runs(offMs: number, deltas: number[]) {
  const off = deltas.map((_, i) => offMs + ((i % 5) * 10))
  return {off, on: off.map((ms, i) => ms + deltas[i])}
}

const onOff = ({off, on}: {off: number[], on: number[]}): [number[], number[]] => [on, off]

// 15 values from center − width to center + width, in a scrambled order.
const spread = (center: number, width: number) => Array.from({length: 15}, (_, i) => center + ((((i * 7) % 15) - 7) * (width / 7)))

const intervalWidth = ({lower, upper}: {lower: number, upper: number}) => upper - lower

describe('timing stats', function () {
  describe('percentile and median', function () {
    it('uses the nearest rank for percentiles', function () {
      expect(percentile([5, 1, 4, 2, 3], 50)).to.equal(3)
      expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 90)).to.equal(9)
    })

    it('averages the two middle values for an even count', function () {
      expect(median([5, 1, 4, 2, 3])).to.equal(3)
      expect(median([4, 1, 3, 2])).to.equal(2.5)
      expect(median([80, 10, 40, 90, 20, 30, 70, 60, 100, 50])).to.equal(55)
      expect(median([])).to.be.NaN
    })
  })

  describe('pairedDeltas', function () {
    it('subtracts each off run from the on run of the same iteration', function () {
      expect(pairedDeltas([110, 250, 300], [100, 200, 280])).to.deep.equal([10, 50, 20])
    })

    it('rejects unpaired runs', function () {
      expect(() => pairedDeltas([1, 2], [1])).to.throw(/differ in length/)
    })
  })

  describe('medianInterval', function () {
    it('uses the order statistics that cover the median with at least 95%', function () {
      const ten = medianInterval([10, 1, 9, 2, 8, 3, 7, 4, 6, 5])
      expect(ten).to.include({lower: 2, upper: 9})
      expect(ten.confidence).to.be.closeTo(0.979, 0.001)

      const fifteen = medianInterval(spread(500, 70))
      expect(fifteen).to.include({lower: 460, upper: 540})
      expect(fifteen.confidence).to.be.closeTo(0.965, 0.001)
    })

    it('says what the whole range covers when there are too few values for 95%', function () {
      const five = medianInterval([3, 1, 2, 5, 4])
      expect(five).to.include({lower: 1, upper: 5})
      expect(five.confidence).to.be.closeTo(0.9375, 0.0001)
    })

    it('is a single point for identical values and empty for no values', function () {
      expect(medianInterval([7, 7, 7, 7, 7, 7])).to.include({lower: 7, upper: 7})
      expect(medianInterval([]).lower).to.be.NaN
    })

    it('is wider for noisier values', function () {
      expect(intervalWidth(medianInterval(spread(500, 200)))).to.be.greaterThan(intervalWidth(medianInterval(spread(500, 10))))
    })
  })

  describe('pairedSummary', function () {
    it('reports the median paired difference with an interval around it', function () {
      // Windows 11.15.0: telemetry adds about 720 ms.
      const {deltaSd, interval, medianDelta} = pairedSummary(...onOff(runs(1300, spread(720, 40))))
      expect(medianDelta).to.equal(720)
      expect(interval.lower).to.be.within(680, 720)
      expect(interval.upper).to.be.within(720, 760)
      expect(deltaSd).to.be.within(20, 40)
    })

    it('pairs each on run with the off run of the same iteration', function () {
      // The off runs drift upward; the paired differences are all 100 ms.
      const off = [1000, 1200, 1400, 1600, 1800]
      const on = off.map(ms => ms + 100)
      const summary = pairedSummary(on, off)
      expect(summary).to.include({deltaSd: 0, medianDelta: 100})
      expect(summary.interval).to.include({lower: 100, upper: 100})
    })
  })
})
