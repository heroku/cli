import {expect} from 'chai'

import {
  bootstrapMedianInterval, median, pairedDeltas, pairedSummary, percentile, seededRandom,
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
    it('uses the nearest rank', function () {
      expect(percentile([5, 1, 4, 2, 3], 50)).to.equal(3)
      expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 90)).to.equal(9)
      expect(median([4, 1, 3, 2])).to.equal(2)
      expect(median([])).to.be.NaN
    })
  })

  describe('seededRandom', function () {
    it('repeats for a seed and stays in [0, 1)', function () {
      const a = seededRandom(42)
      const b = seededRandom(42)
      const values = Array.from({length: 1000}, () => a())
      expect(values).to.deep.equal(Array.from({length: 1000}, () => b()))
      expect(values.every(v => v >= 0 && v < 1)).to.equal(true)
      expect(new Set(values).size).to.be.greaterThan(990)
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

  describe('bootstrapMedianInterval', function () {
    it('is a single point for identical values', function () {
      expect(bootstrapMedianInterval([7, 7, 7, 7], {random: seededRandom(1)})).to.deep.equal({lower: 7, upper: 7})
    })

    it('contains the median and is the same for the same seed', function () {
      const values = spread(500, 70)
      const interval = bootstrapMedianInterval(values, {random: seededRandom(3)})
      expect(interval.lower).to.be.at.most(median(values))
      expect(interval.upper).to.be.at.least(median(values))
      expect(interval.lower).to.be.lessThan(interval.upper)
      expect(bootstrapMedianInterval(values, {random: seededRandom(3)})).to.deep.equal(interval)
    })

    it('is wider for noisier values', function () {
      const quiet = bootstrapMedianInterval(spread(500, 10), {random: seededRandom(5)})
      const noisy = bootstrapMedianInterval(spread(500, 200), {random: seededRandom(5)})
      expect(intervalWidth(noisy)).to.be.greaterThan(intervalWidth(quiet))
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
      expect(pairedSummary(on, off)).to.deep.equal({deltaSd: 0, interval: {lower: 100, upper: 100}, medianDelta: 100})
    })

    it('gives the same interval for the same runs', function () {
      const input = onOff(runs(1300, spread(250, 120)))
      expect(pairedSummary(...input).interval).to.deep.equal(pairedSummary(...input).interval)
    })
  })
})
