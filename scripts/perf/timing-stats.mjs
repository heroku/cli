// Statistics for time-cli-command.mjs's report.
//
// Each iteration times the command once with telemetry on and once with it
// off, so the difference d_i = on_i − off_i of one iteration shares that
// moment's machine load. What telemetry adds is median(d), reported with a
// bootstrap 95% interval so a noisy job shows how much the number can move.

// Nearest-rank percentile.
export function percentile(values, p) {
  if (values.length === 0) return Number.NaN
  const sorted = [...values].sort((a, b) => a - b)
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length))
  return sorted[rank - 1]
}

export function median(values) {
  return percentile(values, 50)
}

export function standardDeviation(values) {
  if (values.length < 2) return Number.NaN
  const mean = values.reduce((sum, v) => sum + v, 0) / values.length
  return Math.sqrt(values.reduce((sum, v) => sum + ((v - mean) ** 2), 0) / (values.length - 1))
}

// A small seeded generator (Park-Miller), so a test, or a rerun from the
// JSON output, gets the same interval. state * 48271 stays below 2^53, so the
// arithmetic is exact.
export function seededRandom(seed) {
  const modulus = 2_147_483_647
  let state = Math.abs(Math.trunc(seed)) % modulus || 1
  return () => {
    state = (state * 48_271) % modulus
    return (state - 1) / (modulus - 1)
  }
}

export function pairedDeltas(on, off) {
  if (on.length !== off.length) throw new Error(`Paired timings differ in length: ${on.length} on, ${off.length} off`)
  return on.map((ms, i) => ms - off[i])
}

// Percentile bootstrap interval of the median.
export function bootstrapMedianInterval(values, {confidence = 0.95, random = Math.random, resamples = 5000} = {}) {
  if (values.length === 0) return {lower: Number.NaN, upper: Number.NaN}
  const medians = Array.from({length: resamples})
  const sample = Array.from({length: values.length})
  for (let r = 0; r < resamples; r++) {
    for (let i = 0; i < values.length; i++) sample[i] = values[Math.floor(random() * values.length)]
    medians[r] = median(sample)
  }

  medians.sort((a, b) => a - b)
  const tail = (1 - confidence) / 2
  const at = q => medians[Math.min(resamples - 1, Math.max(0, Math.floor(q * resamples)))]
  return {lower: at(tail), upper: at(1 - tail)}
}

// What telemetry adds: the median of the paired differences, a 95% interval
// for it, and the differences' standard deviation. The seed is fixed, so the
// same timings always give the same interval.
export function pairedSummary(on, off, {resamples = 5000, seed = 1} = {}) {
  const deltas = pairedDeltas(on, off)
  return {
    deltaSd: standardDeviation(deltas),
    interval: bootstrapMedianInterval(deltas, {random: seededRandom(seed), resamples}),
    medianDelta: median(deltas),
  }
}
