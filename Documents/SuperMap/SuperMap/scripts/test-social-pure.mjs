/**
 * Node checks for the pure phone helpers: the exact rotating waiting lines,
 * poll tally and validation, mention matching, push payload bounds and the
 * Swift tools bridge contract that broke once.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { WAITING_INTERVAL_MS, WAITING_LINES, waitingLineAt } from '../src/lib/waitingLines.js'
import {
  MAX_MENTIONS,
  POLL_MAX_OPTIONS,
  POLL_MIN_OPTIONS,
  cleanPollOptions,
  deviceRow,
  mentionsFromText,
  pollOptionsOk,
  pollTally,
  pushPayload,
  safePushRoute,
} from '../src/lib/socialPure.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..')

// The exact supplied lines, in order.
assert.deepEqual(WAITING_LINES, [
  'ThielBot is Thinking...',
  'Peter Thiel’s ‘soul’ is trapped and gets stubborn sometimes…',
  'Ushering in the Surveillance State...',
  'No I can’t believe how long this is taking either…',
  'Any day now…',
  'This server DID NOT kill itself…',
  'Sorry for the wait…',
])
assert.equal(WAITING_INTERVAL_MS, 3000)
assert.equal(waitingLineAt(0), WAITING_LINES[0])
assert.equal(waitingLineAt(WAITING_LINES.length), WAITING_LINES[0])
assert.equal(waitingLineAt(-1), WAITING_LINES[WAITING_LINES.length - 1])

// Poll tallies ignore malformed votes.
const tally = pollTally({ options: ['A', 'B', 'C'], votes: { u1: 0, u2: 0, u3: 2, u4: 9, u5: 'x' } })
assert.deepEqual(tally, { counts: [2, 0, 1], total: 3 })
assert.deepEqual(pollTally(null), { counts: [], total: 0 })

assert.equal(POLL_MIN_OPTIONS, 2)
assert.equal(POLL_MAX_OPTIONS, 4)
assert.deepEqual(cleanPollOptions(['  One  ', '', 'Two', 'Three', 'Four', 'Five']), ['One', 'Two', 'Three', 'Four'])
assert.equal(pollOptionsOk(['One']), false)
assert.equal(pollOptionsOk(['One', 'Two']), true)
assert.equal(pollOptionsOk(['1', '2', '3', '4']), true)
assert.equal(pollOptionsOk(['1', '2', '3', '4', '5']), false)

// Mentions match pals by handle, name or uid, capped at eight.
const people = [
  { uid: 'u1', handle: '@alice', displayName: 'Alice' },
  { uid: 'u2', handle: '@bob', displayName: 'Bob Builder' },
  { uid: 'u3', handle: '@carol', displayName: 'Carol' },
]
assert.deepEqual(mentionsFromText('hi @alice and @bobbuilder', people, ['u1', 'u2']), ['u1', 'u2'])
assert.deepEqual(mentionsFromText('hi @carol', people, ['u1', 'u2']), [])
assert.deepEqual(mentionsFromText('no mentions', people, ['u1']), [])
const crowd = Array.from({ length: 12 }, (_, i) => ({ uid: `u${i}`, handle: `@p${i}`, displayName: `P${i}` }))
const many = mentionsFromText(crowd.map((p) => `@${p.handle.slice(1)}`).join(' '), crowd, crowd.map((p) => p.uid))
assert.equal(many.length, MAX_MENTIONS)

// Push routes stay in-app; payloads stay bounded.
assert.equal(safePushRoute('/ppn', 'c1'), '/ppn')
assert.equal(safePushRoute('//evil.example', 'c1'), '/ppn')
assert.equal(safePushRoute('javascript:alert(1)', ''), '/alerts')
assert.equal(safePushRoute(`/${'x'.repeat(200)}`, 'c1'), '/ppn')
const row = deviceRow({ token: 't'.repeat(5000), platform: 'fridge', now: 5 })
assert.equal(row.token.length, 4096)
assert.equal(row.platform, 'web')
assert.equal(row.enabled, true)
assert.equal(row.updatedAtMs, 5)
const payload = pushPayload({
  type: 'bogus',
  title: 'T'.repeat(300),
  body: 'B'.repeat(400),
  conversationId: 'c'.repeat(200),
  recipientUids: ['a', 'a', '', 'b'],
  route: '/x',
})
assert.equal(payload.type, 'message')
assert.equal(payload.title.length, 120)
assert.equal(payload.body.length, 300)
assert.equal(payload.conversationId.length, 120)
assert.deepEqual(payload.recipientUids, ['a', 'b'])

// The Tools/Resources bridge regression: Capacitor 9 hands arrays over as
// JSArray of JSObject, so Swift must normalize each element (not cast the
// whole array to [[String: Any]]) and the host must send both lists.
const swift = fs.readFileSync(path.join(ROOT, 'ios/App/App/GoodPhonePlugin.swift'), 'utf8')
assert.match(swift, /gpDictionaryArray\(toolRaw\)/)
assert.match(swift, /gpDictionaryArray\(sectionRaw\)/)
assert.match(swift, /gpDictionaryArray\(dict\["items"\] as\? \[Any\]\)/)
assert.ok(!/toolRaw as\? \[\[String: Any\]\]/.test(swift))
assert.ok(!/sectionRaw as\? \[\[String: Any\]\]/.test(swift))
const host = fs.readFileSync(path.join(ROOT, 'src/mobile/MobileToolsNative.jsx'), 'utf8')
assert.match(host, /tools:\s*plainTools\(\)/)
assert.match(host, /sections:\s*plainSections\(\)/)

console.log('Social and mobile pure tests passed')
