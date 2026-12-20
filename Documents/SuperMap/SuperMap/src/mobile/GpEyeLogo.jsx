/**
 * The center button's mark: "GP" in front of an eye that blinks now and then.
 *
 * The blink is a slow, occasional close of the eye (every 6–9 seconds), so the
 * button feels alive without drawing attention. Reduce Motion keeps the eye open.
 */
import { useEffect, useState } from 'react'
import './GpEyeLogo.css'

function nextBlinkDelay() {
  return 6000 + Math.round(Math.random() * 3000)
}

export default function GpEyeLogo({ size = 34, className = '', blinking = true }) {
  const [closed, setClosed] = useState(false)

  useEffect(() => {
    if (!blinking) return undefined
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      return undefined
    }
    let alive = true
    let closeTimer = null
    let openTimer = null
    const schedule = () => {
      closeTimer = setTimeout(() => {
        if (!alive) return
        setClosed(true)
        openTimer = setTimeout(() => {
          if (!alive) return
          setClosed(false)
          schedule()
        }, 170)
      }, nextBlinkDelay())
    }
    schedule()
    return () => {
      alive = false
      clearTimeout(closeTimer)
      clearTimeout(openTimer)
    }
  }, [blinking])

  return (
    <svg
      className={`gp-eye${closed ? ' is-blinking' : ''}${className ? ` ${className}` : ''}`}
      width={size}
      height={size}
      viewBox="0 0 40 40"
      role="img"
      aria-label="Good Palantir"
    >
      <g className="gp-eye-lid">
        <path
          d="M4 21c5.4-8.6 11.4-12.6 16-12.6S30.6 12.4 36 21c-5.4 7.2-11.4 10.6-16 10.6S9.4 28.2 4 21z"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.1"
          strokeLinejoin="round"
        />
        <circle className="gp-eye-iris" cx="20" cy="20.6" r="5.1" fill="currentColor" />
        <circle cx="21.8" cy="18.8" r="1.5" fill="rgba(255,255,255,0.85)" />
      </g>
      <text
        x="20"
        y="23.4"
        textAnchor="middle"
        fontSize="11.5"
        fontWeight="800"
        letterSpacing="-0.6"
        fill="#fff"
        stroke="rgba(0,0,0,0.35)"
        strokeWidth="0.6"
        paintOrder="stroke"
      >
        GP
      </text>
    </svg>
  )
}
