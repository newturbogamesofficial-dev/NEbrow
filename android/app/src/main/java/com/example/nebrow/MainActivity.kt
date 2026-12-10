package com.example.nebrow

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.AlertDialog
import android.app.DownloadManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.ColorStateList
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.Message
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.webkit.CookieManager
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import org.json.JSONArray
import org.json.JSONObject

class MainActivity : Activity() {

    private class Tab(val web: WebView) {
        var title: String = "Новая вкладка"
    }

    private val orange = Color.parseColor("#FF7F27")

    // Цвета зависят от темы, см. applyTheme()
    private var bg = Color.WHITE
    private var ink = Color.parseColor("#202124")
    private var fieldColor = Color.parseColor("#F1F3F4")
    private var lineColor = Color.parseColor("#E3E4E6")

    private val engines = linkedMapOf(
        "duckduckgo" to Pair("DuckDuckGo", "https://duckduckgo.com/?q=%s"),
        "google" to Pair("Google", "https://www.google.com/search?q=%s"),
        "yandex" to Pair("Яндекс", "https://yandex.ru/search/?text=%s"),
        "bing" to Pair("Bing", "https://www.bing.com/search?q=%s")
    )
    private val defaultHome = "https://duckduckgo.com"

    private val prefs by lazy { getSharedPreferences("nebrow", Context.MODE_PRIVATE) }
    private val home: String
        get() = prefs.getString("home", defaultHome)?.takeIf { it.startsWith("http") } ?: defaultHome

    private val tabs = mutableListOf<Tab>()
    private var current = -1

    private lateinit var root: LinearLayout
    private lateinit var toolbar: LinearLayout
    private lateinit var divider: View
    private lateinit var urlBg: GradientDrawable
    private lateinit var tabsBg: GradientDrawable
    private val iconViews = mutableListOf<TextView>()
    private lateinit var content: FrameLayout
    private lateinit var urlField: EditText
    private lateinit var progress: ProgressBar
    private lateinit var tabsBtn: TextView
    private lateinit var backBtn: TextView
    private lateinit var forwardBtn: TextView

    private var fileCallback: ValueCallback<Array<Uri>>? = null
    private var pendingDownload: (() -> Unit)? = null

    private companion object {
        const val FILE_REQ = 1001
        const val PERM_REQ = 1002
    }

    @Suppress("DEPRECATION")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        CookieManager.getInstance().setAcceptCookie(true)
        buildUi()
        applyTheme()
        addTab(intent?.dataString ?: home)
    }

    // ---------- Интерфейс ----------

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    private fun iconButton(text: String, onClick: () -> Unit): TextView {
        val tv = TextView(this)
        tv.text = text
        tv.textSize = 22f
        tv.gravity = Gravity.CENTER
        tv.setTextColor(ink)
        tv.layoutParams = LinearLayout.LayoutParams(dp(40), dp(44))
        val a = obtainStyledAttributes(intArrayOf(android.R.attr.selectableItemBackgroundBorderless))
        tv.background = a.getDrawable(0)
        a.recycle()
        tv.setOnClickListener { onClick() }
        iconViews.add(tv)
        return tv
    }

    private fun buildUi() {
        val match = ViewGroup.LayoutParams.MATCH_PARENT

        root = LinearLayout(this)
        root.orientation = LinearLayout.VERTICAL

        toolbar = LinearLayout(this)
        toolbar.orientation = LinearLayout.HORIZONTAL
        toolbar.gravity = Gravity.CENTER_VERTICAL
        toolbar.setPadding(dp(4), dp(2), dp(4), dp(2))

        backBtn = iconButton("‹") {
            val web = currentTab()?.web
            if (web != null && web.canGoBack()) web.goBack()
        }
        forwardBtn = iconButton("›") {
            val web = currentTab()?.web
            if (web != null && web.canGoForward()) web.goForward()
        }
        val reloadBtn = iconButton("⟳") {
            val web = currentTab()?.web
            if (web != null) {
                if (progress.visibility == View.VISIBLE) web.stopLoading() else web.reload()
            }
        }

        urlField = EditText(this)
        urlField.setSingleLine(true)
        urlField.hint = "Адрес или запрос"
        urlField.textSize = 15f
        urlField.inputType = android.text.InputType.TYPE_CLASS_TEXT or
            android.text.InputType.TYPE_TEXT_VARIATION_URI
        urlField.imeOptions = EditorInfo.IME_ACTION_GO
        urlField.setSelectAllOnFocus(true)
        urlField.setPadding(dp(14), 0, dp(14), 0)
        urlBg = GradientDrawable()
        urlBg.cornerRadius = dp(20).toFloat()
        urlField.background = urlBg
        urlField.layoutParams = LinearLayout.LayoutParams(0, dp(40), 1f)
        urlField.setOnEditorActionListener { v, actionId, event ->
            val enter = event != null &&
                event.keyCode == KeyEvent.KEYCODE_ENTER &&
                event.action == KeyEvent.ACTION_DOWN
            if (actionId == EditorInfo.IME_ACTION_GO || enter) {
                navigate(urlField.text.toString())
                hideKeyboard(v)
                true
            } else {
                false
            }
        }

        tabsBtn = TextView(this)
        tabsBtn.gravity = Gravity.CENTER
        tabsBtn.textSize = 13f
        tabsBg = GradientDrawable()
        tabsBg.cornerRadius = dp(6).toFloat()
        tabsBtn.background = tabsBg
        val tabsLp = LinearLayout.LayoutParams(dp(28), dp(28))
        tabsLp.setMargins(dp(8), 0, dp(4), 0)
        tabsBtn.layoutParams = tabsLp
        tabsBtn.setOnClickListener { showTabs() }

        val menuBtn = iconButton("⋮") { showMenu() }

        toolbar.addView(backBtn)
        toolbar.addView(forwardBtn)
        toolbar.addView(reloadBtn)
        toolbar.addView(urlField)
        toolbar.addView(tabsBtn)
        toolbar.addView(menuBtn)

        progress = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal)
        progress.max = 100
        progress.progressTintList = ColorStateList.valueOf(orange)
        progress.visibility = View.GONE
        progress.layoutParams = LinearLayout.LayoutParams(match, dp(3))

        divider = View(this)
        divider.layoutParams = LinearLayout.LayoutParams(match, dp(1))

        content = FrameLayout(this)
        content.layoutParams = LinearLayout.LayoutParams(match, 0, 1f)

        root.addView(toolbar)
        root.addView(divider)
        root.addView(progress)
        root.addView(content)
        setContentView(root)
    }

    private fun hideKeyboard(v: View) {
        val imm = getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager
        imm.hideSoftInputFromWindow(v.windowToken, 0)
        v.clearFocus()
    }

    private fun toast(msg: String) {
        Toast.makeText(this, msg, Toast.LENGTH_SHORT).show()
    }

    // ---------- Адрес и поиск ----------

    private fun normalize(input: String): String {
        val s = input.trim()
        if (s.isEmpty()) return home
        if (Regex("""^https?://""", RegexOption.IGNORE_CASE).containsMatchIn(s)) return s
        val looksLikeHost =
            Regex("""^localhost(:\d+)?(/.*)?$""", RegexOption.IGNORE_CASE).matches(s) ||
                Regex("""^(\d{1,3}\.){3}\d{1,3}(:\d+)?(/.*)?$""").matches(s) ||
                Regex("""^[^\s/]+\.[^\s/]{2,}(:\d+)?(/.*)?$""").matches(s)
        return if (looksLikeHost) "https://$s" else searchTemplate().replace("%s", Uri.encode(s))
    }

    private fun navigate(input: String) {
        currentTab()?.web?.loadUrl(normalize(input))
    }

    // ---------- Вкладки ----------

    private fun currentTab(): Tab? = tabs.getOrNull(current)

    private fun isCurrent(view: WebView?): Boolean =
        view != null && currentTab()?.web === view

    private fun setUrlText(text: String) {
        if (!urlField.hasFocus()) urlField.setText(text)
    }

    private fun updateNav() {
        tabsBtn.text = tabs.size.toString()
        val web = currentTab()?.web
        backBtn.alpha = if (web != null && web.canGoBack()) 1f else 0.35f
        forwardBtn.alpha = if (web != null && web.canGoForward()) 1f else 0.35f
    }

    private fun addTab(url: String?): Tab {
        val tab = Tab(createWebView())
        tabs.add(tab)
        selectTab(tabs.size - 1)
        if (url != null) tab.web.loadUrl(normalize(url))
        return tab
    }

    private fun selectTab(index: Int) {
        currentTab()?.web?.onPause()
        content.removeAllViews()
        current = index
        val tab = tabs[index]
        content.addView(tab.web)
        tab.web.onResume()
        urlField.clearFocus()
        urlField.setText(tab.web.url ?: "")
        val p = tab.web.progress
        progress.progress = p
        progress.visibility = if (p in 1..99) View.VISIBLE else View.GONE
        updateNav()
    }

    private fun closeTab(index: Int) {
        val wasCurrent = index == current
        val tab = tabs.removeAt(index)
        if (wasCurrent) content.removeAllViews() else if (index < current) current--
        tab.web.stopLoading()
        tab.web.destroy()
        if (tabs.isEmpty()) {
            current = -1
            addTab(home)
            return
        }
        if (wasCurrent) {
            current = -1
            selectTab(maxOf(0, index - 1))
        } else {
            updateNav()
        }
    }

    private fun showTabs() {
        val names = tabs.mapIndexed { i, t ->
            (if (i == current) "● " else "") + t.title
        }.toTypedArray()
        AlertDialog.Builder(this)
            .setTitle("Вкладки: ${tabs.size}")
            .setItems(names) { _, which -> selectTab(which) }
            .setPositiveButton("Новая") { _, _ -> addTab(home) }
            .setNegativeButton("Закрыть текущую") { _, _ -> if (current >= 0) closeTab(current) }
            .show()
    }

    // ---------- WebView ----------

    @SuppressLint("SetJavaScriptEnabled")
    private fun createWebView(): WebView {
        val web = WebView(this)
        web.layoutParams = FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        )

        val s = web.settings
        s.javaScriptEnabled = true
        s.domStorageEnabled = true
        s.setSupportMultipleWindows(true)
        s.javaScriptCanOpenWindowsAutomatically = true
        s.mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
        s.setSupportZoom(true)
        s.builtInZoomControls = true
        s.displayZoomControls = false
        s.loadWithOverviewMode = true
        s.useWideViewPort = true

        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true)
        applyWebTheme(web)

        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                val uri = request?.url ?: return false
                val scheme = uri.scheme ?: return false
                if (scheme == "http" || scheme == "https" || scheme == "about") return false
                try {
                    val intent = if (scheme == "intent") {
                        Intent.parseUri(uri.toString(), Intent.URI_INTENT_SCHEME).apply {
                            addCategory(Intent.CATEGORY_BROWSABLE)
                            component = null
                            selector = null
                        }
                    } else {
                        Intent(Intent.ACTION_VIEW, uri)
                    }
                    startActivity(intent)
                } catch (e: Exception) {
                    // подходящего приложения нет, просто ничего не делаем
                }
                return true
            }

            override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                if (isCurrent(view)) {
                    setUrlText(url ?: "")
                    updateNav()
                }
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                if (url != null) {
                    val t = tabs.firstOrNull { it.web === view }?.title ?: ""
                    addHistory(url, t)
                }
                if (isCurrent(view)) {
                    setUrlText(url ?: "")
                    updateNav()
                }
            }
        }

        web.webChromeClient = object : WebChromeClient() {
            override fun onProgressChanged(view: WebView?, newProgress: Int) {
                if (!isCurrent(view)) return
                progress.progress = newProgress
                progress.visibility = if (newProgress in 1..99) View.VISIBLE else View.GONE
            }

            override fun onReceivedTitle(view: WebView?, title: String?) {
                val tab = tabs.firstOrNull { it.web === view } ?: return
                tab.title = if (title.isNullOrBlank()) "Без названия" else title
                updateHistoryTitle(view?.url, tab.title)
            }

            override fun onCreateWindow(
                view: WebView?,
                isDialog: Boolean,
                isUserGesture: Boolean,
                resultMsg: Message?
            ): Boolean {
                if (resultMsg == null) return false
                val newTab = addTab(null)
                val transport = resultMsg.obj as WebView.WebViewTransport
                transport.webView = newTab.web
                resultMsg.sendToTarget()
                return true
            }

            override fun onShowFileChooser(
                webView: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>?,
                fileChooserParams: WebChromeClient.FileChooserParams?
            ): Boolean {
                fileCallback?.onReceiveValue(null)
                fileCallback = filePathCallback
                return try {
                    startActivityForResult(fileChooserParams!!.createIntent(), FILE_REQ)
                    true
                } catch (e: Exception) {
                    fileCallback = null
                    false
                }
            }
        }

        web.setDownloadListener { url, userAgent, contentDisposition, mimeType, _ ->
            startDownload(url, userAgent, contentDisposition, mimeType)
        }

        return web
    }

    // ---------- Загрузки ----------

    private fun startDownload(url: String, userAgent: String?, contentDisposition: String?, mimeType: String?) {
        if (url.startsWith("blob:") || url.startsWith("data:")) {
            toast("Этот вид загрузки пока не поддерживается")
            return
        }
        if (Build.VERSION.SDK_INT <= 28 &&
            checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED
        ) {
            pendingDownload = { startDownload(url, userAgent, contentDisposition, mimeType) }
            requestPermissions(arrayOf(Manifest.permission.WRITE_EXTERNAL_STORAGE), PERM_REQ)
            return
        }
        try {
            val name = URLUtil.guessFileName(url, contentDisposition, mimeType)
            val req = DownloadManager.Request(Uri.parse(url))
            if (!mimeType.isNullOrEmpty()) req.setMimeType(mimeType)
            if (!userAgent.isNullOrEmpty()) req.addRequestHeader("User-Agent", userAgent)
            val cookie = CookieManager.getInstance().getCookie(url)
            if (!cookie.isNullOrEmpty()) req.addRequestHeader("Cookie", cookie)
            req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
            req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name)
            val dm = getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
            dm.enqueue(req)
            toast("Загрузка: $name")
        } catch (e: Exception) {
            toast("Не удалось начать загрузку")
        }
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == PERM_REQ) {
            val job = pendingDownload
            pendingDownload = null
            if (grantResults.isNotEmpty() && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
                job?.invoke()
            } else {
                toast("Без разрешения файл сохранить нельзя")
            }
        }
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        if (requestCode == FILE_REQ) {
            fileCallback?.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(resultCode, data))
            fileCallback = null
        } else {
            super.onActivityResult(requestCode, resultCode, data)
        }
    }

    // ---------- Тема ----------

    private fun isDark(): Boolean = when (prefs.getString("theme", "system")) {
        "dark" -> true
        "light" -> false
        else -> (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
            Configuration.UI_MODE_NIGHT_YES
    }

    @Suppress("DEPRECATION")
    private fun applyWebTheme(web: WebView) {
        val dark = isDark()
        web.setBackgroundColor(if (dark) Color.parseColor("#1B1C1F") else Color.WHITE)
        try {
            if (Build.VERSION.SDK_INT >= 33) {
                web.settings.isAlgorithmicDarkeningAllowed = dark
            } else if (Build.VERSION.SDK_INT >= 29) {
                web.settings.forceDark = if (dark) WebSettings.FORCE_DARK_ON else WebSettings.FORCE_DARK_OFF
            }
        } catch (e: Exception) {
            // старый WebView без тёмного режима
        }
    }

    @Suppress("DEPRECATION")
    private fun applyTheme() {
        val dark = isDark()
        bg = if (dark) Color.parseColor("#2B2D31") else Color.WHITE
        ink = if (dark) Color.parseColor("#E8EAED") else Color.parseColor("#202124")
        fieldColor = if (dark) Color.parseColor("#1F2023") else Color.parseColor("#F1F3F4")
        lineColor = if (dark) Color.parseColor("#3A3C40") else Color.parseColor("#E3E4E6")

        root.setBackgroundColor(bg)
        divider.setBackgroundColor(lineColor)
        urlBg.setColor(fieldColor)
        urlField.setTextColor(ink)
        urlField.setHintTextColor(if (dark) Color.parseColor("#9AA0A6") else Color.parseColor("#80868B"))
        tabsBg.setStroke(dp(2), ink)
        tabsBtn.setTextColor(ink)
        iconViews.forEach { it.setTextColor(ink) }

        window.statusBarColor = bg
        if (Build.VERSION.SDK_INT >= 23) {
            val flags = window.decorView.systemUiVisibility
            window.decorView.systemUiVisibility = if (dark) {
                flags and View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR.inv()
            } else {
                flags or View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR
            }
        }
        tabs.forEach { applyWebTheme(it.web) }
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        if (prefs.getString("theme", "system") == "system") applyTheme()
    }

    private fun dialog(): AlertDialog.Builder = AlertDialog.Builder(
        this,
        if (isDark()) AlertDialog.THEME_DEVICE_DEFAULT_DARK else AlertDialog.THEME_DEVICE_DEFAULT_LIGHT
    )

    // ---------- Поисковая система ----------

    private fun validTemplate(t: String): Boolean =
        Regex("""^https?://\S+$""", RegexOption.IGNORE_CASE).matches(t) && t.contains("%s")

    private fun searchTemplate(): String {
        val id = prefs.getString("engine", "duckduckgo") ?: "duckduckgo"
        if (id == "custom") {
            val c = prefs.getString("custom", "") ?: ""
            if (validTemplate(c)) return c
        }
        return (engines[id] ?: engines.getValue("duckduckgo")).second
    }

    private fun engineName(): String {
        val id = prefs.getString("engine", "duckduckgo") ?: "duckduckgo"
        return if (id == "custom") "Свой адрес" else (engines[id]?.first ?: "DuckDuckGo")
    }

    // ---------- Закладки и история ----------

    private fun loadList(key: String): MutableList<Pair<String, String>> {
        val out = mutableListOf<Pair<String, String>>()
        try {
            val a = JSONArray(prefs.getString(key, "[]"))
            for (i in 0 until a.length()) {
                val o = a.getJSONObject(i)
                out.add(Pair(o.optString("u"), o.optString("t")))
            }
        } catch (e: Exception) {
            // повреждённые данные — начинаем с пустого списка
        }
        return out
    }

    private fun saveList(key: String, list: List<Pair<String, String>>) {
        val a = JSONArray()
        list.forEach { a.put(JSONObject().put("u", it.first).put("t", it.second)) }
        prefs.edit().putString(key, a.toString()).apply()
    }

    private fun addHistory(url: String, title: String) {
        if (!url.startsWith("http")) return
        val list = loadList("history")
        if (list.firstOrNull()?.first == url) return
        list.add(0, Pair(url, title))
        while (list.size > 500) list.removeAt(list.size - 1)
        saveList("history", list)
    }

    private fun updateHistoryTitle(url: String?, title: String) {
        if (url == null) return
        val list = loadList("history")
        if (list.firstOrNull()?.first == url && list[0].second != title) {
            list[0] = Pair(url, title)
            saveList("history", list)
        }
    }

    private fun isBookmarked(url: String?): Boolean =
        url != null && loadList("bookmarks").any { it.first == url }

    private fun toggleBookmark() {
        val tab = currentTab() ?: return
        val url = tab.web.url
        if (url == null || !url.startsWith("http")) {
            toast("Эту страницу нельзя добавить")
            return
        }
        val list = loadList("bookmarks")
        if (list.any { it.first == url }) {
            list.removeAll { it.first == url }
            toast("Убрано из закладок")
        } else {
            list.add(Pair(url, tab.title))
            toast("Добавлено в закладки")
        }
        saveList("bookmarks", list)
    }

    private fun labelOf(p: Pair<String, String>): String =
        (if (p.second.isBlank()) p.first else p.second + "\n" + p.first)

    private fun showBookmarks() {
        val list = loadList("bookmarks")
        if (list.isEmpty()) {
            dialog().setTitle("Закладки").setMessage("Закладок пока нет. Откройте сайт и выберите ⋮ → «В закладки».")
                .setPositiveButton("OK", null).show()
            return
        }
        val d = dialog().setTitle("Закладки")
            .setItems(list.map { labelOf(it) }.toTypedArray()) { _, which -> openHere(list[which].first) }
            .setNegativeButton("Закрыть", null)
            .create()
        d.show()
        d.listView.setOnItemLongClickListener { _, _, pos, _ ->
            d.dismiss()
            dialog().setMessage("Удалить закладку?")
                .setPositiveButton("Удалить") { _, _ ->
                    list.removeAt(pos)
                    saveList("bookmarks", list)
                    showBookmarks()
                }
                .setNegativeButton("Отмена", null).show()
            true
        }
    }

    private fun showHistory() {
        val list = loadList("history")
        if (list.isEmpty()) {
            dialog().setTitle("История").setMessage("История пуста")
                .setPositiveButton("OK", null).show()
            return
        }
        val shown = list.take(200)
        dialog().setTitle("История")
            .setItems(shown.map { labelOf(it) }.toTypedArray()) { _, which -> openHere(shown[which].first) }
            .setPositiveButton("Очистить") { _, _ -> confirmClearHistory() }
            .setNegativeButton("Закрыть", null)
            .show()
    }

    private fun confirmClearHistory() {
        dialog().setMessage("Очистить всю историю?")
            .setPositiveButton("Очистить") { _, _ ->
                prefs.edit().remove("history").apply()
                toast("История очищена")
            }
            .setNegativeButton("Отмена", null).show()
    }

    private fun openHere(url: String) {
        val web = currentTab()?.web
        if (web != null) web.loadUrl(url) else addTab(url)
    }

    // ---------- Меню и настройки ----------

    private fun showMenu() {
        val marked = isBookmarked(currentTab()?.web?.url)
        val items = arrayOf(
            "Новая вкладка",
            if (marked) "★ Убрать из закладок" else "☆ В закладки",
            "Закладки",
            "История",
            "Загрузки",
            "Настройки"
        )
        dialog().setItems(items) { _, which ->
            when (which) {
                0 -> addTab(home)
                1 -> toggleBookmark()
                2 -> showBookmarks()
                3 -> showHistory()
                4 -> try {
                    startActivity(Intent(DownloadManager.ACTION_VIEW_DOWNLOADS))
                } catch (e: Exception) {
                    toast("Не удалось открыть загрузки")
                }
                5 -> showSettings()
            }
        }.show()
    }

    private fun themeName(): String = when (prefs.getString("theme", "system")) {
        "dark" -> "Тёмная"
        "light" -> "Светлая"
        else -> "Как в системе"
    }

    private fun showSettings() {
        val items = arrayOf(
            "Поиск: " + engineName(),
            "Тема: " + themeName(),
            "Домашняя страница: " + home,
            "Очистить историю"
        )
        dialog().setTitle("Настройки · NEbrow 0.2.0").setItems(items) { _, which ->
            when (which) {
                0 -> pickEngine()
                1 -> pickTheme()
                2 -> editHome()
                3 -> confirmClearHistory()
            }
        }.setNegativeButton("Закрыть", null).show()
    }

    private fun pickEngine() {
        val ids = engines.keys.toList() + "custom"
        val names = engines.values.map { it.first } + "Свой адрес поиска"
        val cur = ids.indexOf(prefs.getString("engine", "duckduckgo")).coerceAtLeast(0)
        dialog().setTitle("Поисковая система")
            .setSingleChoiceItems(names.toTypedArray(), cur) { d, which ->
                d.dismiss()
                if (ids[which] == "custom") {
                    editCustomEngine()
                } else {
                    prefs.edit().putString("engine", ids[which]).apply()
                    showSettings()
                }
            }
            .setNegativeButton("Отмена", null).show()
    }

    private fun editCustomEngine() {
        val input = EditText(this)
        input.setSingleLine(true)
        input.hint = "https://example.com/search?q=%s"
        input.setText(prefs.getString("custom", "") ?: "")
        val box = FrameLayout(this)
        box.setPadding(dp(20), dp(8), dp(20), 0)
        box.addView(input)
        dialog().setTitle("Адрес поиска")
            .setMessage("Вместо %s подставится запрос.")
            .setView(box)
            .setPositiveButton("Сохранить") { _, _ ->
                val v = input.text.toString().trim()
                if (validTemplate(v)) {
                    prefs.edit().putString("custom", v).putString("engine", "custom").apply()
                } else {
                    toast("Нужен адрес вида https://… с %s")
                }
                showSettings()
            }
            .setNegativeButton("Отмена", null).show()
    }

    private fun pickTheme() {
        val ids = listOf("system", "light", "dark")
        val names = arrayOf("Как в системе", "Светлая", "Тёмная")
        val cur = ids.indexOf(prefs.getString("theme", "system")).coerceAtLeast(0)
        dialog().setTitle("Тема")
            .setSingleChoiceItems(names, cur) { d, which ->
                d.dismiss()
                prefs.edit().putString("theme", ids[which]).apply()
                applyTheme()
                showSettings()
            }
            .setNegativeButton("Отмена", null).show()
    }

    private fun editHome() {
        val input = EditText(this)
        input.setSingleLine(true)
        input.hint = defaultHome
        input.setText(home)
        val box = FrameLayout(this)
        box.setPadding(dp(20), dp(8), dp(20), 0)
        box.addView(input)
        dialog().setTitle("Домашняя страница")
            .setView(box)
            .setPositiveButton("Сохранить") { _, _ ->
                var v = input.text.toString().trim()
                if (v.isNotEmpty() && !v.startsWith("http")) v = "https://$v"
                prefs.edit().putString("home", if (v.isEmpty()) defaultHome else v).apply()
                showSettings()
            }
            .setNegativeButton("Отмена", null).show()
    }

    // ---------- Жизненный цикл ----------

    override fun onNewIntent(intent: Intent?) {
        super.onNewIntent(intent)
        intent?.dataString?.let { addTab(it) }
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        val web = currentTab()?.web
        if (web != null && web.canGoBack()) {
            web.goBack()
        } else if (tabs.size > 1) {
            closeTab(current)
        } else {
            super.onBackPressed()
        }
    }

    override fun onPause() {
        currentTab()?.web?.onPause()
        super.onPause()
    }

    override fun onResume() {
        super.onResume()
        currentTab()?.web?.onResume()
    }

    override fun onDestroy() {
        tabs.forEach { it.web.destroy() }
        tabs.clear()
        super.onDestroy()
    }
}
