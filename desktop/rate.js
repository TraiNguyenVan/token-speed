export function rateAt(samples, now, windowMs, minSpanMs, charsPerToken, maxTps = 5000) {
  const cutoff = now - windowMs
  const active = samples.filter(sample => sample.at >= cutoff)
  const chars = active.reduce((sum, sample) => sum + sample.chars, 0)
  if (!chars || !active.length || !(charsPerToken > 0)) return 0
  const span = Math.max(minSpanMs, now - Math.max(cutoff, active[0].at))
  const rate = chars * 1000 / span / charsPerToken
  return Number.isFinite(rate) ? Math.min(maxTps, Math.max(0, rate)) : 0
}
