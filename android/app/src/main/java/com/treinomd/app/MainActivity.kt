package com.treinomd.app

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.JsResult
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.Toast
import android.window.OnBackInvokedCallback
import android.window.OnBackInvokedDispatcher
import androidx.core.app.NotificationManagerCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewAssetLoader
import org.json.JSONObject
import java.nio.charset.StandardCharsets
import java.util.concurrent.Executors

/**
 * Lightweight single-Activity host for the offline-first Treino MD PWA.
 * Extends android.app.Activity directly to avoid heavy UI library dependencies.
 */
class MainActivity : Activity() {

    private lateinit var rootContainer: FrameLayout
    private lateinit var assetLoader: WebViewAssetLoader
    private var webView: WebView? = null
    private var isWebAppReady = false
    private var pendingImport: ImportedMarkdown? = null
    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    private var pendingSaveContent: String? = null
    private var backCallback: OnBackInvokedCallback? = null

    private val ioExecutor = Executors.newSingleThreadExecutor()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        WindowCompat.setDecorFitsSystemWindows(window, false)
        window.decorView.setBackgroundColor(BG_DARK)
        WindowCompat.getInsetsController(window, window.decorView).apply {
            isAppearanceLightStatusBars = false
            isAppearanceLightNavigationBars = false
        }

        rootContainer = FrameLayout(this).apply {
            setBackgroundColor(BG_DARK)
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        }
        setContentView(rootContainer)

        ViewCompat.setOnApplyWindowInsetsListener(rootContainer) { view, windowInsets ->
            val insets = windowInsets.getInsets(
                WindowInsetsCompat.Type.systemBars() or
                    WindowInsetsCompat.Type.displayCutout() or
                    WindowInsetsCompat.Type.ime()
            )
            view.setPadding(insets.left, insets.top, insets.right, insets.bottom)
            WindowInsetsCompat.CONSUMED
        }

        assetLoader = WebViewAssetLoader.Builder()
            .setDomain(APP_ASSETS_DOMAIN)
            .addPathHandler("/", WwwAssetsPathHandler(this))
            .build()

        registerBackInvokedCallback()
        attachFreshWebView()
        handleIncomingIntent(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIncomingIntent(intent)
    }

    override fun onResume() {
        super.onResume()
        AppForegroundTracker.setActivityResumed(true)
        RestTimerService.cancelDoneNotification(applicationContext)
        AppForegroundTracker.setSkipRestListener {
            runOnUiThread {
                evalJs("window.__treinoApp && window.__treinoApp.skipRest && window.__treinoApp.skipRest();")
            }
        }
        webView?.onResume()
        if (isWebAppReady) {
            if (AppForegroundTracker.consumePendingSkipRest()) {
                evalJs("window.__treinoApp && window.__treinoApp.skipRest && window.__treinoApp.skipRest();")
            }
            evalJs("window.__treinoApp && window.__treinoApp.syncAfterResume && window.__treinoApp.syncAfterResume();")
        }
    }

    override fun onPause() {
        AppForegroundTracker.setActivityResumed(false)
        AppForegroundTracker.setSkipRestListener(null)
        webView?.onPause()
        super.onPause()
    }

    override fun onDestroy() {
        unregisterBackInvokedCallback()
        filePathCallback?.onReceiveValue(null)
        filePathCallback = null
        destroyWebView()
        ioExecutor.shutdownNow()
        super.onDestroy()
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        dispatchBackToWebApp()
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        when (requestCode) {
            REQ_FILE_CHOOSER -> {
                val callback = filePathCallback ?: return
                filePathCallback = null
                val uris = if (resultCode == RESULT_OK && data != null) {
                    val clip = data.clipData
                    when {
                        data.data != null -> arrayOf(data.data!!)
                        clip != null && clip.itemCount > 0 ->
                            Array(clip.itemCount) { i -> clip.getItemAt(i).uri }
                        else -> emptyArray()
                    }
                } else {
                    emptyArray()
                }
                callback.onReceiveValue(if (uris.isNotEmpty()) uris else null)
            }
            REQ_CREATE_DOCUMENT -> {
                val content = pendingSaveContent
                pendingSaveContent = null
                if (resultCode != RESULT_OK || data?.data == null || content == null) {
                    notifyFileSaved("cancelled", "")
                    return
                }
                val uri = data.data!!
                ioExecutor.execute {
                    try {
                        contentResolver.openOutputStream(uri, "wt")?.use { out ->
                            out.write(content.toByteArray(StandardCharsets.UTF_8))
                            out.flush()
                        } ?: throw IllegalStateException("Stream nula")
                        runOnUiThread { notifyFileSaved("saved", "") }
                    } catch (e: Throwable) {
                        runOnUiThread {
                            notifyFileSaved("error", e.message ?: "Falha ao salvar")
                        }
                    }
                }
            }
        }
    }

    fun onWebAppReady() {
        isWebAppReady = true
        if (AppForegroundTracker.consumePendingSkipRest()) {
            evalJs("window.__treinoApp && window.__treinoApp.skipRest && window.__treinoApp.skipRest();")
        }
        val queued = pendingImport
        if (queued != null) {
            pendingImport = null
            deliverImportToJs(queued)
        }
    }

    fun setKeepScreenOnEnabled(enabled: Boolean) {
        if (enabled) {
            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            maybeShowNotificationRationale()
        } else {
            window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
    }

    fun launchSaveTextFile(filename: String, mimeType: String, content: String) {
        pendingSaveContent = content
        val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = mimeType
            putExtra(Intent.EXTRA_TITLE, filename)
        }
        try {
            startActivityForResult(intent, REQ_CREATE_DOCUMENT)
        } catch (e: Throwable) {
            pendingSaveContent = null
            notifyFileSaved("error", e.message ?: "Não foi possível abrir o seletor de destino")
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun attachFreshWebView() {
        destroyWebView()
        isWebAppReady = false

        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)

        val view = WebView(this).apply {
            setBackgroundColor(BG_DARK)
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
            overScrollMode = WebView.OVER_SCROLL_NEVER

            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                mediaPlaybackRequiresUserGesture = false

                // Strict offline & filesystem hardening.
                allowFileAccess = false
                allowContentAccess = false
                @Suppress("DEPRECATION")
                allowFileAccessFromFileURLs = false
                @Suppress("DEPRECATION")
                allowUniversalAccessFromFileURLs = false
                blockNetworkLoads = true
                setGeolocationEnabled(false)
                mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW

                setSupportZoom(false)
                builtInZoomControls = false
                displayZoomControls = false
                cacheMode = WebSettings.LOAD_NO_CACHE
            }

            addJavascriptInterface(AndroidBridge(this@MainActivity), "TreinoAndroid")
            webViewClient = createWebViewClient()
            webChromeClient = createWebChromeClient()
        }

        webView = view
        rootContainer.addView(view)
        view.loadUrl(APP_START_URL)
    }

    private fun destroyWebView() {
        webView?.let { wv ->
            try {
                rootContainer.removeView(wv)
                wv.stopLoading()
                wv.removeJavascriptInterface("TreinoAndroid")
                wv.destroy()
            } catch (_: Throwable) {
            }
        }
        webView = null
    }

    private fun createWebViewClient(): WebViewClient = object : WebViewClient() {
        override fun shouldInterceptRequest(
            view: WebView,
            request: WebResourceRequest
        ): WebResourceResponse? {
            if (request.url.scheme == "https" && request.url.host == APP_ASSETS_DOMAIN) {
                return assetLoader.shouldInterceptRequest(request.url)
            }
            return null
        }

        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            val uri = request.url
            if (uri.scheme == "https" && uri.host == APP_ASSETS_DOMAIN) {
                return false
            }
            if (request.hasGesture() && uri.scheme == "https") {
                try {
                    startActivity(Intent(Intent.ACTION_VIEW, uri))
                } catch (_: Throwable) {
                    Toast.makeText(
                        this@MainActivity,
                        getString(R.string.external_link_blocked),
                        Toast.LENGTH_SHORT
                    ).show()
                }
            }
            return true
        }

        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            if (view === webView) {
                runOnUiThread { attachFreshWebView() }
            }
            return true
        }
    }

    private fun createWebChromeClient(): WebChromeClient = object : WebChromeClient() {
        override fun onJsAlert(
            view: WebView,
            url: String,
            message: String,
            result: JsResult
        ): Boolean {
            AlertDialog.Builder(this@MainActivity, android.R.style.Theme_DeviceDefault_Dialog_Alert)
                .setTitle(R.string.app_name)
                .setMessage(message)
                .setPositiveButton(android.R.string.ok) { _, _ -> result.confirm() }
                .setOnCancelListener { result.cancel() }
                .show()
            return true
        }

        override fun onJsConfirm(
            view: WebView,
            url: String,
            message: String,
            result: JsResult
        ): Boolean {
            AlertDialog.Builder(this@MainActivity, android.R.style.Theme_DeviceDefault_Dialog_Alert)
                .setTitle(R.string.app_name)
                .setMessage(message)
                .setPositiveButton(android.R.string.ok) { _, _ -> result.confirm() }
                .setNegativeButton(android.R.string.cancel) { _, _ -> result.cancel() }
                .setOnCancelListener { result.cancel() }
                .show()
            return true
        }

        override fun onShowFileChooser(
            webView: WebView,
            callback: ValueCallback<Array<Uri>>,
            fileChooserParams: FileChooserParams
        ): Boolean {
            filePathCallback?.onReceiveValue(null)
            filePathCallback = callback

            val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                addCategory(Intent.CATEGORY_OPENABLE)
                type = "*/*"
                putExtra(
                    Intent.EXTRA_MIME_TYPES,
                    arrayOf(
                        "text/markdown",
                        "text/x-markdown",
                        "application/markdown",
                        "text/plain",
                        "application/json",
                        "application/octet-stream"
                    )
                )
            }

            return try {
                startActivityForResult(
                    Intent.createChooser(intent, getString(R.string.import_chooser_title)),
                    REQ_FILE_CHOOSER
                )
                true
            } catch (_: Throwable) {
                filePathCallback = null
                false
            }
        }
    }

    private fun handleIncomingIntent(intent: Intent?) {
        val action = intent?.action ?: return
        if (action != Intent.ACTION_VIEW && action != Intent.ACTION_SEND) return

        ioExecutor.execute {
            val imported = ExternalImportHelper.readFromIntent(applicationContext, intent) ?: return@execute
            runOnUiThread {
                if (isWebAppReady) {
                    deliverImportToJs(imported)
                } else {
                    pendingImport = imported
                }
            }
        }
    }

    private fun deliverImportToJs(imported: ImportedMarkdown) {
        val qName = JSONObject.quote(imported.filename)
        val qContent = JSONObject.quote(imported.content)
        evalJs("window.__treinoApp && window.__treinoApp.importMarkdown && window.__treinoApp.importMarkdown($qName, $qContent);")
    }

    private fun notifyFileSaved(status: String, detail: String) {
        val qStatus = JSONObject.quote(status)
        val qDetail = JSONObject.quote(detail)
        evalJs("window.__treinoFileSaved && window.__treinoFileSaved($qStatus, $qDetail);")
    }

    fun areNotificationsEnabled(): Boolean {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                return false
            }
        }
        return NotificationManagerCompat.from(this).areNotificationsEnabled()
    }

    fun requestOrOpenNotificationSettings() {
        if (areNotificationsEnabled()) {
            evalJs("window.__treinoApp && window.__treinoApp.syncAfterResume && window.__treinoApp.syncAfterResume();")
            return
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            val prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
            val alreadyPromptedSystem = prefs.getBoolean(KEY_NOTIF_SYSTEM_ASKED, false)
            if (!alreadyPromptedSystem || shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS)) {
                prefs.edit().putBoolean(KEY_NOTIF_SYSTEM_ASKED, true).apply()
                requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), REQ_NOTIF_PERMISSION)
                return
            }
        }
        openAppNotificationSettings()
    }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>,
        grantResults: IntArray
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == REQ_NOTIF_PERMISSION && isWebAppReady) {
            evalJs("window.__treinoApp && window.__treinoApp.syncAfterResume && window.__treinoApp.syncAfterResume();")
        }
    }

    private fun openAppNotificationSettings() {
        val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
                putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
            }
        } else {
            Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                data = Uri.fromParts("package", packageName, null)
            }
        }
        try {
            startActivity(intent)
        } catch (_: Throwable) {
            val fallback = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                data = Uri.fromParts("package", packageName, null)
            }
            try {
                startActivity(fallback)
            } catch (_: Throwable) {
            }
        }
    }

    private fun maybeShowNotificationRationale() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
        if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) return

        val prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
        if (prefs.getBoolean(KEY_NOTIF_RATIONALE_SHOWN, false)) return
        prefs.edit().putBoolean(KEY_NOTIF_RATIONALE_SHOWN, true).apply()

        AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
            .setTitle(R.string.notif_rationale_title)
            .setMessage(R.string.notif_rationale_message)
            .setPositiveButton(R.string.notif_rationale_allow) { _, _ ->
                prefs.edit().putBoolean(KEY_NOTIF_SYSTEM_ASKED, true).apply()
                requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), REQ_NOTIF_PERMISSION)
            }
            .setNegativeButton(R.string.notif_rationale_later, null)
            .show()
    }

    private fun registerBackInvokedCallback() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
        val callback = OnBackInvokedCallback { dispatchBackToWebApp() }
        backCallback = callback
        onBackInvokedDispatcher.registerOnBackInvokedCallback(
            OnBackInvokedDispatcher.PRIORITY_DEFAULT,
            callback
        )
    }

    private fun unregisterBackInvokedCallback() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
        backCallback?.let {
            try {
                onBackInvokedDispatcher.unregisterOnBackInvokedCallback(it)
            } catch (_: Throwable) {
            }
        }
        backCallback = null
    }

    private fun dispatchBackToWebApp() {
        val wv = webView
        if (wv == null || !isWebAppReady) {
            moveTaskToBack(true)
            return
        }
        wv.evaluateJavascript(
            "(function(){try{return !!(window.__treinoApp && window.__treinoApp.handleBack());}catch(e){return false;}})()"
        ) { result ->
            if (result != "true") {
                moveTaskToBack(true)
            }
        }
    }

    private fun evalJs(script: String) {
        webView?.evaluateJavascript(script, null)
    }

    companion object {
        private const val APP_ASSETS_DOMAIN = "appassets.androidplatform.net"
        private const val APP_START_URL = "https://$APP_ASSETS_DOMAIN/index.html"
        private const val PREFS_NAME = "treino_md_native_prefs"
        private const val KEY_NOTIF_RATIONALE_SHOWN = "notif_rationale_shown"
        private const val KEY_NOTIF_SYSTEM_ASKED = "notif_system_asked"
        private const val REQ_FILE_CHOOSER = 3001
        private const val REQ_CREATE_DOCUMENT = 3002
        private const val REQ_NOTIF_PERMISSION = 3003
        private val BG_DARK = Color.parseColor("#090A0C")
    }
}
