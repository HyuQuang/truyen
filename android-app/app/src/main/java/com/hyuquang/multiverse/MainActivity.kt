package com.hyuquang.multiverse

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.res.ColorStateList
import android.graphics.Bitmap
import android.graphics.Color
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Message
import android.view.View
import android.view.WindowManager
import android.view.animation.DecelerateInterpolator
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.ImageButton
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import androidx.browser.customtabs.CustomTabColorSchemeParams
import androidx.browser.customtabs.CustomTabsIntent
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat

class MainActivity : AppCompatActivity() {

    companion object {
        private const val APP_HOME_URL = "https://hyuquang.github.io/truyen/?source=android_apk"
        private const val APP_UA_TOKEN = "HyuMultiverseAndroid/1.0"
        private const val APP_VERSION = "1.0.0"
        private const val SPLASH_FADE_MS = 260L

        private val IN_APP_HOSTS = setOf(
            "hyuquang.github.io",
            "huy-truyen.firebaseapp.com",
            "huy-truyen.web.app",
            "huy-truyen-default-rtdb.firebaseio.com",
            "accounts.google.com",
            "accounts.google.com.vn",
            "accounts.youtube.com",
            "apis.google.com",
            "gds.google.com",
            "myaccount.google.com"
        )
    }

    private data class ThemeSpec(
        val key: String,
        val canvasColor: Int,
        val surfaceColor: Int,
        val borderColor: Int,
        val inkPrimaryColor: Int,
        val inkMutedColor: Int,
        val progressColor: Int,
        val isLight: Boolean,
        val useCinemaGradientProgress: Boolean = false
    )

    private lateinit var rootContainer: FrameLayout
    private lateinit var webView: WebView
    private lateinit var topProgressBar: ProgressBar
    private lateinit var splashOverlay: LinearLayout
    private lateinit var offlineOverlay: LinearLayout
    private lateinit var offlineDiagnostics: TextView
    private lateinit var oauthOverlay: LinearLayout
    private lateinit var oauthHeaderBar: LinearLayout
    private lateinit var oauthHeaderDivider: View
    private lateinit var oauthLockIcon: ImageView
    private lateinit var oauthTitleLabel: TextView
    private lateinit var oauthHostLabel: TextView
    private lateinit var btnCloseOAuth: ImageButton
    private lateinit var oauthProgressBar: ProgressBar
    private lateinit var oauthWebViewContainer: FrameLayout
    private lateinit var fullscreenContainer: FrameLayout

    private var activePopupWebView: WebView? = null
    private var customFullscreenView: View? = null
    private var customFullscreenCallback: WebChromeClient.CustomViewCallback? = null
    private var lastBackPressMs: Long = 0L
    private var mainFrameLoadFailed = false
    private var splashFadeInProgress = false
    // Initialize splash chrome in Velvet Dark ("cinema-dark", #0F0F11) to avoid a jarring
    // blinding white flash during nighttime launches. Once the web document commits,
    // syncInitialThemeFromWeb() and HyuAndroidBridge.setSystemTheme() immediately adapt
    // status/navigation bars and light/dark system icons to "cinema-light" (#EEF1FB) or
    // whichever active theme the user selected.
    private var currentThemeSpec: ThemeSpec = resolveThemeSpec("cinema-dark")

    inner class HyuAndroidBridge {
        @JavascriptInterface
        fun setSystemTheme(theme: String?) {
            val normalized = theme?.trim()?.lowercase()?.takeIf { it.isNotEmpty() } ?: "cinema-light"
            runOnUiThread {
                val currentUrl = webView.url
                if (!isFinishing && !isDestroyed &&
                    currentUrl != null &&
                    currentUrl.startsWith("https://hyuquang.github.io/truyen/")
                ) {
                    applySystemTheme(normalized)
                }
            }
        }

        @JavascriptInterface
        fun getCurrentTheme(): String = currentThemeSpec.key

        @JavascriptInterface
        fun getAppVersion(): String = APP_VERSION
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        rootContainer = findViewById(R.id.rootContainer)
        webView = findViewById(R.id.webView)
        topProgressBar = findViewById(R.id.topProgressBar)
        splashOverlay = findViewById(R.id.splashOverlay)
        offlineOverlay = findViewById(R.id.offlineOverlay)
        offlineDiagnostics = findViewById(R.id.offlineDiagnostics)
        oauthOverlay = findViewById(R.id.oauthOverlay)
        oauthHeaderBar = findViewById(R.id.oauthHeaderBar)
        oauthHeaderDivider = findViewById(R.id.oauthHeaderDivider)
        oauthLockIcon = findViewById(R.id.oauthLockIcon)
        oauthTitleLabel = findViewById(R.id.oauthTitleLabel)
        oauthHostLabel = findViewById(R.id.oauthHostLabel)
        btnCloseOAuth = findViewById(R.id.btnCloseOAuth)
        oauthProgressBar = findViewById(R.id.oauthProgressBar)
        oauthWebViewContainer = findViewById(R.id.oauthWebViewContainer)
        fullscreenContainer = findViewById(R.id.fullscreenContainer)

        // Keep launch splash in Velvet Dark (#0F0F11) until web commits and syncs active theme
        applySystemTheme("cinema-dark")

        findViewById<Button>(R.id.btnRetryOffline).setOnClickListener {
            retryFromOffline()
        }

        btnCloseOAuth.setOnClickListener {
            dismissOAuthPopup()
        }

        configureWebView()
        setupBackNavigation()

        val restored = if (savedInstanceState != null) webView.restoreState(savedInstanceState) else null
        if (restored == null) {
            webView.loadUrl(APP_HOME_URL)
        } else if (webView.progress == 100) {
            syncInitialThemeFromWeb(webView)
            fadeOutSplash()
        }
    }

    private fun cinemaLightThemeSpec(): ThemeSpec = ThemeSpec(
        key = "cinema-light",
        canvasColor = Color.parseColor("#EEF1FB"),
        surfaceColor = Color.parseColor("#FFFFFF"),
        borderColor = Color.parseColor("#E2E5F2"),
        inkPrimaryColor = Color.parseColor("#1A1F3C"),
        inkMutedColor = Color.parseColor("#646B8C"),
        progressColor = Color.parseColor("#5B4CF0"),
        isLight = true,
        useCinemaGradientProgress = true
    )

    private fun resolveThemeSpec(themeKey: String): ThemeSpec {
        return when (themeKey.trim().lowercase()) {
            "cinema-light", "frosted-light" -> cinemaLightThemeSpec()
            "cinema-dark", "onyx", "velvet-dark", "dark" -> ThemeSpec(
                key = "cinema-dark",
                canvasColor = Color.parseColor("#0F0F11"),
                surfaceColor = Color.parseColor("#1B1B20"),
                borderColor = Color.parseColor("#2C2C35"),
                inkPrimaryColor = Color.parseColor("#EDEDEF"),
                inkMutedColor = Color.parseColor("#9898A6"),
                progressColor = Color.parseColor("#8F80FF"),
                isLight = false,
                useCinemaGradientProgress = true
            )
            "midnight" -> ThemeSpec(
                key = "midnight",
                canvasColor = Color.parseColor("#0A101D"),
                surfaceColor = Color.parseColor("#11192B"),
                borderColor = Color.parseColor("#212E47"),
                inkPrimaryColor = Color.parseColor("#EDEDEF"),
                inkMutedColor = Color.parseColor("#9898A6"),
                progressColor = Color.parseColor("#8F80FF"),
                isLight = false
            )
            "ash" -> ThemeSpec(
                key = "ash",
                canvasColor = Color.parseColor("#1C1B1A"),
                surfaceColor = Color.parseColor("#242321"),
                borderColor = Color.parseColor("#2E2D2B"),
                inkPrimaryColor = Color.parseColor("#E6E4D9"),
                inkMutedColor = Color.parseColor("#9F9D96"),
                progressColor = Color.parseColor("#D0A215"),
                isLight = false
            )
            "light", "paper", "flexoki-light" -> ThemeSpec(
                key = "light",
                canvasColor = Color.parseColor("#FCF9F2"),
                surfaceColor = Color.parseColor("#F3EFE4"),
                borderColor = Color.parseColor("#E0DACB"),
                inkPrimaryColor = Color.parseColor("#1A1F3C"),
                inkMutedColor = Color.parseColor("#6F6E69"),
                progressColor = Color.parseColor("#5B4CF0"),
                isLight = true
            )
            // Default fallback aligns with Celestial Frosted Cinema Light (#EEF1FB)
            else -> cinemaLightThemeSpec()
        }
    }

    @Suppress("DEPRECATION")
    private fun applySystemTheme(themeKey: String) {
        val spec = resolveThemeSpec(themeKey)
        currentThemeSpec = spec

        window.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS)
        window.statusBarColor = spec.canvasColor
        window.navigationBarColor = spec.canvasColor
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.isNavigationBarContrastEnforced = false
        }
        window.decorView.setBackgroundColor(spec.canvasColor)

        WindowInsetsControllerCompat(window, window.decorView).apply {
            isAppearanceLightStatusBars = spec.isLight
            isAppearanceLightNavigationBars = spec.isLight
        }

        rootContainer.setBackgroundColor(spec.canvasColor)
        webView.setBackgroundColor(spec.canvasColor)
        // Let bg_top_progress.xml render its native #5B4CF0 -> #EC5F9B gradient on cinema themes;
        // apply solid theme-calibrated tint on legacy/variant palettes.
        topProgressBar.progressTintList = if (spec.useCinemaGradientProgress) {
            null
        } else {
            ColorStateList.valueOf(spec.progressColor)
        }

        applyOAuthChromeTheme(spec)
    }

    private fun applyOAuthChromeTheme(spec: ThemeSpec) {
        oauthOverlay.setBackgroundColor(spec.canvasColor)
        oauthHeaderBar.setBackgroundColor(spec.surfaceColor)
        oauthHeaderDivider.setBackgroundColor(spec.borderColor)
        oauthTitleLabel.setTextColor(spec.inkPrimaryColor)
        oauthHostLabel.setTextColor(spec.inkMutedColor)
        oauthLockIcon.imageTintList = ColorStateList.valueOf(spec.progressColor)
        btnCloseOAuth.imageTintList = ColorStateList.valueOf(spec.inkPrimaryColor)
        oauthProgressBar.progressTintList = ColorStateList.valueOf(spec.progressColor)
        oauthWebViewContainer.setBackgroundColor(spec.canvasColor)
        activePopupWebView?.setBackgroundColor(spec.canvasColor)
    }

    private fun buildCleanUserAgent(rawUa: String): String {
        val cleanUa = rawUa.replace("; wv", "").trim()
        return if (cleanUa.contains(APP_UA_TOKEN)) cleanUa else "$cleanUa $APP_UA_TOKEN"
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun configureWebView() {
        webView.setBackgroundColor(currentThemeSpec.canvasColor)

        val cookieManager = CookieManager.getInstance()
        cookieManager.setAcceptCookie(true)
        cookieManager.setAcceptThirdPartyCookies(webView, true)

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            cacheMode = WebSettings.LOAD_DEFAULT
            mediaPlaybackRequiresUserGesture = false
            javaScriptCanOpenWindowsAutomatically = true
            setSupportMultipleWindows(true)
            allowFileAccess = false
            allowContentAccess = false
            loadWithOverviewMode = true
            useWideViewPort = true
            builtInZoomControls = false
            displayZoomControls = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW

            // Clean Chrome-like UA + custom app identifier so Google OAuth & pwa-manager.js detect APK cleanly
            userAgentString = buildCleanUserAgent(userAgentString)
        }

        webView.addJavascriptInterface(HyuAndroidBridge(), "HyuAndroidBridge")

        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                if (request?.isForMainFrame == false) return false
                val uri = request?.url ?: return false
                return handleUriNavigation(uri)
            }

            override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                super.onPageStarted(view, url, favicon)
                mainFrameLoadFailed = false
            }

            override fun onPageCommitVisible(view: WebView?, url: String?) {
                super.onPageCommitVisible(view, url)
                if (!mainFrameLoadFailed && !url.isNullOrBlank() && url.startsWith("http")) {
                    syncInitialThemeFromWeb(view)
                    fadeOutSplash()
                }
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                topProgressBar.visibility = View.GONE
                if (mainFrameLoadFailed) {
                    return
                }
                if (offlineOverlay.visibility == View.VISIBLE) {
                    offlineOverlay.visibility = View.GONE
                }
                syncInitialThemeFromWeb(view)
                fadeOutSplash()
                CookieManager.getInstance().flush()
            }

            override fun onReceivedError(
                view: WebView?,
                request: WebResourceRequest?,
                error: WebResourceError?
            ) {
                super.onReceivedError(view, request, error)
                if (request?.isForMainFrame != true) return
                val errorDesc = error?.description?.toString().orEmpty()
                if (errorDesc.contains("ERR_ABORTED", ignoreCase = true)) return

                mainFrameLoadFailed = true
                showOfflineOverlay(error)
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onProgressChanged(view: WebView?, newProgress: Int) {
                if (newProgress in 1..99 && !mainFrameLoadFailed) {
                    topProgressBar.visibility = View.VISIBLE
                    topProgressBar.progress = newProgress
                } else {
                    topProgressBar.visibility = View.GONE
                }
            }

            override fun onShowCustomView(view: View?, callback: CustomViewCallback?) {
                if (view == null) return
                if (customFullscreenView != null) {
                    callback?.onCustomViewHidden()
                    return
                }
                customFullscreenView = view
                customFullscreenCallback = callback
                fullscreenContainer.addView(
                    view,
                    FrameLayout.LayoutParams(
                        FrameLayout.LayoutParams.MATCH_PARENT,
                        FrameLayout.LayoutParams.MATCH_PARENT
                    )
                )
                fullscreenContainer.visibility = View.VISIBLE
                requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                setSystemBarsHidden(true)
            }

            override fun onHideCustomView() {
                exitFullscreenVideo()
            }

            override fun onCreateWindow(
                view: WebView?,
                isDialog: Boolean,
                isUserGesture: Boolean,
                resultMsg: Message?
            ): Boolean {
                return handleCreateWindow(view, resultMsg)
            }
        }

        webView.setDownloadListener { url, _, _, _, _ ->
            if (!url.isNullOrBlank()) {
                openExternalUrl(Uri.parse(url))
            }
        }
    }

    private fun syncInitialThemeFromWeb(view: WebView?) {
        view?.evaluateJavascript(
            "(function(){ return (document.body && document.body.dataset && document.body.dataset.theme) || (document.documentElement && document.documentElement.dataset && document.documentElement.dataset.theme) || ''; })()"
        ) { raw ->
            if (isFinishing || isDestroyed) return@evaluateJavascript
            val theme = raw?.trim()?.trim('"')?.lowercase().orEmpty()
            if (theme.isNotEmpty() && theme != "null") {
                val resolved = resolveThemeSpec(theme)
                if (resolved != currentThemeSpec) {
                    applySystemTheme(theme)
                }
            }
        }
    }

    private fun fadeOutSplash() {
        if (splashOverlay.visibility != View.VISIBLE || splashFadeInProgress) return
        splashFadeInProgress = true
        splashOverlay.animate().cancel()
        splashOverlay.animate()
            .alpha(0f)
            .setDuration(SPLASH_FADE_MS)
            .setInterpolator(DecelerateInterpolator())
            .withEndAction {
                splashOverlay.visibility = View.GONE
                splashOverlay.alpha = 1f
                splashFadeInProgress = false
            }
            .start()
    }

    private fun showOfflineOverlay(error: WebResourceError?) {
        splashOverlay.animate().cancel()
        splashOverlay.visibility = View.GONE
        splashOverlay.alpha = 1f
        splashFadeInProgress = false
        topProgressBar.visibility = View.GONE
        offlineDiagnostics.text = buildNetworkDiagnostics(error)

        if (offlineOverlay.visibility != View.VISIBLE) {
            offlineOverlay.alpha = 0f
            offlineOverlay.visibility = View.VISIBLE
            offlineOverlay.animate()
                .alpha(1f)
                .setDuration(180L)
                .setInterpolator(DecelerateInterpolator())
                .start()
        }
    }

    private fun retryFromOffline() {
        mainFrameLoadFailed = false
        offlineOverlay.animate().cancel()
        offlineOverlay.visibility = View.GONE
        offlineOverlay.alpha = 1f
        splashFadeInProgress = false
        splashOverlay.alpha = 1f
        splashOverlay.visibility = View.VISIBLE
        webView.loadUrl(APP_HOME_URL)
    }

    private fun buildNetworkDiagnostics(error: WebResourceError?): String {
        val networkStatus = try {
            val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
            val network = cm?.activeNetwork
            val caps = if (network != null) cm.getNetworkCapabilities(network) else null
            when {
                caps == null || !caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) ->
                    "Ngoại tuyến (Wi-Fi / 4G đang tắt)"
                caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) ->
                    if (caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)) {
                        "Wi-Fi đang bật • Máy chủ không phản hồi"
                    } else {
                        "Wi-Fi đang kết nối nhưng chưa có Internet"
                    }
                caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) ->
                    if (caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)) {
                        "Dữ liệu di động đang bật • Máy chủ không phản hồi"
                    } else {
                        "Dữ liệu di động chưa có truy cập Internet"
                    }
                caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) ->
                    "Mạng dây đang bật • Không thể tiếp cận máy chủ"
                else -> "Đang có mạng nhưng không thể tiếp cận máy chủ"
            }
        } catch (_: Exception) {
            "Không thể kiểm tra trạng thái mạng"
        }

        val errDesc = error?.description?.toString()?.takeIf { it.isNotBlank() }
        val errCode = error?.errorCode
        return if (errDesc != null && errCode != null) {
            "Trạng thái: $networkStatus\nMã lỗi: $errDesc ($errCode)"
        } else {
            "Trạng thái: $networkStatus"
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun handleCreateWindow(view: WebView?, resultMsg: Message?): Boolean {
        // Fast path: standard external http/https <a target="_blank"> anchor opens straight in Chrome Custom Tabs
        val hit = view?.hitTestResult
        val extraUrl = hit?.extra
        if (!extraUrl.isNullOrBlank() &&
            (hit.type == WebView.HitTestResult.SRC_ANCHOR_TYPE ||
                hit.type == WebView.HitTestResult.SRC_IMAGE_ANCHOR_TYPE)
        ) {
            val parsedUri = runCatching { Uri.parse(extraUrl) }.getOrNull()
            val scheme = parsedUri?.scheme?.lowercase()
            if (parsedUri != null && (scheme == "http" || scheme == "https") && !isInAppUri(parsedUri)) {
                openExternalUrl(parsedUri)
                return false
            }
        }

        val transport = resultMsg?.obj as? WebView.WebViewTransport ?: return false

        // Ensure only one active popup WebView exists at a time (zero leaked transports)
        dismissOAuthPopup()

        val popupWebView = WebView(this@MainActivity).apply {
            setBackgroundColor(currentThemeSpec.canvasColor)
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                databaseEnabled = true
                cacheMode = WebSettings.LOAD_DEFAULT
                javaScriptCanOpenWindowsAutomatically = false
                setSupportMultipleWindows(false)
                allowFileAccess = false
                allowContentAccess = false
                loadWithOverviewMode = true
                useWideViewPort = true
                builtInZoomControls = false
                displayZoomControls = false
                mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
                userAgentString = buildCleanUserAgent(userAgentString)
            }
        }

        val cookieManager = CookieManager.getInstance()
        cookieManager.setAcceptCookie(true)
        cookieManager.setAcceptThirdPartyCookies(popupWebView, true)

        var redirectedExternally = false

        fun routePopupUri(targetView: WebView?, uri: Uri): Boolean {
            if (redirectedExternally) return true
            val scheme = uri.scheme?.lowercase() ?: return false
            if (scheme == "about" || scheme == "javascript") {
                return false
            }
            if (isInAppUri(uri)) {
                showOAuthOverlay(uri)
                return false
            }
            if (oauthOverlay.visibility == View.VISIBLE) {
                // Active OAuth dialog: open external help/policy link in Custom Tab without killing sign-in flow
                handleUriNavigation(uri)
                return true
            }
            // External popup target (YouTube, comic sites, AniList, etc.) -> Chrome Custom Tab + destroy temp popup
            redirectedExternally = true
            targetView?.stopLoading()
            dismissOAuthPopup()
            handleUriNavigation(uri)
            return true
        }

        popupWebView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(v: WebView?, req: WebResourceRequest?): Boolean {
                if (req?.isForMainFrame == false) return false
                val uri = req?.url ?: return false
                return routePopupUri(v, uri)
            }

            override fun onPageStarted(v: WebView?, url: String?, favicon: Bitmap?) {
                super.onPageStarted(v, url, favicon)
                val uri = url?.takeIf { it.isNotBlank() }?.let { runCatching { Uri.parse(it) }.getOrNull() }
                    ?: return
                routePopupUri(v, uri)
            }

            override fun onPageFinished(v: WebView?, url: String?) {
                super.onPageFinished(v, url)
                CookieManager.getInstance().flush()
            }
        }

        popupWebView.webChromeClient = object : WebChromeClient() {
            override fun onProgressChanged(v: WebView?, newProgress: Int) {
                if (oauthOverlay.visibility != View.VISIBLE) return
                if (newProgress in 1..99) {
                    oauthProgressBar.visibility = View.VISIBLE
                    oauthProgressBar.progress = newProgress
                } else {
                    oauthProgressBar.visibility = View.GONE
                }
            }

            override fun onReceivedTitle(v: WebView?, title: String?) {
                if (!title.isNullOrBlank() && title != "about:blank") {
                    oauthTitleLabel.text = title
                }
            }

            override fun onCloseWindow(window: WebView?) {
                dismissOAuthPopup()
            }
        }

        activePopupWebView = popupWebView
        oauthWebViewContainer.removeAllViews()
        oauthWebViewContainer.addView(
            popupWebView,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        )

        transport.webView = popupWebView
        resultMsg.sendToTarget()
        return true
    }

    private fun showOAuthOverlay(uri: Uri) {
        oauthHostLabel.text = uri.host ?: getString(R.string.oauth_default_title)
        if (oauthTitleLabel.text.isNullOrBlank()) {
            oauthTitleLabel.text = getString(R.string.oauth_default_title)
        }
        applyOAuthChromeTheme(currentThemeSpec)
        if (oauthOverlay.visibility != View.VISIBLE) {
            oauthOverlay.animate().cancel()
            oauthOverlay.alpha = 0f
            oauthOverlay.translationY = 24f
            oauthOverlay.visibility = View.VISIBLE
            oauthOverlay.animate()
                .alpha(1f)
                .translationY(0f)
                .setDuration(200L)
                .setInterpolator(DecelerateInterpolator())
                .start()
            activePopupWebView?.requestFocus()
        }
    }

    private fun dismissOAuthPopup(immediateDestroy: Boolean = false) {
        val popup = activePopupWebView
        activePopupWebView = null

        oauthOverlay.animate().cancel()
        oauthOverlay.visibility = View.GONE
        oauthOverlay.alpha = 1f
        oauthOverlay.translationY = 0f
        oauthProgressBar.visibility = View.GONE
        oauthTitleLabel.text = getString(R.string.oauth_default_title)
        oauthHostLabel.text = ""
        oauthWebViewContainer.removeAllViews()

        if (popup != null) {
            popup.stopLoading()
            popup.webChromeClient = null
            popup.webViewClient = WebViewClient()
            val destroyTask = {
                try {
                    popup.loadUrl("about:blank")
                    popup.clearHistory()
                    popup.removeAllViews()
                    popup.destroy()
                } catch (_: Exception) {
                }
            }
            if (immediateDestroy) {
                destroyTask()
            } else {
                rootContainer.post(destroyTask)
            }
        }
        CookieManager.getInstance().flush()
    }

    private fun isInAppUri(uri: Uri): Boolean {
        val scheme = uri.scheme?.lowercase() ?: return false
        if (scheme != "https") return false
        val host = uri.host?.lowercase() ?: return false
        return IN_APP_HOSTS.any { host == it || host.endsWith(".$it") }
    }

    private fun handleUriNavigation(uri: Uri): Boolean {
        val scheme = uri.scheme?.lowercase() ?: return false
        if (scheme != "http" && scheme != "https") {
            return try {
                startActivity(Intent(Intent.ACTION_VIEW, uri))
                true
            } catch (_: Exception) {
                true
            }
        }
        if (isInAppUri(uri)) {
            return false // Keep inside Hyu Multiverse WebView
        }
        openExternalUrl(uri)
        return true
    }

    private fun openExternalUrl(uri: Uri) {
        try {
            val colorSchemeParams = CustomTabColorSchemeParams.Builder()
                .setToolbarColor(currentThemeSpec.canvasColor)
                .setNavigationBarColor(currentThemeSpec.canvasColor)
                .build()
            val colorScheme = if (currentThemeSpec.isLight) {
                CustomTabsIntent.COLOR_SCHEME_LIGHT
            } else {
                CustomTabsIntent.COLOR_SCHEME_DARK
            }
            val customTabs = CustomTabsIntent.Builder()
                .setColorScheme(colorScheme)
                .setDefaultColorSchemeParams(colorSchemeParams)
                .setShowTitle(true)
                .build()
            customTabs.launchUrl(this, uri)
        } catch (_: Exception) {
            try {
                startActivity(Intent(Intent.ACTION_VIEW, uri))
            } catch (_: Exception) {
                Toast.makeText(this, getString(R.string.toast_cannot_open_link), Toast.LENGTH_SHORT).show()
            }
        }
    }

    private fun exitFullscreenVideo() {
        if (customFullscreenView == null) return
        fullscreenContainer.removeAllViews()
        fullscreenContainer.visibility = View.GONE
        customFullscreenView = null
        try {
            customFullscreenCallback?.onCustomViewHidden()
        } catch (_: Exception) {
        }
        customFullscreenCallback = null
        requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
        setSystemBarsHidden(false)
    }

    private fun setSystemBarsHidden(hide: Boolean) {
        WindowCompat.setDecorFitsSystemWindows(window, !hide)
        val controller = WindowInsetsControllerCompat(window, window.decorView)
        if (hide) {
            controller.hide(WindowInsetsCompat.Type.systemBars())
            controller.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        } else {
            controller.show(WindowInsetsCompat.Type.systemBars())
            controller.isAppearanceLightStatusBars = currentThemeSpec.isLight
            controller.isAppearanceLightNavigationBars = currentThemeSpec.isLight
        }
    }

    private fun setupBackNavigation() {
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (customFullscreenView != null) {
                    exitFullscreenVideo()
                    return
                }
                if (oauthOverlay.visibility == View.VISIBLE) {
                    dismissOAuthPopup()
                    return
                }
                if (activePopupWebView != null) {
                    dismissOAuthPopup()
                }
                webView.evaluateJavascript("window.hyuHandleNativeBack ? window.hyuHandleNativeBack() : false") { result ->
                    if (isFinishing || isDestroyed) return@evaluateJavascript
                    if (result == "true") {
                        return@evaluateJavascript
                    }
                    if (webView.canGoBack()) {
                        webView.goBack()
                    } else {
                        val now = System.currentTimeMillis()
                        if (now - lastBackPressMs < 2000L) {
                            finish()
                        } else {
                            lastBackPressMs = now
                            Toast.makeText(
                                this@MainActivity,
                                getString(R.string.toast_back_to_exit),
                                Toast.LENGTH_SHORT
                            ).show()
                        }
                    }
                }
            }
        })
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        webView.saveState(outState)
    }

    override fun onPause() {
        super.onPause()
        CookieManager.getInstance().flush()
    }

    override fun onDestroy() {
        exitFullscreenVideo()
        dismissOAuthPopup(immediateDestroy = true)
        webView.removeJavascriptInterface("HyuAndroidBridge")
        webView.destroy()
        super.onDestroy()
    }
}
