/**
 * The phone's bottom bar: up to four customizable side tabs around a fixed,
 * raised center All Screens button. The side tabs can be changed in the All
 * Screens grid or in Settings, and the choice survives a reload.
 */
import { SIDE_SLOT_COUNT, sideTabChoice, useShellPrefs } from '../lib/mobileShellPrefs'
import { doorById } from '../lib/appRegistry'
import { modeIcon } from '../components/xp/doorIcons'
import XpIcon from '../components/xp/XpIcon'
import GpEyeLogo from './GpEyeLogo'
import './MobileBottomBar.css'

function iconFor(choice) {
  if (choice.icon) return choice.icon
  const door = doorById(choice.id)
  return door ? modeIcon(door.mode) : 'folder'
}

export default function MobileBottomBar({ activeId, allOpen, onSelect, onAllScreens }) {
  const prefs = useShellPrefs()
  const tabs = prefs.sideTabs.slice(0, SIDE_SLOT_COUNT).map(sideTabChoice).filter(Boolean)
  const left = tabs.slice(0, 2)
  const right = tabs.slice(2)
  // Pad to two slots either side so the center button stays in the middle.
  const leftPad = [...left, ...Array(Math.max(0, 2 - left.length)).fill(null)]
  const rightPad = [...right, ...Array(Math.max(0, 2 - right.length)).fill(null)]

  function renderTab(row, slotKey) {
    if (!row) return <span key={`empty-${slotKey}`} className="mob-bar-slot is-empty" aria-hidden="true" />
    const on = row.id === activeId
    return (
      <button
        key={row.id}
        type="button"
        className={`mob-bar-slot mob-tab${on ? ' is-on' : ''}`}
        aria-current={on ? 'page' : undefined}
        onClick={() => onSelect?.(row)}
      >
        <span className="mob-tab-icon" aria-hidden="true">
          <XpIcon name={iconFor(row)} size={20} />
        </span>
        <span className="mob-tab-label">{row.label}</span>
      </button>
    )
  }

  return (
    <nav className="mob-bar" aria-label="Sections">
      {leftPad.map((row, index) => renderTab(row, `left-${index}`))}
      <span className="mob-bar-center">
        <button
          type="button"
          className={`mob-all-btn${allOpen ? ' is-open' : ''}`}
          aria-label="All screens"
          aria-expanded={allOpen}
          onClick={onAllScreens}
        >
          <GpEyeLogo size={34} blinking={!allOpen} />
        </button>
        <span className="mob-all-btn-label" aria-hidden="true">All</span>
      </span>
      {rightPad.map((row, index) => renderTab(row, `right-${index}`))}
    </nav>
  )
}
