/**
 * The XP-style loading bar with the GP mark.
 *
 * Used wherever something loads: the app opening, map layers, ThielBot, news,
 * crime and sign-in. It respects reduced motion by holding a half-lit bar
 * instead of marching blocks.
 */
import { BRAND_LOGO_ALT, BRAND_LOGO_SRC } from '../constants'
import './LoadingBar.css'

export default function LoadingBar({ label = 'Loading', compact = false, className = '' }) {
  const segments = 9
  return (
    <div
      className={`gp-load${compact ? ' gp-load--compact' : ''}${className ? ` ${className}` : ''}`}
      role="status"
      aria-live="polite"
      aria-label={label}
    >
      {!compact ? (
        <span className="gp-load-head">
          <img className="gp-load-mark" src={BRAND_LOGO_SRC} alt={BRAND_LOGO_ALT} />
          <span className="gp-load-label">{label}</span>
        </span>
      ) : null}
      <span className="gp-load-track" aria-hidden="true">
        {Array.from({ length: segments }, (_, index) => (
          <span
            key={index}
            className="gp-load-block"
            style={{ '--gp-load-i': index }}
          />
        ))}
      </span>
    </div>
  )
}
