/**
 * One slow-crossfading waiting line. Screen readers hear it once when it first
 * shows and are not interrupted again as the lines rotate.
 */
import { useEffect, useState } from 'react'
import { WAITING_INTERVAL_MS, prefersReducedMotion, waitingLineAt } from '../lib/waitingLines'
import './WaitingLine.css'

export default function WaitingLine({ active = true, className = '' }) {
  const [tick, setTick] = useState(() => Math.floor(Date.now() / WAITING_INTERVAL_MS))

  useEffect(() => {
    if (!active) return undefined
    if (prefersReducedMotion()) return undefined
    const id = setInterval(() => {
      setTick((value) => value + 1)
    }, WAITING_INTERVAL_MS)
    return () => clearInterval(id)
  }, [active])

  if (!active) return null
  const line = waitingLineAt(tick)
  return (
    <span className={`waiting-line${className ? ` ${className}` : ''}`} aria-hidden="true">
      <span key={tick} className="waiting-line-text">{line}</span>
    </span>
  )
}
