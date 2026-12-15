// Statistics for time-cli-command.mjs's report.
//
// Each iteration runs every cell once, so the difference d_i = on_i − off_i
// of one iteration shares that moment's machine load. What telemetry adds is
// median(d), reported with an interval for that median so a noisy job shows
// how much the number can move.

// Nearest-rank percentile.
export function percentile(values, p) {
  if (values.length === 0) return Number.NaN
  const sorted = [...values].sort((a, b) => a - b)
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length))
  return sorted[rank - 1]
}

// With an even count, the mean of the two middle values.
export function median(values) {
  if (values.length === 0) return Number.NaN
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

export function standardDeviation(values) {
  if (values.length < 2) return Number.NaN
  const mean = values.reduce((sum, v) => sum + v, 0) / values.length
  return Math.sqrt(values.reduce((sum, v) => sum + ((v - mean) ** 2), 0) / (values.length - 1))
}

export function pairedDeltas(a, b) {
  if (a.length !== b.length) throw new Error(`Paired timings differ in length: ${a.length} and ${b.length}`)
  return a.map((ms, i) => ms - b[i])
}

// P(X ≤ k) for X ~ Binomial(n, 1/2).
function binomialHalfCdf(n, k) {
  let term = 0.5 ** n
  let sum = term
  for (let i = 1; i <= k; i++) {
    term = (term * (n - i + 1)) / i
    sum += term
  }

  return sum
}

// A distribution-free interval for the median: the k-th smallest and k-th
// largest values, with the largest k that still covers the median with at
// least `confidence` (each value is above or below the median with
// probability 1/2). With 10 values it's the 2nd to 9th (97.9%); with 15, the
// 4th to 12th (96.5%). With fewer than 6 values no k reaches 95%, so it's the
// whole range and `confidence` says what that covers.
//
// The coverage assumes the values are independent. Timings in CI aren't
// quite: a slow stretch on the runner, such as Defender scanning, can span
// several iterations. Real coverage can then be lower, so the report calls
// the figure nominal.
export function medianInterval(values, {confidence = 0.95} = {}) {
  const n = values.length
  if (n === 0) return {confidence: Number.NaN, lower: Number.NaN, upper: Number.NaN}
  const sorted = [...values].sort((a, b) => a - b)
  let k = 1
  while (k < n / 2 && 1 - (2 * binomialHalfCdf(n, k)) >= confidence) k++
  return {confidence: 1 - (2 * binomialHalfCdf(n, k - 1)), lower: sorted[k - 1], upper: sorted[n - k]}
}

// What telemetry adds: the median of the paired differences, an interval for
// it, and the differences' standard deviation.
export function pairedSummary(on, off) {
  const deltas = pairedDeltas(on, off)
  return {
    deltaSd: standardDeviation(deltas),
    interval: medianInterval(deltas),
    medianDelta: median(deltas),
  }
}
