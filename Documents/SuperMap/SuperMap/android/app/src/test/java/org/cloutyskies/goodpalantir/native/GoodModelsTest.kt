package org.cloutyskies.goodpalantir.native

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

class GoodModelsTest {
    @Test
    fun parsesHomePayloadFromMobileHomeNative() {
        val raw = JSONObject(
            """
            {
              "threat": {
                "level": "HIGH",
                "narrative": "The wire is loud.",
                "average": 3.4,
                "highRisk": 2,
                "webSources": [{"id":"W1","title":"Wire","source":"wire.example","url":"https://wire.example","snippet":"s"}]
              },
              "doomsdayClock": {"secondsToMidnight": 85, "sourceUrl": "https://thebulletin.org/doomsday-clock/"},
              "economy": {"indicators": [{"id":"cpi","label":"CPI","display":"3.7%","date":"2026-11-01"}], "source":"FRED", "sourceUrl":"https://fred.stlouisfed.org/"},
              "markets": [{"symbol":"S&P 500","price":"727.39","change":"3.13%","changePercent":3.13}],
              "gas": {"national": 3.25, "weekEnding": "Dec 14"},
              "counts": {"cases": 2, "saved": 4, "unread": 1},
              "headlines": [{"id":"h1","title":"A headline","source":"GPN","url":"https://example.com","timeMs": 123}],
              "hazards": [{"id":"q1","title":"Quake","magnitude":"4.8","timeMs": 456}],
              "updatedMs": 999,
              "state": "live"
            }
            """.trimIndent(),
        )
        val data = parseHomeData(raw)
        assertEquals("HIGH", data.threatLevel)
        assertEquals(2, data.highRisk)
        assertNotNull(data.doomsdayClock)
        assertEquals(85, data.doomsdayClock?.secondsToMidnight)
        assertEquals(1, data.economy?.indicators?.size)
        assertEquals(1, data.markets.size)
        assertEquals(3.25, data.gas?.national ?: 0.0, 0.001)
        assertEquals(2, data.counts.cases)
        assertEquals("A headline", data.headlines.first().title)
        assertEquals("4.8", data.hazards.first().magnitude)
        assertEquals("live", data.state)
    }

    @Test
    fun parsesToolsAndResourcesPayload() {
        val tools = JSONArray("""[{"id":"forensics","title":"Media Forensics","desc":"Local bench","native":"forensics"}]""")
        val sections = JSONArray("""[{"id":"osint","title":"OSINT","items":[{"name":"Example","url":"https://example.com","desc":"A link","embed":false}]}]""")
        val data = parseToolsData(tools, sections)
        assertEquals(1, data.tools.size)
        assertTrue(data.tools.first().isForensics)
        assertEquals("Example", data.sections.first().items.first().name)
    }

    @Test
    fun parsesHandoverBlocksFromMarkdownParser() {
        val raw = JSONArray(
            """
            [
              {"type":"heading","level":1,"text":"Handover"},
              {"type":"paragraph","text":"Read **this** and [the notes](https://example.com)."},
              {"type":"list","items":[{"ordered":false,"depth":0,"text":"First"},{"ordered":false,"depth":1,"text":"Nested"}]},
              {"type":"code","lines":["line one","line two"]},
              {"type":"rule"}
            ]
            """.trimIndent(),
        )
        val blocks = parseHandoverBlocks(raw)
        assertEquals(5, blocks.size)
        assertEquals("Handover", (blocks[0] as HandoverBlock.Heading).text)
        assertEquals("Read this and the notes (https://example.com).", goodInlineText((blocks[1] as HandoverBlock.Paragraph).text))
        assertEquals(2, (blocks[2] as HandoverBlock.Bullets).items.size)
        assertEquals(2, (blocks[3] as HandoverBlock.Code).lines.size)
        assertEquals(HandoverBlock.Rule, blocks[4])
    }

    @Test
    fun parsesSearchPayloadAndKeepsPlacesWithCoordinates() {
        val raw = JSONObject(
            """
            {
              "query": "cuba",
              "state": "ready",
              "sections": [{"id":"news","title":"News","subtitle":"GPN","path":"/news"}],
              "records": [{"id":"r1","title":"Record","source":"GPN","summary":"s","url":"https://example.com","kind":"news"}],
              "places": [{"id":"p1","name":"Cuba","lat":21.5,"lon":-80.0},{"id":"p2","name":"Broken","lat":"x","lon":0}]
            }
            """.trimIndent(),
        )
        val data = parseSearchData(raw)
        assertEquals("cuba", data.query)
        assertEquals(1, data.sections.size)
        assertEquals(1, data.records.size)
        assertEquals(1, data.places.size)
        assertEquals("Cuba", data.places.first().name)
        assertFalse(data.state == "idle")
    }
}
