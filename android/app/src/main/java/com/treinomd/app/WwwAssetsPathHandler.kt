package com.treinomd.app

import android.content.Context
import android.webkit.WebResourceResponse
import androidx.webkit.WebViewAssetLoader
import java.io.IOException

/**
 * Serves packaged PWA files from `assets/www/` under the virtual HTTPS origin
 * `https://appassets.androidplatform.net/` with strict path sanitization and no-store caching.
 */
class WwwAssetsPathHandler(context: Context) : WebViewAssetLoader.PathHandler {

    private val appContext = context.applicationContext

    override fun handle(path: String): WebResourceResponse? {
        val raw = path.trimStart('/')
        val normalized = if (raw.isEmpty() || raw.endsWith('/')) "${raw}index.html" else raw

        if (normalized.contains("..") || normalized.contains('\\') || normalized.startsWith('/')) {
            return notFound()
        }

        val assetPath = "www/$normalized"
        return try {
            val stream = appContext.assets.open(assetPath)
            val mime = guessMimeType(normalized)
            val encoding = if (isTextMime(mime)) "UTF-8" else null
            WebResourceResponse(
                mime,
                encoding,
                200,
                "OK",
                mapOf("Cache-Control" to "no-store"),
                stream
            )
        } catch (_: IOException) {
            null
        }
    }

    private fun notFound(): WebResourceResponse =
        WebResourceResponse(
            "text/plain",
            "UTF-8",
            404,
            "Not Found",
            mapOf("Cache-Control" to "no-store"),
            "Not Found".byteInputStream(Charsets.UTF_8)
        )

    private fun guessMimeType(path: String): String {
        val ext = path.substringAfterLast('.', "").lowercase()
        return when (ext) {
            "html", "htm" -> "text/html"
            "js", "mjs" -> "application/javascript"
            "css" -> "text/css"
            "json" -> "application/json"
            "svg" -> "image/svg+xml"
            "png" -> "image/png"
            "jpg", "jpeg" -> "image/jpeg"
            "webp" -> "image/webp"
            "wav" -> "audio/wav"
            "ico" -> "image/x-icon"
            else -> "application/octet-stream"
        }
    }

    private fun isTextMime(mime: String): Boolean =
        mime.startsWith("text/") ||
            mime == "application/javascript" ||
            mime == "application/json" ||
            mime == "image/svg+xml"
}
