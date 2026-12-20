/**
 * iOS button contract audit.
 *
 * Reads every SwiftUI screen and checks the native buttons against the JS that
 * serves them:
 *   - every `store.send(["type": ...])` has a JS handler that knows the action
 *   - every literal `"path"` the shell navigates to is a real door or route
 *   - shared bar and Done buttons always carry an action
 *   - no Button is written with an empty action block
 *
 * Run with `npm run test:ios-buttons`. Exits non-zero on any missing link.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..')
const SWIFT_DIR = path.join(ROOT, 'ios/App/App')
const SRC_DIR = path.join(ROOT, 'src')

function walk(dir, suffix) {
  const out = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...walk(full, suffix))
    else if (entry.name.endsWith(suffix)) out.push(full)
  }
  return out
}

const swiftFiles = walk(SWIFT_DIR, '.swift')
const jsFiles = walk(SRC_DIR, '.js').concat(walk(SRC_DIR, '.jsx'))
const jsText = jsFiles.map((file) => ({ file, text: fs.readFileSync(file, 'utf8') }))

// Known routes: door paths and aliases from the registry, plus the app's own
// special pages.
const registry = fs.readFileSync(path.join(ROOT, 'src/lib/appRegistry.js'), 'utf8')
const knownPaths = new Set(['/'])
for (const match of registry.matchAll(/path:\s*'([^']+)'/g)) knownPaths.add(match[1])
for (const match of registry.matchAll(/aliases:\s*\[([^\]]*)\]/g)) {
  for (const alias of match[1].matchAll(/'([^']+)'/g)) knownPaths.add(alias[1])
}
knownPaths.add('/batman/shared')
knownPaths.add('/maps')

const problems = []
let actionCount = 0
let pathCount = 0
let buttonCount = 0

for (const file of swiftFiles) {
  const text = fs.readFileSync(file, 'utf8')
  const name = path.relative(ROOT, file)

  // Every action a Swift screen sends must be understood somewhere in JS.
  for (const send of text.matchAll(/\.send\(\s*\[([\s\S]*?)\]\s*\)/g)) {
    const typeMatch = /"type"\s*:\s*"([A-Za-z0-9_-]+)"/.exec(send[1])
    if (!typeMatch) continue
    const type = typeMatch[1]
    actionCount += 1
    const handled = jsText.some(({ text: js }) => (
      new RegExp(`(?:type\\s*===?\\s*|case\\s+|===?\\s*|:\\s*)['"\`]${type}['"\`]`).test(js)
      || js.includes(`'${type}'`)
      || js.includes(`"${type}"`)
    ))
    if (!handled) problems.push(`${name}: action "${type}" has no JS handler`)
  }

  // Navigated paths must be real doors (or app routes).
  for (const match of text.matchAll(/"path"\s*:\s*"([^"]+)"/g)) {
    const route = match[1]
    if (!route.startsWith('/')) continue
    pathCount += 1
    const base = route.split('?')[0]
    if (base.startsWith('/maps/') || base.startsWith('/batman/shared/')) continue
    if (!knownPaths.has(base)) problems.push(`${name}: path "${route}" is not a known route`)
  }

  // No empty Button action blocks. A Cancel button with `role: .cancel` is
  // intentionally empty: dismissing the dialog is its whole action.
  for (const match of text.matchAll(/Button\s*(?:\(([^)]*)\))?\s*\{\s*\}/g)) {
    const args = match[1] || ''
    if (/role:\s*\.cancel/.test(args)) continue
    const before = text.slice(0, match.index)
    const line = before.split('\n').length
    problems.push(`${name}:${line}: Button with an empty action`)
  }
  for (const match of text.matchAll(/Button\(action:\s*\{\s*\}\s*\)/g)) {
    const line = text.slice(0, match.index).split('\n').length
    problems.push(`${name}:${line}: Button(action: {}) is a no-op`)
  }

  // Button count is reported so the audit proves it actually walked the UI.
  buttonCount += (text.match(/\bButton\s*[({]/g) || []).length

  // Shared bar and Done buttons must pass an action (label or trailing block).
  for (const match of text.matchAll(/GoodDoneButton\(([^)]*)\)/g)) {
    const args = match[1]
    const after = text.slice(match.index + match[0].length)
    const hasTrailing = /^\s*\{/.test(after)
    if (!/action\s*:/.test(args) && !hasTrailing) {
      const line = text.slice(0, match.index).split('\n').length
      problems.push(`${name}:${line}: GoodDoneButton without an action`)
    }
  }
  for (const match of text.matchAll(/GoodAppTabBar\(([^)]*)\)/g)) {
    const after = text.slice(match.index + match[0].length)
    if (!/^\s*\{/.test(after)) {
      const line = text.slice(0, match.index).split('\n').length
      problems.push(`${name}:${line}: GoodAppTabBar without an onSelect closure`)
    }
  }
}

if (problems.length) {
  console.error(`[ios-buttons] ${problems.length} problem(s) across ${buttonCount} buttons:`)
  for (const row of problems) console.error(' -', row)
  process.exit(1)
}

console.log(`[ios-buttons] ok: ${buttonCount} buttons, ${actionCount} actions, ${pathCount} paths checked`)
