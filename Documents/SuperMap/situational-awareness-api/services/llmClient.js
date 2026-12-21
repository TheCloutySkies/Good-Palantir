/**
 * Shared LLM client for Groq (hosted) and Ollama (local).
 * Used by threat summary and AI item tagging / risk scoring.
 * Graceful: returns null when no key / unreachable — callers must fall back.
 */

const OLLAMA_BASE = process.env.OLLAMA_BASE_URL || 'http://localhost:11434'
const OLLAMA_MODEL = process.env.OLLAMA_THREAT_MODEL || 'tinyllama:1.1b'
const OLLAMA_TIMEOUT_MS = Number(process.env.OLLAMA_THREAT_TIMEOUT_MS) || 90 * 1000
const GROQ_API_KEY = (process.env.GROQ_API_KEY || '').trim()
const GROQ_MODEL = process.env.GROQ_THREAT_MODEL || 'openai/gpt-oss-20b'
const GROQ_BACKUP_MODEL = process.env.GROQ_THREAT_BACKUP_MODEL || 'qwen/qwen3.8-27b'
const GROQ_TIMEOUT_MS = Number(process.env.GROQ_THREAT_TIMEOUT_MS) || 60 * 1000

// Threat-summary call budget (strict — summaries are expensive / rare)
const GROQ_MAX_CALLS_PER_24H = Math.max(1, parseInt(process.env.GROQ_THREAT_MAX_CALLS_PER_24H, 10) || 28)
const GROQ_MIN_INTERVAL_MS = Math.max(60 * 1000, parseInt(process.env.GROQ_THREAT_MIN_INTERVAL_MS, 10) || 55 * 60 * 1000)

// Tagging/scoring budget (lighter, separate from threat summary)
const GROQ_TAG_MAX_CALLS_PER_24H = Math.max(1, parseInt(process.env.GROQ_TAG_MAX_CALLS_PER_24H, 10) || 48)
const GROQ_TAG_MIN_INTERVAL_MS = Math.max(5 * 1000, parseInt(process.env.GROQ_TAG_MIN_INTERVAL_MS, 10) || 30 * 1000)

const threatTimestamps = []
let lastThreatCall = 0
const tagTimestamps = []
let lastTagCall = 0

function prune(timestamps, windowMs) {
  const cutoff = Date.now() - windowMs
  while (timestamps.length > 0 && timestamps[0] < cutoff) timestamps.shift()
}

function canCallThreat() {
  prune(threatTimestamps, 24 * 60 * 60 * 1000)
  if (threatTimestamps.length >= GROQ_MAX_CALLS_PER_24H) return false
  if (lastThreatCall > 0 && Date.now() - lastThreatCall < GROQ_MIN_INTERVAL_MS) return false
  return true
}

function recordThreatCall() {
  lastThreatCall = Date.now()
  threatTimestamps.push(lastThreatCall)
}

function canCallTag() {
  prune(tagTimestamps, 24 * 60 * 60 * 1000)
  if (tagTimestamps.length >= GROQ_TAG_MAX_CALLS_PER_24H) return false
  if (lastTagCall > 0 && Date.now() - lastTagCall < GROQ_TAG_MIN_INTERVAL_MS) return false
  return true
}

function recordTagCall() {
  lastTagCall = Date.now()
  tagTimestamps.push(lastTagCall)
}

async function callOllama(prompt, { timeoutMs = OLLAMA_TIMEOUT_MS, maxTokens = 1024 } = {}) {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(`${OLLAMA_BASE}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: OLLAMA_MODEL,
        prompt,
        stream: false,
        options: { temperature: 0.2, num_predict: maxTokens },
      }),
      signal: controller.signal,
    })
    clearTimeout(timeout)
    if (!res.ok) return null
    const data = await res.json()
    return data.response || null
  } catch (_) {
    clearTimeout(timeout)
    return null
  }
}

async function callGroq(prompt, { model = GROQ_MODEL, timeoutMs = GROQ_TIMEOUT_MS, maxTokens = 1024, temperature = 0.2 } = {}) {
  if (!GROQ_API_KEY) return null
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${GROQ_API_KEY}`,
      },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: prompt }],
        max_tokens: maxTokens,
        temperature,
      }),
      signal: controller.signal,
    })
    clearTimeout(timeout)
    if (!res.ok) return null
    const data = await res.json()
    const content = data.choices?.[0]?.message?.content
    return typeof content === 'string' ? content.trim() : null
  } catch (_) {
    clearTimeout(timeout)
    return null
  }
}

function hasLlmConfigured() {
  return Boolean(GROQ_API_KEY) || Boolean(OLLAMA_BASE) || hasGenkitConfigured()
}

let genkitClient
function loadGenkit() {
  if (genkitClient !== undefined) return genkitClient
  try {
    genkitClient = require('./thielGenkit')
  } catch (_) {
    genkitClient = null
  }
  return genkitClient
}

function hasGenkitConfigured() {
  const client = loadGenkit()
  return Boolean(client?.hasGenkit?.())
}

/** Genkit (Gemini) first. Null means the caller should use Groq. */
async function callGenkit(prompt, { maxTokens = 800 } = {}) {
  const client = loadGenkit()
  if (!client?.generateText) return null
  return client.generateText(prompt, { maxTokens })
}

/**
 * Threat-summary path: Groq (rate-limited) or Ollama.
 */
async function callThreatModel(prompt) {
  const genkitText = await callGenkit(prompt, { maxTokens: 1400 })
  if (genkitText) return genkitText
  if (!GROQ_API_KEY) return callOllama(prompt)
  if (!canCallThreat()) return null
  const primary = await callGroq(prompt, { model: GROQ_MODEL, temperature: 0.1 })
  if (primary) {
    recordThreatCall()
    return primary
  }
  if (!canCallThreat()) return null
  const backup = await callGroq(prompt, { model: GROQ_BACKUP_MODEL, temperature: 0.1 })
  if (backup) {
    recordThreatCall()
    return backup
  }
  return null
}

/**
 * Per-item / batch tagging path: lighter Groq budget, or Ollama.
 * Returns null when rate-limited or unreachable — callers use heuristics.
 */
async function callTagModel(prompt, { maxTokens = 800 } = {}) {
  const genkitText = await callGenkit(prompt, { maxTokens })
  if (genkitText) return genkitText
  if (!GROQ_API_KEY) return callOllama(prompt, { maxTokens, timeoutMs: 45 * 1000 })
  if (!canCallTag()) return null
  const primary = await callGroq(prompt, { model: GROQ_MODEL, maxTokens, timeoutMs: 45 * 1000 })
  if (primary) {
    recordTagCall()
    return primary
  }
  if (!canCallTag()) return null
  const backup = await callGroq(prompt, { model: GROQ_BACKUP_MODEL, maxTokens, timeoutMs: 45 * 1000 })
  if (backup) {
    recordTagCall()
    return backup
  }
  return null
}

// Crime Ask: interactive Q&A — prefer Groq for speed; lighter budget than threat summary.
const GROQ_CRIME_MAX_CALLS_PER_24H = Math.max(1, parseInt(process.env.GROQ_CRIME_MAX_CALLS_PER_24H, 10) || 80)
const GROQ_CRIME_MIN_INTERVAL_MS = Math.max(0, parseInt(process.env.GROQ_CRIME_MIN_INTERVAL_MS, 10) || 2 * 1000)
const crimeTimestamps = []
let lastCrimeCall = 0

function canCallCrime() {
  prune(crimeTimestamps, 24 * 60 * 60 * 1000)
  if (crimeTimestamps.length >= GROQ_CRIME_MAX_CALLS_PER_24H) return false
  if (lastCrimeCall > 0 && Date.now() - lastCrimeCall < GROQ_CRIME_MIN_INTERVAL_MS) return false
  return true
}

function recordCrimeCall() {
  lastCrimeCall = Date.now()
  crimeTimestamps.push(lastCrimeCall)
}

/**
 * Crime Ask path: Groq first when GROQ_API_KEY is set (faster hosted), else Ollama.
 * Returns { text, provider } or null when both fail — callers use heuristics.
 */
async function callCrimeModel(prompt, { maxTokens = 700 } = {}) {
  const genkitText = await callGenkit(prompt, { maxTokens })
  if (genkitText) return { text: genkitText, provider: 'genkit' }
  if (GROQ_API_KEY && canCallCrime()) {
    const primary = await callGroq(prompt, { model: GROQ_MODEL, maxTokens, timeoutMs: 25 * 1000 })
    if (primary) {
      recordCrimeCall()
      return { text: primary, provider: 'groq' }
    }
    if (canCallCrime()) {
      const backup = await callGroq(prompt, { model: GROQ_BACKUP_MODEL, maxTokens, timeoutMs: 25 * 1000 })
      if (backup) {
        recordCrimeCall()
        return { text: backup, provider: 'groq' }
      }
    }
  }
  // Short Ollama window so interactive Ask Crime does not hang when Ollama is down
  const ollamaTimeout = GROQ_API_KEY ? 6 * 1000 : 45 * 1000
  const ollama = await callOllama(prompt, { maxTokens, timeoutMs: ollamaTimeout })
  if (ollama) return { text: ollama, provider: 'ollama' }
  return null
}

/** Read a Groq streaming response and hand each delta to onToken. */
async function streamGroq(prompt, { model = GROQ_MODEL, maxTokens = 700, onToken }) {
  if (!GROQ_API_KEY) return null
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 40 * 1000)
  let text = ''
  try {
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${GROQ_API_KEY}`,
      },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: prompt }],
        max_tokens: maxTokens,
        temperature,
        stream: true,
      }),
      signal: controller.signal,
    })
    clearTimeout(timeout)
    if (!res.ok || !res.body) return null
    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() || ''
      for (const line of lines) {
        const trimmed = line.trim()
        if (!trimmed.startsWith('data:')) continue
        const payload = trimmed.slice(5).trim()
        if (!payload || payload === '[DONE]') continue
        try {
          const parsed = JSON.parse(payload)
          const delta = parsed?.choices?.[0]?.delta?.content
          if (typeof delta === 'string' && delta) {
            text += delta
            onToken(delta)
          }
        } catch (_) { /* keep reading */ }
      }
    }
    if (!text) return null
    return { text: text.trim(), provider: 'groq' }
  } catch (_) {
    clearTimeout(timeout)
    return text ? { text: text.trim(), provider: 'groq' } : null
  }
}

/**
 * Streaming answer for ThielBot: Groq streams token by token; Genkit and Ollama
 * answer whole and are handed over in one delta. Returns { text, provider }.
 */
async function streamCrimeModel(prompt, { maxTokens = 700, onToken = () => {} } = {}) {
  if (GROQ_API_KEY && canCallCrime()) {
    const streamed = await streamGroq(prompt, { model: GROQ_MODEL, maxTokens, onToken })
    if (streamed?.text) {
      recordCrimeCall()
      return streamed
    }
  }
  const genkitText = await callGenkit(prompt, { maxTokens })
  if (genkitText) {
    onToken(genkitText)
    return { text: genkitText, provider: 'genkit' }
  }
  if (GROQ_API_KEY && canCallCrime()) {
    const backup = await callGroq(prompt, { model: GROQ_BACKUP_MODEL, maxTokens, timeoutMs: 20 * 1000 })
    if (backup) {
      recordCrimeCall()
      onToken(backup)
      return { text: backup, provider: 'groq' }
    }
  }
  const ollama = await callOllama(prompt, { maxTokens, timeoutMs: GROQ_API_KEY ? 6 * 1000 : 45 * 1000 })
  if (ollama) {
    onToken(ollama)
    return { text: ollama, provider: 'ollama' }
  }
  return null
}

module.exports = {
  streamCrimeModel,
  hasLlmConfigured,
  hasGenkitConfigured,
  callThreatModel,
  callTagModel,
  callCrimeModel,
  callGenkit,
  callOllama,
  callGroq,
  GROQ_API_KEY,
}
