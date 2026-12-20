/**
 * The lines that fill the gap while ThielBot or the news wire catches up.
 *
 * They rotate slowly so a waiting card reads as alive rather than stuck. The
 * same list is repeated in Swift (`GoodWaitingLines` in GoodDesign.swift) so
 * the iPhone card and the web card say the same thing.
 */
export const WAITING_LINES = Object.freeze([
  'ThielBot is Thinking...',
  'Peter Thiel’s ‘soul’ is trapped and gets stubborn sometimes…',
  'Ushering in the Surveillance State...',
  'No I can’t believe how long this is taking either…',
  'Any day now…',
  'This server DID NOT kill itself…',
  'Sorry for the wait…',
])

/** How long one line stays before the next crossfades in. */
export const WAITING_INTERVAL_MS = 3000

/** Pick the line for a moment in time; the same tick always reads the same. */
export function waitingLineAt(tick) {
  const count = WAITING_LINES.length
  const index = ((Math.floor(Number(tick) || 0) % count) + count) % count
  return WAITING_LINES[index]
}

/** True when the reader asked the system to keep motion quiet. */
export function prefersReducedMotion() {
  if (typeof window === 'undefined' || !window.matchMedia) return false
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches
  } catch {
    return false
  }
}
