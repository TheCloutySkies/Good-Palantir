package org.cloutyskies.goodpalantir.native

import android.content.Context
import android.content.Intent
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import java.io.File

private fun shareHandover(context: Context, title: String, text: String) {
    val name = if (title.lowercase().endsWith(".md")) title.lowercase() else "handover.md"
    try {
        val folder = File(context.cacheDir, "handover").apply { mkdirs() }
        val file = File(folder, name)
        file.writeText(text)
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
        val intent = Intent(Intent.ACTION_SEND).apply {
            type = "text/markdown"
            putExtra(Intent.EXTRA_STREAM, uri)
            putExtra(Intent.EXTRA_SUBJECT, title)
            putExtra(Intent.EXTRA_TEXT, text)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        context.startActivity(Intent.createChooser(intent, "Share the handover note"))
    } catch (_: Exception) {
        // The note still reads on the page.
    }
}

@Composable
fun HandoverScreen(onClose: () -> Unit) {
    val context = LocalContext.current
    val title = HandoverStore.title
    val text = HandoverStore.text
    val blocks = HandoverStore.blocks
    val save = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("text/markdown")) { uri ->
        if (uri != null) {
            try {
                context.contentResolver.openOutputStream(uri)?.use { stream -> stream.write(text.toByteArray(Charsets.UTF_8)) }
            } catch (_: Exception) {
                // Keep the note visible if the chosen folder refuses the write.
            }
        }
    }

    GoodScreen(
        topBar = {
            GoodTopBar(
                title = title,
                leading = {
                    Row(
                        modifier = Modifier.clickable(onClick = onClose).padding(horizontal = 4.dp, vertical = 12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(3.dp),
                    ) {
                        Text("‹", color = GoodStyle.blue, fontSize = goodSp(20f), fontWeight = FontWeight.Bold)
                        Text("Back", color = GoodStyle.blue, fontSize = goodSp(15f), fontWeight = FontWeight.SemiBold)
                    }
                },
                trailing = {
                    GoodBarButton("↓", "Download .md") {
                        save.launch(if (title.lowercase().endsWith(".md")) title.lowercase() else "handover.md")
                    }
                    GoodBarButton("⤴", "Share the handover note") { shareHandover(context, title, text) }
                },
            )
        },
    ) {
        LazyColumn(
            modifier = Modifier.weight(1f).fillMaxWidth(),
            contentPadding = PaddingValues(horizontal = 18.dp, vertical = 16.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            if (blocks.isEmpty()) {
                item(key = "handover-text") {
                    Text(text, color = GoodStyle.ink, fontSize = goodSp(15f), lineHeight = goodSp(22f))
                }
            } else {
                blocks.forEachIndexed { index, block ->
                    item(key = "handover-$index") {
                        HandoverBlockView(block)
                    }
                }
            }
            item(key = "handover-end") { Spacer(Modifier.height(28.dp)) }
        }
    }
}

@Composable
private fun HandoverBlockView(block: HandoverBlock) {
    when (block) {
        is HandoverBlock.Heading -> Text(
            text = goodInlineText(block.text),
            color = GoodStyle.ink,
            fontSize = goodSp(
                when (block.level) {
                    1 -> 26f
                    2 -> 21f
                    else -> 17f
                },
            ),
            fontWeight = FontWeight.Bold,
            lineHeight = goodSp(31f),
            modifier = Modifier.fillMaxWidth().padding(top = if (block.level == 1) 4.dp else 8.dp),
        )
        is HandoverBlock.Paragraph -> Text(
            text = goodInlineText(block.text),
            color = GoodStyle.ink,
            fontSize = goodSp(15f),
            lineHeight = goodSp(22f),
            modifier = Modifier.fillMaxWidth(),
        )
        is HandoverBlock.Quote -> Row(
            modifier = Modifier.fillMaxWidth().padding(vertical = 2.dp),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
            verticalAlignment = Alignment.Top,
        ) {
            Box(Modifier.width(3.dp).height(24.dp).background(GoodStyle.blue, RoundedCornerShape(2.dp)))
            Text(
                text = goodInlineText(block.text),
                color = GoodStyle.dim,
                fontSize = goodSp(15f),
                lineHeight = goodSp(21f),
                modifier = Modifier.weight(1f),
            )
        }
        is HandoverBlock.Code -> Box(
            modifier = Modifier
                .fillMaxWidth()
                .background(GoodStyle.card2, RoundedCornerShape(12.dp))
                .padding(12.dp),
        ) {
            Text(
                text = block.lines.joinToString("\n"),
                color = GoodStyle.ink,
                fontSize = goodSp(13f),
                fontFamily = FontFamily.Monospace,
                modifier = Modifier.horizontalScroll(rememberScrollState()),
            )
        }
        HandoverBlock.Rule -> GoodDivider()
        is HandoverBlock.Bullets -> HandoverBullets(block.items)
    }
}

@Composable
private fun HandoverBullets(items: List<HandoverListItem>) {
    val counters = mutableMapOf<Int, Int>()
    Column(verticalArrangement = Arrangement.spacedBy(7.dp)) {
        items.forEach { item ->
            val marker = if (item.ordered) {
                val next = (counters[item.depth] ?: 0) + 1
                counters[item.depth] = next
                "$next."
            } else {
                "•"
            }
            Row(
                modifier = Modifier.fillMaxWidth().padding(start = (item.depth * 14).dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.Top,
            ) {
                Text(
                    marker,
                    color = GoodStyle.blue,
                    fontSize = goodSp(14f),
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.width(22.dp),
                )
                Text(
                    goodInlineText(item.text),
                    color = GoodStyle.ink,
                    fontSize = goodSp(15f),
                    lineHeight = goodSp(21f),
                    modifier = Modifier.weight(1f),
                )
            }
        }
    }
}
