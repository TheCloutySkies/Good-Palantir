/**
 * The look controls: accent swatches, light or dark, and text size.
 * Shared by the web Settings modal and the account workspace Settings tab.
 */
import {
  ACCENT_PRESETS,
  TEXT_SIZES,
  getMobileAccent,
  getMobileTextSize,
  getMobileTheme,
  setMobileAccent,
  setMobileTextSize,
  setMobileTheme,
  useMobileLook,
} from '../lib/mobileTheme'
import './LookControls.css'

const SIZE_LABELS = { small: 'Small', normal: 'Normal', large: 'Large' }

export function AccentSwatches({ className = '' }) {
  const look = useMobileLook()
  return (
    <div className={`look-accents${className ? ` ${className}` : ''}`} role="radiogroup" aria-label="Accent colour">
      {ACCENT_PRESETS.map((preset) => (
        <button
          key={preset.hex}
          type="button"
          role="radio"
          aria-checked={look.accent === preset.hex}
          aria-label={`${preset.name} accent`}
          title={preset.name}
          className={`look-swatch${look.accent === preset.hex ? ' is-on' : ''}`}
          style={{ '--look-swatch': preset.hex }}
          onClick={() => setMobileAccent(preset.hex)}
        />
      ))}
      <label className="look-custom" title="Custom accent colour">
        <span className="sr-only">Custom accent colour</span>
        <input
          type="color"
          aria-label="Custom accent colour"
          value={getMobileAccent().toLowerCase()}
          onChange={(event) => setMobileAccent(event.target.value)}
        />
      </label>
    </div>
  )
}

export function ThemeChoice() {
  const look = useMobileLook()
  return (
    <div className="look-seg" role="group" aria-label="Light or dark">
      {['dark', 'light'].map((mode) => (
        <button
          key={mode}
          type="button"
          className={look.theme === mode ? 'is-on' : ''}
          aria-pressed={look.theme === mode}
          onClick={() => setMobileTheme(mode)}
        >
          {mode === 'dark' ? 'Dark' : 'Light'}
        </button>
      ))}
    </div>
  )
}

export function TextSizeChoice() {
  const look = useMobileLook()
  return (
    <div className="look-seg" role="group" aria-label="Text size">
      {TEXT_SIZES.map((size) => (
        <button
          key={size}
          type="button"
          className={look.textSize === size ? 'is-on' : ''}
          aria-pressed={look.textSize === size}
          onClick={() => setMobileTextSize(size)}
        >
          {SIZE_LABELS[size]}
        </button>
      ))}
    </div>
  )
}

/** All three controls in one block, for Settings. */
export default function LookControls({ heading = 'Look' }) {
  // Read once so a parent remount sees the stored values, not only the hook.
  void getMobileTheme()
  void getMobileTextSize()
  return (
    <section className="look-block" aria-label={heading}>
      <h3>{heading}</h3>
      <div className="look-row">
        <span className="look-row-label">Accent</span>
        <AccentSwatches />
      </div>
      <div className="look-row">
        <span className="look-row-label">Mode</span>
        <ThemeChoice />
      </div>
      <div className="look-row">
        <span className="look-row-label">Text size</span>
        <TextSizeChoice />
      </div>
    </section>
  )
}
