package com.treinomd.app

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.OpenableColumns
import java.io.ByteArrayOutputStream
import java.nio.charset.StandardCharsets

data class ImportedMarkdown(
    val filename: String,
    val content: String
)

/**
 * Safely reads Markdown/plain-text imports from ACTION_VIEW (content://) and ACTION_SEND intents
 * with a strict 2 MB size cap and UTF-8 boundary-safe truncation.
 */
object ExternalImportHelper {

    const val MAX_IMPORT_BYTES = 2 * 1024 * 1024

    fun readFromIntent(context: Context, intent: Intent?): ImportedMarkdown? {
        if (intent == null) return null
        return when (intent.action) {
            Intent.ACTION_VIEW -> {
                val uri = intent.data ?: return null
                if (uri.scheme != "content") return null
                readUri(context, uri)
            }
            Intent.ACTION_SEND -> {
                val streamUri = extractStreamUri(intent)
                if (streamUri != null) {
                    readUri(context, streamUri)
                } else {
                    val sharedText = intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString()
                        ?.takeIf { it.isNotBlank() } ?: return null
                    val rawTitle = intent.getStringExtra(Intent.EXTRA_SUBJECT)
                        ?: intent.getStringExtra(Intent.EXTRA_TITLE)
                        ?: "Treino compartilhado"
                    val truncated = truncateUtf8(sharedText.toByteArray(StandardCharsets.UTF_8), MAX_IMPORT_BYTES)
                    ImportedMarkdown(sanitizeFilename(rawTitle), truncated)
                }
            }
            else -> null
        }
    }

    @Suppress("DEPRECATION")
    private fun extractStreamUri(intent: Intent): Uri? {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
        } else {
            intent.getParcelableExtra(Intent.EXTRA_STREAM)
        }
    }

    private fun readUri(context: Context, uri: Uri): ImportedMarkdown? {
        return try {
            val bytes = context.contentResolver.openInputStream(uri)?.use { input ->
                val out = ByteArrayOutputStream()
                val buffer = ByteArray(8192)
                var total = 0
                while (total < MAX_IMPORT_BYTES) {
                    val toRead = minOf(buffer.size, MAX_IMPORT_BYTES - total)
                    val read = input.read(buffer, 0, toRead)
                    if (read <= 0) break
                    out.write(buffer, 0, read)
                    total += read
                }
                out.toByteArray()
            } ?: return null

            val content = truncateUtf8(bytes, MAX_IMPORT_BYTES)
            if (content.isBlank()) return null
            val name = queryDisplayName(context, uri) ?: "Treino importado"
            ImportedMarkdown(sanitizeFilename(name), content)
        } catch (_: Throwable) {
            null
        }
    }

    private fun queryDisplayName(context: Context, uri: Uri): String? {
        return try {
            context.contentResolver.query(
                uri,
                arrayOf(OpenableColumns.DISPLAY_NAME),
                null,
                null,
                null
            )?.use { cursor ->
                if (cursor.moveToFirst()) {
                    val idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    if (idx >= 0) cursor.getString(idx) else null
                } else {
                    null
                }
            }
        } catch (_: Throwable) {
            null
        }
    }

    private fun sanitizeFilename(raw: String): String {
        val cleaned = raw
            .substringAfterLast('/')
            .substringAfterLast('\\')
            .replace(Regex("[\\r\\n\\t\\u0000-\\u001F]"), " ")
            .trim()
        return cleaned.ifBlank { "Treino importado" }.take(120)
    }

    private fun truncateUtf8(bytes: ByteArray, maxBytes: Int): String {
        var end = minOf(bytes.size, maxBytes)
        if (end < bytes.size) {
            // Walk back out of any UTF-8 continuation bytes (10xxxxxx).
            while (end > 0 && (bytes[end].toInt() and 0xC0) == 0x80) {
                end--
            }
        }
        return String(bytes, 0, end, StandardCharsets.UTF_8)
    }
}
