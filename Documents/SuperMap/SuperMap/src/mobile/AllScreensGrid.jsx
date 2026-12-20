/**
 * The All Screens grid: every app and mode flows out of the raised center
 * button into a frosted card grid. Its layout is the visitor's: drag to reorder,
 * hide an app, or put it on the bottom bar.
 */
import { useEffect, useRef, useState } from 'react'
import {
  SIDE_SLOT_COUNT,
  moveApp,
  sideTabChoice,
  toggleHiddenApp,
  toggleSideTab,
  useShellPrefs,
} from '../lib/mobileShellPrefs'
import { doorById } from '../lib/appRegistry'
import { modeIcon } from '../components/xp/doorIcons'
import XpIcon from '../components/xp/XpIcon'
import './AllScreensGrid.css'

function iconFor(choice) {
  if (choice.icon) return choice.icon
  const door = doorById(choice.id)
  return door ? modeIcon(door.mode) : 'folder'
}

export default function AllScreensGrid({ open, onClose, onNavigate }) {
  const prefs = useShellPrefs()
  const [editing, setEditing] = useState(false)
  const dragRef = useRef(null)
  const [dragging, setDragging] = useState(null)

  useEffect(() => {
    if (!open) return undefined
    const onKey = (event) => {
      if (event.key === 'Escape') onClose?.()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null

  const ordered = prefs.appOrder.map(sideTabChoice).filter(Boolean)
  const visible = ordered.filter((row) => !prefs.hiddenApps.includes(row.id))
  const hidden = ordered.filter((row) => prefs.hiddenApps.includes(row.id))
  const onBar = prefs.sideTabs
  const barFull = onBar.length >= SIDE_SLOT_COUNT

  function onHandleDown(event, index, id) {
    event.preventDefault()
    event.stopPropagation()
    dragRef.current = { index, id }
    setDragging(id)
    event.currentTarget.setPointerCapture?.(event.pointerId)
  }

  function onHandleMove(event) {
    const drag = dragRef.current
    if (!drag) return
    const point = document.elementFromPoint(event.clientX, event.clientY)
    const card = point?.closest?.('[data-app-index]')
    if (!card) return
    const target = Number(card.getAttribute('data-app-index'))
    if (!Number.isFinite(target) || target === drag.index) return
    moveApp(drag.index, target)
    dragRef.current = { ...drag, index: target }
  }

  function onHandleUp() {
    dragRef.current = null
    setDragging(null)
  }

  function renderCard(row, index, isHidden) {
    const icon = iconFor(row)
    const pinned = onBar.includes(row.id)
    return (
      <li
        key={row.id}
        className={`mob-all-card${isHidden ? ' is-hidden' : ''}${dragging === row.id ? ' is-dragging' : ''}`}
        data-app-index={index}
        style={{ animationDelay: `${Math.min(index, 12) * 22}ms` }}
      >
        {editing ? (
          <button
            type="button"
            className="mob-all-handle"
            aria-label={`Move ${row.label}`}
            onPointerDown={(event) => onHandleDown(event, index, row.id)}
            onPointerMove={onHandleMove}
            onPointerUp={onHandleUp}
            onPointerCancel={onHandleUp}
          >
            ⠿
          </button>
        ) : null}
        <button
          type="button"
          className="mob-all-card-main"
          onClick={() => {
            if (editing) return
            onClose?.()
            onNavigate?.(row.path)
          }}
        >
          <span className="mob-all-icon" aria-hidden="true">
            <XpIcon name={icon} size={26} />
          </span>
          <span className="mob-all-label">{row.label}</span>
        </button>
        {editing ? (
          <span className="mob-all-tools">
            <span className="mob-all-arrows">
              <button
                type="button"
                aria-label={`Move ${row.label} earlier`}
                disabled={index === 0}
                onClick={() => moveApp(index, index - 1)}
              >
                ‹
              </button>
              <button
                type="button"
                aria-label={`Move ${row.label} later`}
                disabled={index === ordered.length - 1}
                onClick={() => moveApp(index, index + 1)}
              >
                ›
              </button>
            </span>
            <button
              type="button"
              className={`mob-all-toggle${pinned ? ' is-on' : ''}`}
              aria-pressed={pinned}
              disabled={!pinned && barFull}
              onClick={() => toggleSideTab(row.id)}
            >
              {pinned ? 'On bar' : barFull ? 'Bar full' : 'Add to bar'}
            </button>
            <button
              type="button"
              className={`mob-all-toggle${isHidden ? ' is-on' : ''}`}
              aria-pressed={isHidden}
              onClick={() => toggleHiddenApp(row.id)}
            >
              {isHidden ? 'Hidden' : 'Show'}
            </button>
          </span>
        ) : null}
      </li>
    )
  }

  return (
    <div className="mob-all-backdrop" role="presentation" onClick={onClose}>
      <section
        className="mob-all-panel"
        role="dialog"
        aria-modal="true"
        aria-label="All screens"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="mob-all-head">
          <div>
            <p className="mob-all-kicker">Good Palantir</p>
            <h2>All screens</h2>
          </div>
          <div className="mob-all-actions">
            <button
              type="button"
              className={`mob-all-edit${editing ? ' is-on' : ''}`}
              aria-pressed={editing}
              onClick={() => setEditing((value) => !value)}
            >
              {editing ? 'Done' : 'Edit'}
            </button>
            <button type="button" className="mob-all-close" aria-label="Close all screens" onClick={onClose}>
              ✕
            </button>
          </div>
        </header>
        {editing ? (
          <p className="mob-all-hint">
            Drag ⠿ or use the arrows to reorder. “Add to bar” puts an app on the
            bottom bar ({onBar.length}/{SIDE_SLOT_COUNT}); “Hidden” keeps it out of this grid.
          </p>
        ) : null}

        <ul className="mob-all-grid">
          {visible.map((row) => renderCard(row, prefs.appOrder.indexOf(row.id), false))}
        </ul>

        {editing && hidden.length ? (
          <>
            <p className="mob-all-subhead">Hidden apps</p>
            <ul className="mob-all-grid mob-all-grid--hidden">
              {hidden.map((row) => renderCard(row, prefs.appOrder.indexOf(row.id), true))}
            </ul>
          </>
        ) : null}
      </section>
    </div>
  )
}
