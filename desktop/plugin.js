/**
 * Token Speed — live decode rate in the Hermes Desktop status bar.
 * Adapted from the Hermes Marketplace token-speed plugin approach.
 * Plain ESM, loaded uncompiled; UI is jsx() calls, not JSX syntax.
 */
import { atom, Codicon, cn, host, useValue } from '@hermes/plugin-sdk'
import { jsx, jsxs } from 'react/jsx-runtime'

function calculateRate(samples, now, windowMs, minSpanMs, charsPerToken, maxTps = 5000) {
  const cutoff = now - windowMs
  const active = samples.filter(sample => sample.at >= cutoff)
  const chars = active.reduce((sum, sample) => sum + sample.chars, 0)
  if (!chars || !active.length || !(charsPerToken > 0)) return 0
  const span = Math.max(minSpanMs, now - Math.max(cutoff, active[0].at))
  const rate = chars * 1000 / span / charsPerToken
  return Number.isFinite(rate) ? Math.min(maxTps, Math.max(0, rate)) : 0
}

const ID = 'token-speed'
const WINDOW_MS = 2000
const TICK_MS = 250
const MIN_SPAN_MS = 400
const MAX_SAMPLES = 4000
const MAX_TPS = 5000

// Reactive display state and bounded renderer-only measurements.
const $speed = atom(0)
const $active = atom(false)
let samples = []
let pausedAt = null
let lastActivity = 0
let activeSession = null
let lastUsageKey = ''
let charsPerToken = 3.2
let pendingChars = 0
let previousOutput = null

function resetTurn() {
  samples = []
  pausedAt = null
  lastActivity = 0
  $speed.set(0)
  $active.set(false)
}

function addText(text, at) {
  if (typeof text !== 'string' || !text.length) return
  samples.push({ at, chars: text.length })
  pendingChars += text.length
  lastActivity = at
  if (samples.length > MAX_SAMPLES) samples.splice(0, samples.length - MAX_SAMPLES)
}

function rateAt(now) {
  const cutoff = now - WINDOW_MS
  while (samples.length && samples[0].at < cutoff) samples.shift()
  return calculateRate(samples, now, WINDOW_MS, MIN_SPAN_MS, charsPerToken, MAX_TPS)
}

function onUsage(usage) {
  if (!usage || !Number.isFinite(usage.output)) return
  const key = `${usage.calls ?? ''}:${usage.output}:${usage.input ?? ''}`
  if (key === lastUsageKey) return
  lastUsageKey = key
  if (previousOutput !== null && usage.output > previousOutput && pendingChars > 24) {
    const observed = pendingChars / (usage.output - previousOutput)
    if (observed > 0.7 && observed < 12) charsPerToken = charsPerToken * 0.65 + observed * 0.35
  }
  previousOutput = usage.output
  pendingChars = 0
}

function Chip() {
  const speed = useValue($speed)
  const active = useValue($active)
  const value = speed >= 100 ? Math.round(speed) : speed.toFixed(1)
  return jsx('span', {
    className: cn('inline-flex h-full items-center gap-1 px-1.5 text-[0.6875rem] tabular-nums', active ? 'text-(--ui-text-secondary)' : 'text-(--ui-text-tertiary)'),
    title: 'Live decode speed estimate; calibrated from session usage when available',
    children: jsxs('span', { className: 'inline-flex items-center gap-1', children: [
      jsx(Codicon, { className: active ? 'text-primary' : '', name: 'zap', size: '0.6875rem' }),
      `${value} t/s`
    ] })
  })
}

export default {
  id: ID,
  name: 'Token Speed',
  register(ctx) {
    const watch = (type, fn) => {
      const dispose = ctx.onEvent(type, fn)
      if (typeof dispose === 'function') ctx.onDispose(dispose)
    }
    ctx.onDispose(() => {
      resetTurn()
      activeSession = null
      lastUsageKey = ''
      previousOutput = null
      pendingChars = 0
      charsPerToken = 3.2
    })

    watch('message.start', event => {
      const focused = host.state.focusedSessionId.get()
      activeSession = event?.session_id || focused || null
      lastUsageKey = ''
      previousOutput = null
      pendingChars = 0
      resetTurn()
    })
    watch('message.delta', event => {
      const sid = event?.session_id
      const focused = host.state.focusedSessionId.get()
      if (sid && focused && sid !== focused) return
      if (activeSession && sid && sid !== activeSession) return
      addText(event?.payload?.text, Date.now())
      $active.set(true)
    })
    // reasoning.delta is intentionally ignored: it is not user-visible output text.
    watch('tool.start', () => { if (pausedAt === null) pausedAt = Date.now() })
    watch('tool.generating', () => { if (pausedAt === null) pausedAt = Date.now() })
    watch('tool.complete', () => { pausedAt = null })
    watch('message.complete', () => {
      activeSession = null
      pausedAt = null
      $active.set(false)
      $speed.set(0)
    })
    watch('message.error', () => resetTurn())

    ctx.setInterval(() => {
      const usage = host.state.focusedUsage.get()
      if (usage) onUsage(usage)
      const now = Date.now()
      const stale = !lastActivity || now - lastActivity > WINDOW_MS + TICK_MS
      if (pausedAt !== null || stale) {
        $speed.set(0)
        $active.set(false)
      } else {
        $speed.set(rateAt(now))
        $active.set(true)
      }
    }, TICK_MS)

    ctx.register({ id: 'chip', area: 'statusBar.right', order: 118, render: () => jsx(Chip, {}) })
  }
}
