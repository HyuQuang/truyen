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
import android.os.Handler
import android.os.Looper
import android.os.Message
import android.view.View
import android.view.WindowManager
import android.view.animation.DecelerateInterpolator
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.ImageButton
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import androidx.browser.customtabs.CustomTabColorSchemeParams
import androidx.browser.customtabs.CustomTabsIntent
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.webkit.WebSettingsCompat
import androidx.webkit.WebViewFeature

class MainActivity : AppCompatActivity() {

    companion object {
        private const val APP_HOME_URL = "https://hyuquang.github.io/truyen/?source=android_apk"
        private const val APP_UA_TOKEN = "HyuMultiverseAndroid/1.2"
        private const val APP_VERSION = "1.2.0"
        private const val PREFS_NAME = "hyu_multiverse_prefs"
        private const val PREF_KEY_THEME = "active_theme"
        private const val DEFAULT_THEME_KEY = "cinema-light"
        private const val SPLASH_FADE_MS = 260L
        private const val SPLASH_WATCHDOG_MS = 4500L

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
        val elevatedColor: Int,
        val borderColor: Int,
        val inkPrimaryColor: Int,
        val inkMutedColor: Int,
        val accentPrimaryColor: Int,
        val accentSecondaryColor: Int,
        val progressColor: Int,
        val isLight: Boolean,
        val useCinemaGradientProgress: Boolean = true
    )

    private lateinit var rootContainer: FrameLayout
    private lateinit var webView: WebView
    private lateinit var topProgressBar: ProgressBar
    private lateinit var splashOverlay: FrameLayout
    private lateinit var splashContentWrap: LinearLayout
    private lateinit var splashBadge: TextView
    private lateinit var splashIconFrame: FrameLayout
    private lateinit var splashWordmark: TextView
    private lateinit var splashSubtitle: TextView
    private lateinit var splashProgressBar: ProgressBar
    private lateinit var offlineOverlay: FrameLayout
    private lateinit var offlineContentWrap: ScrollView
    private lateinit var offlineCard: LinearLayout
    private lateinit var offlineIconBadge: FrameLayout
    private lateinit var offlineCloudIcon: ImageView
    private lateinit var offlineKicker: TextView
    private lateinit var offlineTitle: TextView
    private lateinit var offlineSubtitle: TextView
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
    private var currentThemeSpec: ThemeSpec = cinemaLightThemeSpec()

    private val mainHandler = Handler(Looper.getMainLooper())
    private val splashWatchdogRunnable = Runnable {
        if (!isFinishing && !isDestroyed && splashOverlay.visibility == View.VISIBLE) {
            syncInitialThemeFromWeb(webView)
            fadeOutSplash()
        }
    }

    inner class HyuAndroidBridge {
        @JavascriptInterface
        fun setSystemTheme(theme: String?) {
            val normalized = theme?.trim()?.lowercase()?.takeIf { it.isNotEmpty() } ?: DEFAULT_THEME_KEY
            runOnUiThread {
                if (!isFinishing && !isDestroyed && isTrustedThemeBridgeUrl(webView.url)) {
                    applySystemTheme(normalized, persist = true)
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

        // True Android 15 (targetSdk 35) edge-to-edge: WindowInsetsCompat owns all safe areas
        WindowCompat.setDecorFitsSystemWindows(window, false)

        // Restore last active theme (defaulting to bright frosted cinema-light) BEFORE inflating views -> zero flash
        val savedThemeKey = loadSavedThemeKey()
        currentThemeSpec = resolveThemeSpec(savedThemeKey)
        applyWindowChromeTheme(currentThemeSpec)

        setContentView(R.layout.activity_main)

        rootContainer = findViewById(R.id.rootContainer)
        webView = findViewById(R.id.webView)
        topProgressBar = findViewById(R.id.topProgressBar)
        splashOverlay = findViewById(R.id.splashOverlay)
        splashContentWrap = findViewById(R.id.splashContentWrap)
        splashBadge = findViewById(R.id.splashBadge)
        splashIconFrame = findViewById(R.id.splashIconFrame)
        splashWordmark = findViewById(R.id.splashWordmark)
        splashSubtitle = findViewById(R.id.splashSubtitle)
        splashProgressBar = findViewById(R.id.splashProgressBar)
        offlineOverlay = findViewById(R.id.offlineOverlay)
        offlineContentWrap = findViewById(R.id.offlineContentWrap)
        offlineCard = findViewById(R.id.offlineCard)
        offlineIconBadge = findViewById(R.id.offlineIconBadge)
        offlineCloudIcon = findViewById(R.id.offlineCloudIcon)
        offlineKicker = findViewById(R.id.offlineKicker)
        offlineTitle = findViewById(R.id.offlineTitle)
        offlineSubtitle = findViewById(R.id.offlineSubtitle)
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

        applySystemTheme(savedThemeKey, persist = false)
        setupWindowInsets()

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
            loadHomeUrlWithSmartCache()
        } else if (webView.progress == 100) {
            syncInitialThemeFromWeb(webView)
            fadeOutSplash()
        } else {
            scheduleSplashWatchdog()
        }
    }

    private fun setupWindowInsets() {
        val splashBasePadH = dpToPx(28)
        val splashBasePadV = dpToPx(28)
        val offlineBasePadH = dpToPx(24)
        val offlineBasePadV = dpToPx(28)

        ViewCompat.setOnApplyWindowInsetsListener(rootContainer) { _, insets ->
            val safeBars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
            )
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            val bottomInset = maxOf(safeBars.bottom, ime.bottom)
            val isFullscreenVideo = customFullscreenView != null

            // Chromium WebView ignores View.setPadding() for HTML viewport layout; applying
            // FrameLayout margins on webView shrinks its measured viewport precisely inside safe
            // areas so top pill bar never hits punch-hole/status bar, bottom Magic Dock never hits
            // gesture bar, and focused inputs rise above the IME keyboard.
            val targetLeft = if (isFullscreenVideo) 0 else safeBars.left
            val targetTop = if (isFullscreenVideo) 0 else safeBars.top
            val targetRight = if (isFullscreenVideo) 0 else safeBars.right
            val targetBottom = if (isFullscreenVideo) 0 else bottomInset

            (webView.layoutParams as? FrameLayout.LayoutParams)?.let { lp ->
                if (lp.leftMargin != targetLeft ||
                    lp.topMargin != targetTop ||
                    lp.rightMargin != targetRight ||
                    lp.bottomMargin != targetBottom
                ) {
                    lp.setMargins(targetLeft, targetTop, targetRight, targetBottom)
                    webView.layoutParams = lp
                }
            }

            (topProgressBar.layoutParams as? FrameLayout.LayoutParams)?.let { lp ->
                if (lp.leftMargin != targetLeft ||
                    lp.topMargin != targetTop ||
                    lp.rightMargin != targetRight
                ) {
                    lp.setMargins(targetLeft, targetTop, targetRight, 0)
                    topProgressBar.layoutParams = lp
                }
            }

            // OAuth overlay: pad header below status bar & push popup above gesture bar / IME
            oauthOverlay.setPadding(
                safeBars.left,
                safeBars.top,
                safeBars.right,
                bottomInset
            )

            // Splash & offline overlays paint their sky backgrounds 100% edge-to-edge;
            // only their inner content wrappers receive safe inset padding.
            splashContentWrap.setPadding(
                splashBasePadH + safeBars.left,
                splashBasePadV + safeBars.top,
                splashBasePadH + safeBars.right,
                splashBasePadV + safeBars.bottom
            )
            offlineContentWrap.setPadding(
                offlineBasePadH + safeBars.left,
                offlineBasePadV + safeBars.top,
                offlineBasePadH + safeBars.right,
                offlineBasePadV + safeBars.bottom
            )

            fullscreenContainer.setPadding(0, 0, 0, 0)

            if (isFullscreenVideo) insets else WindowInsetsCompat.CONSUMED
        }

        ViewCompat.requestApplyInsets(rootContainer)
    }

    private fun dpToPx(dp: Int): Int {
        return (dp * resources.displayMetrics.density + 0.5f).toInt()
    }

    private fun loadSavedThemeKey(): String {
        return try {
            val prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
            prefs.getString(PREF_KEY_THEME, DEFAULT_THEME_KEY)
                ?.trim()
                ?.lowercase()
                ?.takeIf { it.isNotEmpty() }
                ?: DEFAULT_THEME_KEY
        } catch (_: Exception) {
            DEFAULT_THEME_KEY
        }
    }

    private fun persistThemeKey(themeKey: String) {
        try {
            getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
                .edit()
                .putString(PREF_KEY_THEME, themeKey)
                .apply()
        } catch (_: Exception) {
        }
    }

    private fun isTrustedThemeBridgeUrl(url: String?): Boolean {
        if (url.isNullOrBlank()) return false
        val parsed = runCatching { Uri.parse(url) }.getOrNull() ?: return false
        val scheme = parsed.scheme?.lowercase() ?: return false
        val host = parsed.host?.lowercase() ?: return false
        val path = parsed.path.orEmpty()
        return scheme == "https" &&
            host == "hyuquang.github.io" &&
            (path == "/truyen" || path.startsWith("/truyen/"))
    }

    private fun cinemaLightThemeSpec(): ThemeSpec = ThemeSpec(
        key = "cinema-light",
        canvasColor = Color.parseColor("#EEF1FB"),
        surfaceColor = Color.parseColor("#FFFFFF"),
        elevatedColor = Color.parseColor("#F4F6FC"),
        borderColor = Color.parseColor("#E2E5F2"),
        inkPrimaryColor = Color.parseColor("#1A1F3C"),
        inkMutedColor = Color.parseColor("#646B8C"),
        accentPrimaryColor = Color.parseColor("#5B4CF0"),
        accentSecondaryColor = Color.parseColor("#EC5F9B"),
        progressColor = Color.parseColor("#5B4CF0"),
        isLight = true,
        useCinemaGradientProgress = true
    )

    private fun cottonDarkThemeSpec(): ThemeSpec = ThemeSpec(
        key = "cotton-dark",
        canvasColor = Color.parseColor("#0A162E"),
        surfaceColor = Color.parseColor("#122449"),
        elevatedColor = Color.parseColor("#18305E"),
        borderColor = Color.parseColor("#3A5A8C"),
        inkPrimaryColor = Color.parseColor("#F4F8FF"),
        inkMutedColor = Color.parseColor("#9CBBE6"),
        accentPrimaryColor = Color.parseColor("#7CC4FF"),
        accentSecondaryColor = Color.parseColor("#FF9ECE"),
        progressColor = Color.parseColor("#7CC4FF"),
        isLight = false,
        useCinemaGradientProgress = false
    )

    private fun cottonLightThemeSpec(): ThemeSpec = ThemeSpec(
        key = "cotton-light",
        canvasColor = Color.parseColor("#ECF5FF"),
        surfaceColor = Color.parseColor("#FFFFFF"),
        elevatedColor = Color.parseColor("#F4F9FF"),
        borderColor = Color.parseColor("#9CC4F8"),
        inkPrimaryColor = Color.parseColor("#102446"),
        inkMutedColor = Color.parseColor("#466492"),
        accentPrimaryColor = Color.parseColor("#2E7CF6"),
        accentSecondaryColor = Color.parseColor("#E05297"),
        progressColor = Color.parseColor("#2E7CF6"),
        isLight = true,
        useCinemaGradientProgress = false
    )

    private fun resolveThemeSpec(themeKey: String): ThemeSpec {
        return when (themeKey.trim().lowercase()) {
            "cinema-light", "frosted-light", "frosted", "cinema", "tutienhoi" -> cinemaLightThemeSpec()
            "cinema-dark", "onyx", "velvet-dark", "dark" -> ThemeSpec(
                key = "cinema-dark",
                canvasColor = Color.parseColor("#0F0F11"),
                surfaceColor = Color.parseColor("#1B1B20"),
                elevatedColor = Color.parseColor("#25252D"),
                borderColor = Color.parseColor("#2C2C35"),
                inkPrimaryColor = Color.parseColor("#EDEDEF"),
                inkMutedColor = Color.parseColor("#9898A6"),
                accentPrimaryColor = Color.parseColor("#8F80FF"),
                accentSecondaryColor = Color.parseColor("#EC5F9B"),
                progressColor = Color.parseColor("#8F80FF"),
                isLight = false,
                useCinemaGradientProgress = true
            )
            "cotton-dark", "cotton-night", "cotton", "twilight" -> cottonDarkThemeSpec()
            "cotton-light", "cotton-day" -> cottonLightThemeSpec()
            "midnight" -> ThemeSpec(
                key = "midnight",
                canvasColor = Color.parseColor("#0A101D"),
                surfaceColor = Color.parseColor("#11192B"),
                elevatedColor = Color.parseColor("#18233B"),
                borderColor = Color.parseColor("#212E47"),
                inkPrimaryColor = Color.parseColor("#EDEDEF"),
                inkMutedColor = Color.parseColor("#9898A6"),
                accentPrimaryColor = Color.parseColor("#7CC4FF"),
                accentSecondaryColor = Color.parseColor("#8FA8FF"),
                progressColor = Color.parseColor("#7CC4FF"),
                isLight = false,
                useCinemaGradientProgress = false
            )
            "ash" -> ThemeSpec(
                key = "ash",
                canvasColor = Color.parseColor("#1C1B1A"),
                surfaceColor = Color.parseColor("#242321"),
                elevatedColor = Color.parseColor("#2D2C29"),
                borderColor = Color.parseColor("#2E2D2B"),
                inkPrimaryColor = Color.parseColor("#E6E4D9"),
                inkMutedColor = Color.parseColor("#9F9D96"),
                accentPrimaryColor = Color.parseColor("#D0A215"),
                accentSecondaryColor = Color.parseColor("#DA702C"),
                progressColor = Color.parseColor("#D0A215"),
                isLight = false,
                useCinemaGradientProgress = false
            )
            "light", "paper", "flexoki-light" -> ThemeSpec(
                key = "light",
                canvasColor = Color.parseColor("#FCF9F2"),
                surfaceColor = Color.parseColor("#F3EFE4"),
                elevatedColor = Color.parseColor("#FFFFFF"),
                borderColor = Color.parseColor("#E0DACB"),
                inkPrimaryColor = Color.parseColor("#1A1F3C"),
                inkMutedColor = Color.parseColor("#6F6E69"),
                accentPrimaryColor = Color.parseColor("#2E7CF6"),
                accentSecondaryColor = Color.parseColor("#E05297"),
                progressColor = Color.parseColor("#2E7CF6"),
                isLight = true,
                useCinemaGradientProgress = false
            )
            // Default fallback: Frosted Cinema Light (#EEF1FB) matching tutienhoi.com
            else -> cinemaLightThemeSpec()
        }
    }

    @Suppress("DEPRECATION")
    private fun applyWindowChromeTheme(spec: ThemeSpec) {
        window.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS)
        window.statusBarColor = Color.TRANSPARENT
        window.navigationBarColor = if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O_MR1 && spec.isLight) {
            Color.parseColor("#551A1F3C")
        } else {
            Color.TRANSPARENT
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.isStatusBarContrastEnforced = false
            window.isNavigationBarContrastEnforced = false
        }
        window.decorView.setBackgroundColor(spec.canvasColor)

        WindowInsetsControllerCompat(window, window.decorView).apply {
            isAppearanceLightStatusBars = spec.isLight
            isAppearanceLightNavigationBars = spec.isLight
        }
    }

    private fun applySystemTheme(themeKey: String, persist: Boolean = true) {
        val spec = resolveThemeSpec(themeKey)
        currentThemeSpec = spec
        if (persist) {
            persistThemeKey(spec.key)
        }

        applyWindowChromeTheme(spec)

        rootContainer.setBackgroundColor(spec.canvasColor)
        webView.setBackgroundColor(spec.canvasColor)

        val progressTint = if (spec.useCinemaGradientProgress) {
            null
        } else {
            ColorStateList.valueOf(spec.progressColor)
        }
        topProgressBar.progressTintList = progressTint

        applySplashAndOfflineTheme(spec)
        applyOAuthChromeTheme(spec)
    }

    private fun applySplashAndOfflineTheme(spec: ThemeSpec) {
        val ambientRes = if (spec.isLight) {
            R.drawable.bg_splash_ambient_light
        } else {
            R.drawable.bg_splash_ambient
        }
        splashOverlay.setBackgroundResource(ambientRes)
        splashBadge.setBackgroundResource(
            if (spec.isLight) R.drawable.bg_studio_badge_light else R.drawable.bg_studio_badge
        )
        splashBadge.setTextColor(spec.accentPrimaryColor)
        splashIconFrame.setBackgroundResource(
            if (spec.isLight) R.drawable.bg_splash_icon_frame_light else R.drawable.bg_splash_icon_frame
        )
        splashWordmark.setTextColor(spec.inkPrimaryColor)
        splashSubtitle.setTextColor(spec.inkMutedColor)
        splashProgressBar.indeterminateTintList = ColorStateList.valueOf(spec.accentPrimaryColor)

        offlineOverlay.setBackgroundResource(ambientRes)
        offlineCard.setBackgroundResource(
            if (spec.isLight) R.drawable.bg_offline_card_light else R.drawable.bg_offline_card
        )
        offlineIconBadge.setBackgroundResource(
            if (spec.isLight) R.drawable.bg_offline_icon_badge_light else R.drawable.bg_offline_icon_badge
        )
        offlineCloudIcon.imageTintList = ColorStateList.valueOf(spec.accentSecondaryColor)
        offlineKicker.setTextColor(spec.accentSecondaryColor)
        offlineTitle.setTextColor(spec.inkPrimaryColor)
        offlineSubtitle.setTextColor(spec.inkMutedColor)
        offlineDiagnostics.setBackgroundResource(
            if (spec.isLight) R.drawable.bg_diagnostic_box_light else R.drawable.bg_diagnostic_box
        )
        offlineDiagnostics.setTextColor(spec.inkMutedColor)
    }

    private fun applyOAuthChromeTheme(spec: ThemeSpec) {
        oauthOverlay.setBackgroundColor(spec.canvasColor)
        oauthHeaderBar.setBackgroundColor(spec.surfaceColor)
        oauthHeaderDivider.setBackgroundColor(spec.borderColor)
        oauthTitleLabel.setTextColor(spec.inkPrimaryColor)
        oauthHostLabel.setTextColor(spec.inkMutedColor)
        oauthLockIcon.imageTintList = ColorStateList.valueOf(spec.accentPrimaryColor)
        btnCloseOAuth.imageTintList = ColorStateList.valueOf(spec.inkPrimaryColor)
        oauthProgressBar.progressTintList = if (spec.useCinemaGradientProgress) {
            null
        } else {
            ColorStateList.valueOf(spec.progressColor)
        }
        oauthWebViewContainer.setBackgroundColor(spec.canvasColor)
        activePopupWebView?.setBackgroundColor(spec.canvasColor)
    }

    private fun buildCleanUserAgent(rawUa: String): String {
        val cleanUa = rawUa.replace("; wv", "").trim()
        return if (cleanUa.contains(APP_UA_TOKEN)) cleanUa else "$cleanUa $APP_UA_TOKEN"
    }

    @Suppress("DEPRECATION")
    private fun applyWebViewHardening(settings: WebSettings) {
        settings.setSupportZoom(false)
        settings.builtInZoomControls = false
        settings.displayZoomControls = false
        settings.textZoom = settings.textZoom.coerceIn(90, 110)

        // Prevent OEM Force-Dark / Android 13+ algorithmic darkening from inverting Frosted Cinema / custom UI
        if (WebViewFeature.isFeatureSupported(WebViewFeature.ALGORITHMIC_DARKENING)) {
            WebSettingsCompat.setAlgorithmicDarkeningAllowed(settings, false)
        }
        if (WebViewFeature.isFeatureSupported(WebViewFeature.FORCE_DARK)) {
            WebSettingsCompat.setForceDark(settings, WebSettingsCompat.FORCE_DARK_OFF)
        }
    }

    private fun hasValidatedNetwork(): Boolean {
        return try {
            val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return false
            val network = cm.activeNetwork ?: return false
            val caps = cm.getNetworkCapabilities(network) ?: return false
            caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) &&
                caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
        } catch (_: Exception) {
            false
        }
    }

    private fun loadHomeUrlWithSmartCache() {
        if (hasValidatedNetwork()) {
            webView.settings.cacheMode = WebSettings.LOAD_NO_CACHE
            webView.loadUrl(APP_HOME_URL, mapOf("Cache-Control" to "no-cache"))
        } else {
            webView.settings.cacheMode = WebSettings.LOAD_CACHE_ELSE_NETWORK
            webView.loadUrl(APP_HOME_URL)
        }
        scheduleSplashWatchdog()
    }

    private fun scheduleSplashWatchdog() {
        mainHandler.removeCallbacks(splashWatchdogRunnable)
        mainHandler.postDelayed(splashWatchdogRunnable, SPLASH_WATCHDOG_MS)
    }

    private fun cancelSplashWatchdog() {
        mainHandler.removeCallbacks(splashWatchdogRunnable)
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
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW

            // Clean Chrome-like UA + custom app identifier so Google OAuth & pwa-manager.js detect APK cleanly
            userAgentString = buildCleanUserAgent(userAgentString)
            applyWebViewHardening(this)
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
                // Switch back to LOAD_DEFAULT once fresh document commits so subresources stay fast
                if (view?.settings?.cacheMode == WebSettings.LOAD_NO_CACHE) {
                    view.settings.cacheMode = WebSettings.LOAD_DEFAULT
                }
                if (!mainFrameLoadFailed && !url.isNullOrBlank() && url.startsWith("http")) {
                    syncInitialThemeFromWeb(view)
                    fadeOutSplash()
                }
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                if (view?.settings?.cacheMode == WebSettings.LOAD_NO_CACHE) {
                    view.settings.cacheMode = WebSettings.LOAD_DEFAULT
                }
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
                showOfflineOverlay(error = error)
            }

            override fun onReceivedHttpError(
                view: WebView?,
                request: WebResourceRequest?,
                errorResponse: WebResourceResponse?
            ) {
                super.onReceivedHttpError(view, request, errorResponse)
                if (request?.isForMainFrame != true) return
                val statusCode = errorResponse?.statusCode ?: 0
                if (statusCode >= 500) {
                    mainFrameLoadFailed = true
                    val reason = errorResponse?.reasonPhrase?.takeIf { it.isNotBlank() }
                        ?: "Service Unavailable"
                    showOfflineOverlay(
                        error = null,
                        httpStatusCode = statusCode,
                        httpReason = reason
                    )
                }
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun getDefaultVideoPoster(): Bitmap {
                return Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888)
            }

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
                window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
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
                ViewCompat.requestApplyInsets(rootContainer)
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
                    applySystemTheme(theme, persist = true)
                } else {
                    persistThemeKey(resolved.key)
                }
            }
        }
    }

    private fun fadeOutSplash() {
        cancelSplashWatchdog()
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

    private fun showOfflineOverlay(
        error: WebResourceError? = null,
        httpStatusCode: Int? = null,
        httpReason: String? = null
    ) {
        cancelSplashWatchdog()
        splashOverlay.animate().cancel()
        splashOverlay.visibility = View.GONE
        splashOverlay.alpha = 1f
        splashFadeInProgress = false
        topProgressBar.visibility = View.GONE
        offlineDiagnostics.text = buildNetworkDiagnostics(error, httpStatusCode, httpReason)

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
        loadHomeUrlWithSmartCache()
    }

    private fun buildNetworkDiagnostics(
        error: WebResourceError?,
        httpStatusCode: Int? = null,
        httpReason: String? = null
    ): String {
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

        if (httpStatusCode != null) {
            val reasonSuffix = httpReason?.takeIf { it.isNotBlank() }?.let { " $it" }.orEmpty()
            return "Trạng thái: $networkStatus\nMã phản hồi HTTP: $httpStatusCode$reasonSuffix"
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
                mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
                userAgentString = buildCleanUserAgent(userAgentString)
                applyWebViewHardening(this)
            }
        }

        val cookieManager = CookieManager.getInstance()
        cookieManager.setAcceptCookie(true)
        cookieManager.setAcceptThirdPartyCookies(popupWebView, true)

        var redirectedExternally = false

        fun routePopupUri(targetView: WebView?, uri: Uri): Boolean {
            if (redirectedExternally) return true
            val scheme = uri.scheme?.lowercase() ?: return false
            if (scheme == "about") {
                return false
            }
            if (scheme == "javascript") {
                targetView?.stopLoading()
                return true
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

            override fun onReceivedError(
                v: WebView?,
                req: WebResourceRequest?,
                error: WebResourceError?
            ) {
                super.onReceivedError(v, req, error)
                if (req?.isForMainFrame != true) return
                val errorDesc = error?.description?.toString().orEmpty()
                if (errorDesc.contains("ERR_ABORTED", ignoreCase = true)) return

                if (!isFinishing && !isDestroyed) {
                    Toast.makeText(
                        this@MainActivity,
                        getString(R.string.toast_oauth_error),
                        Toast.LENGTH_SHORT
                    ).show()
                }
                dismissOAuthPopup()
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
        window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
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
        ViewCompat.requestApplyInsets(rootContainer)
    }

    private fun setSystemBarsHidden(hide: Boolean) {
        // Never flip setDecorFitsSystemWindows back to true; keep edge-to-edge intact always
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
                    if (activePopupWebView?.canGoBack() == true) {
                        activePopupWebView?.goBack()
                    } else {
                        dismissOAuthPopup()
                    }
                    return
                }
                if (activePopupWebView != null) {
                    dismissOAuthPopup()
                }
                if (offlineOverlay.visibility == View.VISIBLE) {
                    finish()
                    return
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

    override fun onResume() {
        super.onResume()
        webView.onResume()
        activePopupWebView?.onResume()
    }

    override fun onPause() {
        webView.onPause()
        activePopupWebView?.onPause()
        CookieManager.getInstance().flush()
        super.onPause()
    }

    override fun onDestroy() {
        cancelSplashWatchdog()
        exitFullscreenVideo()
        dismissOAuthPopup(immediateDestroy = true)
        webView.stopLoading()
        webView.removeJavascriptInterface("HyuAndroidBridge")
        webView.destroy()
        super.onDestroy()
    }
}
