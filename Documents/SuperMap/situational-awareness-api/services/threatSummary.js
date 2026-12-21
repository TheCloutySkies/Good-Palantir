/**
 * AI Threat Summary: fetch threat-tagged events from the last 24h,
 * prioritize high risk_score (4–5) items, cluster duplicates, call Groq/Ollama,
 * return summary + threat level.
 * Failsafe: fallback to title-based summary weighted by item scores.
 */

const { getEventsWithAnyTagInTimeRange, getEvents, getEventTagNames } = require('../database')
const { callThreatModel } = require('./llmClient')
const { pickHeadlinePlace } = require('./headlinePlaces')
const { readRiskScore, riskLabel, clampScore } = require('./riskScoring')
const { sheetSummary } = require('./scoreLedger')
const doomsdayClock = require('./doomsdayClock')
const economyService = require('./economy')
const web = require('./thielbotWeb')

const THREAT_TAGS = ['geopolitics', 'war', 'conflict', 'military', 'osint', 'intelligence', 'security']
const MAX_ARTICLES_FOR_PROMPT = 40
const TITLE_CLUSTER_MIN_WORDS = 3
/** Prefer these scores when building the summary prompt (high-signal first). */
const HIGH_RISK_MIN = 4

/**
 * Normalize and tokenize title for similarity (simple word set).
 */
function titleWords(title) {
  if (!title || typeof title !== 'string') return new Set()
  const normalized = title.toLowerCase().replace(/[^\w\s]/g, ' ').trim()
  return new Set(normalized.split(/\s+/).filter((w) => w.length > 1))
}

/**
 * Jaccard similarity between two title word sets.
 */
function jaccard(a, b) {
  if (a.size === 0 && b.size === 0) return 1
  if (a.size === 0 || b.size === 0) return 0
  let inter = 0
  for (const w of a) {
    if (b.has(w)) inter++
  }
  const union = a.size + b.size - inter
  return union === 0 ? 0 : inter / union
}

/**
 * Attach risk_score from raw_data / tags onto article objects.
 */
function withRiskScore(row) {
  const tags = getEventTagNames(row.id)
  let risk = readRiskScore(row, tags)
  if (risk == null) {
    // Lightweight heuristic fallback for unscored legacy rows
    const text = `${row.title || ''} ${row.description || ''}`
    if (/\b(nuclear|mass\s+casualt|invasion|missile\s+strike)\b/i.test(text)) risk = 4
    else if (/\b(attack|strike|explosion|war|casualt|evacuat)\b/i.test(text)) risk = 3
    else if (/\b(military|sanction|protest|cyber|geopolitic)\b/i.test(text)) risk = 2
    else risk = 1
  }
  return {
    id: row.id,
    title: row.title || '',
    description: row.description || '',
    source: row.source || 'Unknown',
    raw_data: row.raw_data,
    tags,
    risk_score: clampScore(risk),
    risk_label: riskLabel(risk),
    timestamp: row.timestamp,
  }
}

/**
 * Cluster articles by title similarity; keep densest representative; preserve max risk in cluster.
 */
function clusterArticles(events) {
  const items = events.map((e) => ({
    id: e.id,
    title: e.title || '',
    description: e.description || '',
    source: e.source || 'Unknown',
    raw_data: e.raw_data,
    risk_score: e.risk_score != null ? clampScore(e.risk_score) : 1,
    risk_label: e.risk_label || riskLabel(e.risk_score || 1),
    tags: e.tags || [],
  }))
  if (items.length <= 1) return items

  const clusters = []
  const used = new Set()

  for (let i = 0; i < items.length; i++) {
    if (used.has(items[i].id)) continue
    const cluster = [items[i]]
    used.add(items[i].id)
    const wordsI = titleWords(items[i].title)
    for (let j = i + 1; j < items.length; j++) {
      if (used.has(items[j].id)) continue
      const wordsJ = titleWords(items[j].title)
      if (wordsI.size < TITLE_CLUSTER_MIN_WORDS && wordsJ.size < TITLE_CLUSTER_MIN_WORDS) continue
      if (jaccard(wordsI, wordsJ) >= 0.35) {
        cluster.push(items[j])
        used.add(items[j].id)
      }
    }
    const best = cluster.reduce((a, b) => {
      const scoreA = (a.risk_score || 1) * 1000 + (a.description || '').length
      const scoreB = (b.risk_score || 1) * 1000 + (b.description || '').length
      return scoreA >= scoreB ? a : b
    })
    const maxRisk = Math.max(...cluster.map((c) => c.risk_score || 1))
    clusters.push({
      ...best,
      risk_score: maxRisk,
      risk_label: riskLabel(maxRisk),
    })
  }
  return clusters
}

/**
 * Rank articles: high risk first, then recency. Cap prompt size but always include 4–5s.
 */
function prioritizeForPrompt(articles) {
  const sorted = [...articles].sort((a, b) => {
    const rs = (b.risk_score || 1) - (a.risk_score || 1)
    if (rs !== 0) return rs
    return (b.timestamp || 0) - (a.timestamp || 0)
  })
  const high = sorted.filter((a) => (a.risk_score || 1) >= HIGH_RISK_MIN)
  const rest = sorted.filter((a) => (a.risk_score || 1) < HIGH_RISK_MIN)
  const combined = [...high, ...rest]
  return combined.slice(0, MAX_ARTICLES_FOR_PROMPT)
}

/**
 * Build text block of articles for the prompt (includes risk scores).
 */
function buildInputFromArticles(articles) {
  return articles.map((a, i) => {
    const desc = (a.description || '').slice(0, 300)
    const score = a.risk_score != null ? a.risk_score : 1
    return `[${i + 1}] Risk:${score}/5 (${a.risk_label || riskLabel(score)}) | Title: ${a.title}\nSummary: ${desc || '(no summary)'}\nSource: ${a.source}`
  }).join('\n\n')
}

/**
 * Aggregate item scores → suggested dashboard threat level (used in fallback / bias).
 */
function aggregateThreatFromScores(articles) {
  if (!articles.length) {
    return { threat_level: 'LOW', threat_score: 1, average_score: 1, high_risk_count: 0, scored_items: 0 }
  }
  const scores = articles.map((a) => Number(a.risk_score) || 1)
  const highCount = scores.filter((s) => s >= 4).length
  const elevCount = scores.filter((s) => s >= 3).length
  const max = Math.max(...scores)
  const avg = scores.reduce((a, b) => a + b, 0) / scores.length

  // A single high-risk item among dozens is elevated, not HIGH. The level
  // rises with the weight of high-risk evidence, not just one outlier.
  let threat_score = 1
  if (avg >= 1.8) threat_score = 2
  if (highCount >= 1 || elevCount >= 3 || avg >= 2.4) threat_score = 3
  if (highCount >= 3 || avg >= 3.5 || (highCount >= 2 && max >= 5)) threat_score = 4
  if (highCount >= 5 || (max >= 5 && highCount >= 3) || avg >= 4.2) threat_score = 5

  return {
    threat_level: publicThreatLevel(threat_score),
    threat_score,
    average_score: Math.round(avg * 10) / 10,
    high_risk_count: highCount,
    scored_items: scores.length,
  }
}

const LEVEL_WORDS = { 1: 'LOW', 2: 'LOW', 3: 'ELEVATED', 4: 'HIGH', 5: 'CRITICAL' }

function publicThreatLevel(score) {
  return LEVEL_WORDS[clampScore(score)] || ''
}

/**
 * Parse AI output: narrative (1-3 paragraphs), optional bullets, and Threat Level.
 */
const THREAT_LEVELS = ['LOW', 'ELEVATED', 'HIGH', 'CRITICAL']
function parseThreatResponse(text) {
  const out = { summary: '', narrative: '', bullets: [], threat_level: '', threat_score: 2 }
  if (!text || typeof text !== 'string') return out

  const levelMatch = text.match(/\b(?:Threat Level|threat level):\s*(\w+)/i)
  if (levelMatch) {
    const level = levelMatch[1].toUpperCase()
    if (level === 'GUARDED') {
      out.threat_level = ''
      out.threat_score = 2
    } else if (THREAT_LEVELS.includes(level)) {
      out.threat_level = level
      out.threat_score = { LOW: 1, ELEVATED: 3, HIGH: 4, CRITICAL: 5 }[level]
    }
  }
  const scoreMatch = text.match(/\b(?:numeric|score|value)\s*(?:from\s*)?1-5[:\s]*(\d)/i) || text.match(/\b(\d)\s*\/\s*5\b/)
  if (scoreMatch) {
    const s = parseInt(scoreMatch[1], 10)
    if (s >= 1 && s <= 5) out.threat_score = s
  }

  const withLabel = text.match(
    /(?:Daily Summary|News of the Day|Summary|Narrative)[:\s]*([\s\S]*?)(?=Threat Summary|Bullet|Threat Level|Potential impacts|$)/i
  )
  const beforeBullets = text.match(
    /^([\s\S]*?)(?=\n\s*(?:Threat Summary|Bullet points?|[-*•]\s))/im
  )
  const candidate = (withLabel && withLabel[1]) || (beforeBullets && beforeBullets[1]) || ''
  const paras = candidate
    .split(/\n\s*\n+/)
    .map((p) => p.replace(/\n/g, ' ').trim())
    .filter((p) => p.length > 40 && p.length < 1200)
  if (paras.length > 0) {
    out.narrative = paras.slice(0, 3).join('\n\n')
    out.summary = out.narrative
  }

  const bulletSection = text.match(/(?:Threat Summary|bullet points?)[:\s]*([\s\S]*?)(?=Threat Level|Potential impacts|$)/i)
  const rawBullets = bulletSection ? bulletSection[1] : text
  const bullets = rawBullets
    .split(/\n+/)
    .map((line) => line.replace(/^[\s\-•*]+/, '').trim())
    .filter((line) => line.length > 20 && line.length < 400)
  if (bullets.length > 0) {
    out.bullets = bullets.slice(0, 7)
    if (!out.summary) out.summary = out.bullets.join('\n')
  }
  if (!out.summary) out.summary = text.slice(0, 1500).trim()
  return out
}

/**
 * Fallback: generate a simple summary from high-risk titles first.
 */
const DIGEST_STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'into', 'over', 'after', 'before', 'about',
  'their', 'there', 'have', 'has', 'had', 'will', 'would', 'could', 'should', 'been', 'being',
  'they', 'them', 'then', 'than', 'when', 'where', 'what', 'which', 'who', 'why', 'how', 'all',
  'more', 'most', 'some', 'such', 'only', 'also', 'just', 'new', 'news', 'says', 'said', 'say',
  'update', 'report', 'reports', 'reported', 'live', 'today', 'amid', 'over', 'under', 'between',
  'against', 'without', 'within', 'while', 'still', 'more', 'very', 'much', 'many', 'one', 'two',
  'first', 'last', 'year', 'years', 'day', 'days', 'week', 'month', 'time', 'now', 'here',
])

function cleanText(value, max = 260) {
  return String(value == null ? '' : value)
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, ' ')
    .replace(/[\u200d\u20e3]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
}

function wordsOf(text) {
  return cleanText(text, 600)
    .toLowerCase()
    .replace(/[^a-z0-9\s'-]/g, ' ')
    .split(/\s+/)
    .map((word) => word.replace(/^[-']+|[-']+$/g, ''))
    .filter((word) => word.length >= 3 && !/^\d+$/.test(word) && !DIGEST_STOPWORDS.has(word))
}

function trimSummaryForTitle(rawTitle, rawSummary, title) {
  const raw = String(rawSummary || '').trim()
  if (!raw) return ''
  const lower = raw.toLowerCase()
  const fullTitle = String(rawTitle || '').trim()
  const shortTitle = String(title || '').trim()
  if (lower === fullTitle.toLowerCase() || lower === shortTitle.toLowerCase()) return ''
  if (fullTitle && lower.startsWith(fullTitle.toLowerCase())) {
    return raw.slice(fullTitle.length).replace(/^[\s:.,;–—-]+/, '').trim()
  }
  if (shortTitle && lower.startsWith(shortTitle.toLowerCase())) {
    return raw.slice(shortTitle.length).replace(/^[\s:.,;–—-]+/, '').trim()
  }
  return raw
}

function clipWords(value, max = 180) {
  const text = String(value == null ? '' : value).replace(/\s+/g, ' ').trim()
  if (!text) return ''
  if (text.length <= max) return text
  const cut = text.slice(0, max)
  const boundary = cut.lastIndexOf(' ')
  const out = (boundary > max * 0.55 ? cut.slice(0, boundary) : cut).replace(/[\s,;:–—-]+$/, '')
  return `${out}…`
}

const LOW_SIGNAL_TITLE = /\b(moomoo|tech rotation|stock market|stock futures|shares (rise|fall|jump|slip)|price target|earnings call|market wrap|bitcoin|ethereum|crypto|altcoin|dow jones|s&p 500|nasdaq|futures)\b/i
const OPINION_TITLE = /\b(opinion|analysis|column|commentary|explainer|what to know|the case for|the case against)\b/i
const OPINION_START = /^(sometimes|why |how |beware|ask )/i
const EVENT_WORDS = /\b(strike|strikes|striking|attack|attacks|attacked|killed|dead|deaths|missile|missiles|drone|drones|troops|forces|invasion|explosion|explosions|blast|shelling|offensive|seized|captured|evacuat\w*|earthquake|hurricane|typhoon|wildfire|flood\w*|tsunami|sanction\w*|ceasefire|summit|election|protest\w*|clash\w*|frontline|nuclear|warship|tanker|refinery|pipeline|outage|breach|ransomware|airstrike|airstrikes)\b/i

function isLowSignal(item) {
  const title = cleanText(item?.title || '', 300)
  if (!title || title.length < 24) return true
  const score = Number(item?.risk_score) || 1
  const source = String(item?.source || '').toLowerCase()
  if ((OPINION_TITLE.test(title) || OPINION_START.test(title)) && (source === 'x' || score < 4)) return true
  if (LOW_SIGNAL_TITLE.test(title) && score < 4) return true
  return false
}

function digestScore(item) {
  const title = String(item?.title || '')
  let score = (Number(item?.risk_score) || 1) * 10
  if (EVENT_WORDS.test(title)) score += 6
  if (String(item?.source || '').toLowerCase() !== 'x') score += 2
  score += Math.min(2, String(item?.description || '').length / 120)
  if (isLowSignal(item)) score -= 100
  return score
}

function headlineSentence(value) {
  const text = clipWords(cleanText(value, 240), 160).replace(/[\s,;:–—-]+$/, '')
  if (!text) return ''
  return /[.!?]$/.test(text) ? text : `${text}.`
}

function topRisksFrom(articles) {
  return [...articles]
    .filter((a) => (Number(a.risk_score) || 1) >= HIGH_RISK_MIN && !isLowSignal(a))
    .sort((a, b) => digestScore(b) - digestScore(a))
    .slice(0, 5)
    .map((a) => ({ title: a.title, risk_score: a.risk_score, source: a.source }))
}

function buildHighlight(item, index) {
  const rawTitle = clipWords(cleanText(item.title, 260), 170)
  if (!rawTitle) return null
  const rawSummary = clipWords(cleanText(item.description || item.summary || item.content || '', 420), 220)
  const combined = `${rawTitle} ${rawSummary}`
  let place = ''
  try {
    place = pickHeadlinePlace(combined)?.label || ''
  } catch (_) { place = '' }
  const score = Number(item.risk_score) || 1
  const source = String(item.source || '').trim()
  const url = String(item.link || item.url || item.sourceUrl || '').trim()
  const title = rawTitle
  const summary = trimSummaryForTitle(rawTitle, rawSummary, title)
  const why = [
    score >= 4 ? `High-risk item (${score}/5)` : `Risk score ${score}/5`,
    place ? `placed in ${place}` : '',
    source ? `from ${source}` : '',
  ].filter(Boolean).join(' · ')
  return {
    id: String(item.id || `digest-${index}`),
    title,
    summary,
    source,
    url,
    link: url,
    risk_score: score,
    place,
    why,
  }
}

/** Rank concrete, distinct developments for the digest and cards. */
function buildHighlights(articles, max = 5) {
  const seen = new Set()
  const eligible = articles.filter((item) => !isLowSignal(item))
  const pool = eligible.length ? eligible : articles
  const ranked = [...pool].sort((a, b) => digestScore(b) - digestScore(a))
  const out = []
  for (const item of ranked) {
    const highlight = buildHighlight(item, out.length)
    if (!highlight) continue
    const fingerprint = highlight.title.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 64)
    if (!fingerprint || seen.has(fingerprint)) continue
    seen.add(fingerprint)
    out.push(highlight)
    if (out.length >= max) break
  }
  return out
}

function fallbackSummaryFromTitles(articles) {
  const ranked = prioritizeForPrompt(articles)
  const signalArticles = ranked.filter((item) => !isLowSignal(item))
  const agg = aggregateThreatFromScores(signalArticles.length ? signalArticles : ranked)
  if (ranked.length === 0) {
    return {
      summary: 'No scored events landed in the last 24 hours yet. The feeds and the map continue to fill the record.',
      narrative: 'No scored events landed in the last 24 hours yet. The feeds and the map continue to fill the record.',
      bullets: ['No recent geopolitical, hazard or conflict events were scored in this window.'],
      highlights: [],
      threat_level: 'LOW',
      threat_score: 1,
      average_score: 1,
    }
  }
  const highlights = buildHighlights(ranked)
  const placeCounts = new Map()
  for (const item of highlights) {
    if (!item.place) continue
    placeCounts.set(item.place, (placeCounts.get(item.place) || 0) + 1)
  }
  const places = [...placeCounts.entries()].sort((a, b) => b[1] - a[1]).map(([place]) => place)
  const paragraphs = []
  const lead = highlights[0]
  if (lead) {
    const meta = [
      lead.source ? `Source: ${lead.source}` : '',
      lead.risk_score >= 4 ? `risk ${lead.risk_score}/5` : '',
      lead.place || '',
    ].filter(Boolean).join(' · ')
    paragraphs.push(`${headlineSentence(lead.title)}${meta ? ` (${meta})` : ''}`)
  }
  for (const row of highlights.slice(1, 3)) {
    if (!row || row.id === lead?.id) continue
    const title = clipWords(cleanText(row.title, 240), 160).replace(/[.!?\s]+$/, '')
    const tail = row.summary ? headlineSentence(clipWords(row.summary, 150)) : ''
    paragraphs.push(`${title}${row.source ? ` — ${row.source}.` : '.'}${tail ? ` ${tail}` : ''}`)
  }
  if (places.length) {
    paragraphs.push(`Places to watch: ${places.slice(0, 4).join(', ')}.`)
  }
  const bullets = highlights.slice(0, 4).map((row) => {
    const meta = [row.source, row.risk_score >= 4 ? `risk ${row.risk_score}/5` : ''].filter(Boolean).join(', ')
    return `${headlineSentence(row.title)}${meta ? ` (${meta})` : ''}`
  })
  const narrative = paragraphs.join('\n\n')
  return {
    summary: narrative,
    narrative,
    bullets,
    highlights,
    threat_level: agg.threat_level,
    threat_score: agg.threat_score,
    average_score: agg.average_score,
    high_risk_count: agg.high_risk_count,
    scored_items: agg.scored_items,
    sources: [...new Set(highlights.map((row) => row.source).filter(Boolean))],
  }
}

/** Web searches built from the real headline keywords, with irrelevant hits dropped. */
async function relevantWebContext(prioritized) {
  const queries = []
  const queryTokens = new Map()
  const webItems = prioritized.filter((row) => !isLowSignal(row))
  for (const item of (webItems.length ? webItems : prioritized).slice(0, 4)) {
    const clean = cleanText(item.title, 180)
    if (!clean) continue
    const keywords = wordsOf(clean).filter((word) => word.length >= 4)
    if (!keywords.length) continue
    let place = null
    try {
      place = pickHeadlinePlace(`${clean} ${cleanText(item.description || '', 160)}`)
    } catch (_) { place = null }
    const placeWords = place ? wordsOf(place.label) : []
    const placeInTitle = place && clean.toLowerCase().includes(String(place.label).toLowerCase())
    const query = placeInTitle
      ? `${place.label} ${keywords.filter((word) => !placeWords.includes(word)).slice(0, 3).join(' ')}`
      : keywords.slice(0, 4).join(' ')
    const text = query.trim()
    if (text.length < 8) continue
    const key = text.toLowerCase()
    if (queries.some((row) => row.key === key)) continue
    queries.push({ key, query: text })
    queryTokens.set(key, new Set([...keywords, ...placeWords]))
    if (queries.length >= 2) break
  }
  if (!queries.length) return { queries: [], results: [] }
  const settled = await Promise.allSettled(queries.map((row) => web.searchWeb(row.query, { limit: 3, pageLimit: 1 })))
  const results = []
  const seen = new Set()
  for (let i = 0; i < settled.length; i += 1) {
    const result = settled[i]
    if (result.status !== 'fulfilled') continue
    const tokens = queryTokens.get(queries[i].key) || new Set()
    for (const row of result.value?.results || []) {
      if (!row?.url || seen.has(row.url)) continue
      const text = `${row.title || ''} ${row.snippet || scrubTop(row.text)}`.toLowerCase()
      if (LOW_SIGNAL_TITLE.test(String(row.title || ''))) continue
      if (/(facebook|instagram|twitter|x\.com|tiktok|reddit|moomoo|seekingalpha|benzinga)/i.test(String(row.url || ''))) continue
      const rowTokens = new Set(wordsOf(text))
      let overlap = 0
      for (const token of tokens) {
        if (rowTokens.has(token)) overlap += 1
      }
      if (overlap < 2) continue
      seen.add(row.url)
      results.push(row)
      if (results.length >= 2) break
    }
    if (results.length >= 2) break
  }
  return { queries: queries.map((row) => row.query), results }
}

function scrubTop(value) {
  return String(value || '').slice(0, 600)
}

const PROMPT_PREFIX = `You are ThielBot, the senior intelligence analyst writing "ThielBot's Threat Summary" for the Good Palantir dashboard. Use only the articles below from the last 24 hours.

What matters:
- Lead with what actually happened: strikes, military movements, attacks, disasters, sanctions, elections, infrastructure, cyber incidents and diplomacy. Name the actors, places and numbers the articles give.
- Synthesize across sources and say why it matters. Do not copy headlines, do not list articles, and do not write about the media, bias, this prompt, your scoring or how you were trained.
- High-risk items (4–5) dominate. Items scored 1–2 are background only; ignore stock charts, product news, opinion columns and social chatter unless they are clearly the day's top story.
- Never invent facts, numbers or quotes. If the articles disagree, say so plainly. Omit any section that has no real development; never leave filler such as "no developments".

Output format (use these exact labels):
Daily Summary:
<2–4 sentences on the most consequential developments and why they matter.>
<Section — Middle East / USA / Asia / Europe / Russia/Ukraine / Economics / General Developments>: <1–2 sentences, only for sections with a real development.>

Threat Summary:
- 2–4 short bullets naming concrete follow-ups and what to watch next. Prefer risk 4–5 items.

Threat Level:
Return one of LOW, ELEVATED, HIGH, CRITICAL and a numeric value 1–5. Never use the word Guarded.
Bias the level toward the highest-weight evidence: many 4–5 items ⇒ HIGH or CRITICAL; a routine day stays near the item average. Compare with the score sheet when one is supplied.

Additional context rules:
- Mention the Doomsday Clock once as annual context with its date, never as a daily score.
- Use economy figures only when supplied; never invent values.
- Cite online search results as [W1], [W2] only when they directly support a sentence, and ignore unrelated hits.

Articles:

`

/**
 * Main: get tagged events from last 24h, score-rank, cluster, call LLM, parse.
 */
async function getThreatSummary() {
  const since = Date.now() - 24 * 60 * 60 * 1000
  let rows = getEventsWithAnyTagInTimeRange(THREAT_TAGS, since, 200)
  if (rows.length === 0) {
    rows = getEvents(200, since, null)
  }
  const articles = rows.map(withRiskScore)
  const clustered = clusterArticles(articles)
  const prioritized = prioritizeForPrompt(clustered)
  const sources = [...new Set(prioritized.map((a) => a.source))].slice(0, 20)
  const signalArticles = prioritized.filter((item) => !isLowSignal(item))
  const scoreAgg = aggregateThreatFromScores(signalArticles.length ? signalArticles : prioritized)

  if (prioritized.length === 0) {
    let doom = null
    let econ = null
    try {
      const [d, e] = await Promise.all([
        doomsdayClock.getDoomsdayClock().catch(() => null),
        economyService.getEconomy().catch(() => null),
      ])
      doom = d
      econ = e
    } catch (_) { /* optional */ }
    return {
      summary: 'No recent articles or events in the last 24 hours. The threat summary uses the same event pool as the search bar; run a map or feed load so the API has ingested news and OSINT first.',
      narrative: '',
      bullets: ['No recent geopolitical or conflict-related events to summarize.'],
      threat_level: 'LOW',
      threat_score: 1,
      average_score: 1,
      sources: [],
      high_risk_count: 0,
      timestamp: new Date().toISOString(),
      fallback: true,
      webSources: [],
      doomsdayClock: doom ? {
        secondsToMidnight: doom.secondsToMidnight,
        year: doom.year,
        setDate: doom.setDate,
        setDateText: doom.setDateText,
        nextAnnouncement: doom.nextAnnouncement,
        nextAnnouncementText: doom.nextAnnouncementText,
        source: doom.source,
        sourceUrl: doom.sourceUrl,
        fetchedAt: doom.fetchedAt,
        stale: Boolean(doom.stale),
      } : null,
      economy: econ?.ok ? {
        ok: true,
        indicators: econ.indicators,
        source: econ.source,
        sourceUrl: econ.sourceUrl,
        updatedAt: econ.updatedAt,
        stale: Boolean(econ.stale),
      } : null,
    }
  }

  let keywordTagHint = ''
  let keywordTags = []
  try {
    const kt = require('./keywordTags')
    keywordTags = kt.getKeywordTags()?.tags || []
    keywordTagHint = kt.formatTagsForPrompt(25)
  } catch (_) { /* optional */ }

  const promptArticles = signalArticles.length >= 8
    ? prioritized.filter((item) => !isLowSignal(item))
    : prioritized
  const inputText = buildInputFromArticles(promptArticles.slice(0, MAX_ARTICLES_FOR_PROMPT))
  const sheet = sheetSummary()
  const sheetHint = sheet.count
    ? `\nScore sheet from the last 3 days: ${sheet.count} records, average ${sheet.average}/5. Compare today with that norm. Do not restate headlines.\n`
    : '\nScore sheet: no records from the last 3 days yet.\n'
  const levelHint = scoreAgg.threat_level || 'number only'
  const scoreHint = `\n(Item score aggregate: average ${scoreAgg.average_score}/5, ${scoreAgg.high_risk_count} high-risk (4–5) of ${scoreAgg.scored_items}; suggested level ${levelHint}, floor ${scoreAgg.threat_score})\n`
  const tagBlock = keywordTagHint ? `\n${keywordTagHint}\nUse these recurring headline themes when weighing what dominates the day.\n` : '\n'
  // Wider context for ThielBot's Threat Summary: the live Doomsday Clock,
  // economy indicators, the latest X posts, video titles, earthquakes, and a
  // few targeted web searches around the strongest risk headlines.
  let doom = null
  let econ = null
  let webContext = { queries: [], results: [] }
  try {
    const [d, e] = await Promise.all([
      doomsdayClock.getDoomsdayClock().catch(() => null),
      economyService.getEconomy().catch(() => null),
    ])
    doom = d
    econ = e
  } catch (_) { /* optional */ }
  try {
    webContext = await relevantWebContext(prioritized)
  } catch (_) { webContext = { queries: [], results: [] } }

  const extra = []
  if (doom?.secondsToMidnight != null) {
    extra.push(
      `Doomsday Clock: ${doom.secondsToMidnight} seconds to midnight, set ${doom.setDateText || doom.setDate || 'by the Bulletin'}`
      + `${doom.nextAnnouncementText ? `, next announcement ${doom.nextAnnouncementText}` : ''}. `
      + 'This is an annual symbolic assessment. Use it as context, not as a daily event score, and mention it once.'
    )
  }
  if (econ?.ok && Array.isArray(econ.indicators) && econ.indicators.length) {
    extra.push(`Economy: ${econ.indicators.map((row) => `${row.label} ${row.display || row.value}${row.date ? ` (${row.date})` : ''}`).join('; ')}.`)
  }
  if (webContext.results.length) {
    extra.push('Online search results for the strongest risk headlines:')
    webContext.results.forEach((row, index) => {
      const text = String(row.text || row.snippet || '').replace(/\s+/g, ' ').trim().slice(0, 420)
      extra.push(`[W${index + 1}] ${row.title || row.source || 'Result'} — ${row.source || ''} — ${row.url}${text ? `\n${text}` : ''}`)
    })
    extra.push('Use the web results as additional context, with their source and date. Do not invent facts beyond them.')
  }
  const extraBlock = extra.length ? `\nAdditional context for this summary:\n${extra.join('\n')}\n` : ''
  const webSources = webContext.results.map((row, index) => ({
    id: `W${index + 1}`,
    title: String(row.title || row.source || 'Web result').slice(0, 220),
    source: String(row.source || '').slice(0, 80),
    url: String(row.url || '').slice(0, 700),
    snippet: String(row.snippet || row.text || '').replace(/\s+/g, ' ').trim().slice(0, 300),
  }))
  const extraResultFields = {
    doomsdayClock: doom ? {
      secondsToMidnight: doom.secondsToMidnight,
      year: doom.year,
      setDate: doom.setDate,
      setDateText: doom.setDateText,
      nextAnnouncement: doom.nextAnnouncement,
      nextAnnouncementText: doom.nextAnnouncementText,
      source: doom.source,
      sourceUrl: doom.sourceUrl,
      fetchedAt: doom.fetchedAt,
      stale: Boolean(doom.stale),
    } : null,
    economy: econ?.ok ? {
      ok: true,
      indicators: econ.indicators,
      source: econ.source,
      sourceUrl: econ.sourceUrl,
      updatedAt: econ.updatedAt,
      stale: Boolean(econ.stale),
    } : null,
    webSources,
  }

  const rawResponse = await callThreatModel(PROMPT_PREFIX + scoreHint + sheetHint + tagBlock + extraBlock + '\n' + inputText)
  const parsed = rawResponse ? parseThreatResponse(rawResponse) : null

  if (parsed && parsed.summary) {
    // Never under-report vs aggregate of item scores when model is soft
    let threat_score = parsed.threat_score
    let threat_level = parsed.threat_level
    if (scoreAgg.threat_score > threat_score && scoreAgg.high_risk_count > 0) {
      threat_score = Math.max(threat_score, Math.min(scoreAgg.threat_score, threat_score + 1))
      threat_level = publicThreatLevel(threat_score)
    }
    if (threat_level === 'GUARDED') threat_level = ''
    const highlights = buildHighlights(prioritized)
    const fallbackBullets = highlights.slice(0, 4).map((row) => (
      `${row.title}${row.summary ? ` — ${row.summary.slice(0, 170)}` : ''} (${row.source || 'source'})`
    ))
    return {
      summary: parsed.summary,
      narrative: parsed.narrative || '',
      bullets: parsed.bullets.length ? parsed.bullets : fallbackBullets,
      highlights,
      threat_level,
      threat_score,
      average_score: scoreAgg.average_score,
      sources,
      high_risk_count: scoreAgg.high_risk_count,
      scored_items: scoreAgg.scored_items,
      keyword_tags: keywordTags.slice(0, 20),
      top_risks: topRisksFrom(prioritized),
      timestamp: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      method: 'model',
      fallback: false,
      ...extraResultFields,
    }
  }

  const fallback = fallbackSummaryFromTitles(prioritized)
  const highlights = fallback.highlights || buildHighlights(prioritized)
  return {
    summary: fallback.summary,
    narrative: fallback.narrative || fallback.summary,
    bullets: fallback.bullets,
    highlights,
    threat_level: fallback.threat_level,
    threat_score: fallback.threat_score,
    average_score: fallback.average_score ?? scoreAgg.average_score,
    sources: [...new Set([...(fallback.sources || []), ...sources])].slice(0, 20),
    high_risk_count: fallback.high_risk_count ?? scoreAgg.high_risk_count,
    scored_items: scoreAgg.scored_items,
    keyword_tags: keywordTags.slice(0, 20),
    top_risks: topRisksFrom(prioritized),
    timestamp: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    method: 'digest',
    fallback: true,
    ...extraResultFields,
  }
}

module.exports = {
  getThreatSummary,
  THREAT_TAGS,
  clusterArticles,
  parseThreatResponse,
  fallbackSummaryFromTitles,
  buildHighlights,
  aggregateThreatFromScores,
  relevantWebContext,
  prioritizeForPrompt,
  withRiskScore,
}
