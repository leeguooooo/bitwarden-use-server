@file:Suppress("DEPRECATION")

package dev.keytomo.autofill

import android.app.Activity
import android.app.AlertDialog
import android.app.PendingIntent
import android.app.assist.AssistStructure
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.*
import android.service.autofill.*
import android.text.InputType
import android.view.View
import android.view.WindowManager
import android.view.autofill.AutofillId
import android.view.autofill.AutofillManager
import android.view.autofill.AutofillValue
import android.webkit.*
import android.widget.RemoteViews
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONObject
import java.security.MessageDigest
import java.util.UUID
import java.util.concurrent.atomic.AtomicReference

private const val ORIGIN = "https://appassets.androidplatform.net"
private const val PAGE = "$ORIGIN/index.html"
private const val TIMEOUT = 120_000L
private val files = setOf("index.html", "picker.css", "picker.js", "policy.js",
    "client.js", "crypto.js", "offline.js", "storage.js")

private data class Target(val pkg: String, val binding: String, val user: AutofillId, val pass: AutofillId)
private data class Ticket(val id: String, val target: Target, val deadline: Long)
// No credentials, entered values, intents or AssistStructure are retained.
private val pending = AtomicReference<Ticket?>(null)

private fun Context.binding(pkg: String): String? {
    if (pkg == packageName || !pkg.matches(Regex("[a-zA-Z][a-zA-Z0-9_]*(\\.[a-zA-Z][a-zA-Z0-9_]*)+"))) return null
    val info = packageManager.getPackageInfo(pkg, PackageManager.GET_SIGNING_CERTIFICATES)
    val cert = info.signingInfo?.apkContentsSigners?.singleOrNull() ?: return null
    val hash = MessageDigest.getInstance("SHA-256").digest(cert.toByteArray())
        .joinToString("") { "%02x".format(it.toInt() and 255) }
    return "keytomo-app://$pkg/sha256/$hash"
}

// Deliberately narrow: one window with exactly two native text inputs, both hinted.
private fun Context.inspect(structure: AssistStructure): Target? {
    if (structure.windowNodeCount != 1) return null
    val pkg = structure.activityComponent?.packageName ?: return null
    var user: AutofillId? = null
    var pass: AutofillId? = null
    var focused = false
    var remaining = 512
    fun visit(node: AssistStructure.ViewNode, visible: Boolean): Boolean {
        if (--remaining < 0 || node.childCount > remaining || node.webDomain != null ||
            node.webScheme != null || node.htmlInfo != null || node.className?.contains("WebView") == true) return false
        val shown = visible && node.visibility == View.VISIBLE && node.alpha > 0f
        if (node.autofillType == View.AUTOFILL_TYPE_TEXT) {
            if (!shown || !node.isEnabled || node.width <= 0 || node.height <= 0 ||
                node.className != "android.widget.EditText") return false
            val id = node.autofillId ?: return false
            // Some platforms add both username and email hints. Reject mixed
            // purposes. When hints are stripped, only trust exact app resource
            // IDs for a current login, never labels, placeholders or field text.
            val roles = node.autofillHints.orEmpty().map { hint ->
                when (hint) {
                    View.AUTOFILL_HINT_USERNAME, View.AUTOFILL_HINT_EMAIL_ADDRESS -> View.AUTOFILL_HINT_USERNAME
                    View.AUTOFILL_HINT_PASSWORD -> View.AUTOFILL_HINT_PASSWORD
                    else -> return false
                }
            }.distinct()
            val hint = if (roles.isEmpty()) {
                if (node.idPackage != pkg || node.idType != "id") return false
                when (node.idEntry) {
                    "username", "login_username", "login_email" -> View.AUTOFILL_HINT_USERNAME
                    "password", "login_password", "current_password" -> View.AUTOFILL_HINT_PASSWORD
                    else -> return false
                }
            } else roles.singleOrNull() ?: return false
            if ((node.inputType and InputType.TYPE_MASK_CLASS) != InputType.TYPE_CLASS_TEXT) return false
            val variation = node.inputType and InputType.TYPE_MASK_VARIATION
            when (hint) {
                View.AUTOFILL_HINT_USERNAME, View.AUTOFILL_HINT_EMAIL_ADDRESS -> {
                    if (user != null || variation !in setOf(InputType.TYPE_TEXT_VARIATION_NORMAL,
                            InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS)) return false
                    user = id
                }
                View.AUTOFILL_HINT_PASSWORD -> {
                    if (pass != null || variation != InputType.TYPE_TEXT_VARIATION_PASSWORD) return false
                    pass = id
                }
                else -> return false
            }
            focused = focused || node.isFocused
        }
        for (i in 0 until node.childCount) if (!visit(node.getChildAt(i), shown)) return false
        return true
    }
    if (!visit(structure.getWindowNodeAt(0).rootViewNode, true) || !focused || user == pass) return null
    return Target(pkg, binding(pkg) ?: return null, user ?: return null, pass ?: return null)
}

private fun Context.presentation(pkg: String) =
    RemoteViews(packageName, android.R.layout.simple_list_item_1).apply {
        setTextViewText(android.R.id.text1, "KeyTomo · $pkg")
    }

class KeyTomoService : AutofillService() {
    override fun onSaveRequest(request: SaveRequest, callback: SaveCallback) = callback.onSuccess()

    override fun onFillRequest(request: FillRequest, signal: CancellationSignal, callback: FillCallback) {
        if (signal.isCanceled) return
        val response = runCatching {
            if (Build.VERSION.SDK_INT < 31) return@runCatching null
            val target = inspect(request.fillContexts.last().structure) ?: return@runCatching null
            val ticket = Ticket(UUID.randomUUID().toString(), target, SystemClock.elapsedRealtime() + TIMEOUT)
            pending.set(ticket)
            // Mutable only for the framework's EXTRA_ASSIST_STRUCTURE. The component and
            // single-use nonce are explicit and immutable to the fill-in intent.
            val intent = Intent(this, PickerActivity::class.java).setData(Uri.parse("keytomo-fill://request/" + ticket.id))
            val sender = PendingIntent.getActivity(this, 0, intent,
                PendingIntent.FLAG_ONE_SHOT or PendingIntent.FLAG_MUTABLE)
            val locked = Dataset.Builder(presentation(target.pkg)).setValue(target.user, null)
                .setValue(target.pass, null).setAuthentication(sender.intentSender).build()
            FillResponse.Builder().addDataset(locked).build()
        }.getOrNull()
        if (!signal.isCanceled) callback.onSuccess(response)
    }
}

class PickerActivity : Activity() {
    private val timer = Handler(Looper.getMainLooper())
    private var picker: WebView? = null
    private var dialog: AlertDialog? = null

    override fun onCreate(state: Bundle?) {
        super.onCreate(null)
        setResult(RESULT_CANCELED)
        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        if (state != null || Build.VERSION.SDK_INT < 31 || !WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            finish()
            return
        }
        window.setHideOverlayWindows(true)
        val ticket = pending.getAndSet(null)
        val actual = runCatching {
            intent.getParcelableExtra<AssistStructure>(AutofillManager.EXTRA_ASSIST_STRUCTURE)?.let { inspect(it) }
        }.getOrNull()
        if (ticket == null || ticket.deadline <= SystemClock.elapsedRealtime() ||
            ticket.id != intent.data?.lastPathSegment || ticket.target != actual) {
            finish()
            return
        }
        timer.postDelayed({ finish() }, ticket.deadline - SystemClock.elapsedRealtime())
        val web = WebView(this)
        picker = web
        web.importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS
        web.filterTouchesWhenObscured = true
        web.isSaveEnabled = false
        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = false
            allowFileAccess = false
            allowContentAccess = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            cacheMode = WebSettings.LOAD_NO_CACHE
            setSaveFormData(false)
            setSupportMultipleWindows(false)
        }
        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(v: WebView, request: WebResourceRequest) = true
            override fun shouldInterceptRequest(v: WebView, request: WebResourceRequest): WebResourceResponse? {
                val url = request.url
                val denied = { WebResourceResponse("text/plain", "UTF-8", 403, "Forbidden", emptyMap(), null) }
                if (url.scheme != "https") return denied()
                if (url.host != "appassets.androidplatform.net") return if (request.isForMainFrame) denied() else null
                val file = url.lastPathSegment ?: return denied()
                if (file !in files || url.encodedPath != "/$file" || url.authority != url.host) return denied()
                val mime = when (file.substringAfterLast('.')) {
                    "css" -> "text/css"
                    "js" -> "text/javascript"
                    else -> "text/html"
                }
                return WebResourceResponse(mime, "UTF-8", 200, "OK",
                    mapOf("Cache-Control" to "no-store", "X-Content-Type-Options" to "nosniff"),
                    assets.open("keytomo-picker/$file"))
            }
        }
        WebViewCompat.addWebMessageListener(web, "keytomoChoice", setOf(ORIGIN)) { view, message, origin, main, _ ->
            if (main && origin.toString().trimEnd('/') == ORIGIN && view === picker &&
                view.url?.substringBefore('#') == PAGE && hasWindowFocus() && !isFinishing && dialog == null) {
                runCatching { confirm(ticket, JSONObject(message.data ?: "")) }.onFailure { finish() }
            }
        }
        setContentView(web)
        web.loadUrl(PAGE + "#" + Uri.encode(ticket.target.binding))
    }

    private fun confirm(ticket: Ticket, result: JSONObject) {
        val target = ticket.target
        require(result.getString("binding") == target.binding)
        val user = result.getString("user")
        val pass = result.getString("password")
        require(user.isNotBlank() && pass.isNotEmpty() && user.length <= 256 &&
            user.none { it.isISOControl() || Character.getType(it) == Character.FORMAT.toInt() })
        val question = when (resources.configuration.locales[0].language) {
            "zh" -> "填入账号和密码？"
            "ja" -> "アカウントとパスワードを入力しますか？"
            else -> "Fill username and password?"
        }
        dialog = AlertDialog.Builder(this).setTitle(question)
            .setMessage(target.pkg + "\n\n" + user)
            .setNegativeButton(android.R.string.cancel) { _, _ -> finish() }
            .setOnCancelListener { finish() }
            .setPositiveButton(android.R.string.ok) { _, _ ->
                if (!isFinishing && SystemClock.elapsedRealtime() < ticket.deadline &&
                    runCatching { binding(target.pkg) }.getOrNull() == target.binding) {
                    val dataset = Dataset.Builder(presentation(target.pkg))
                        .setValue(target.user, AutofillValue.forText(user))
                        .setValue(target.pass, AutofillValue.forText(pass)).build()
                    setResult(RESULT_OK, Intent()
                        .putExtra(AutofillManager.EXTRA_AUTHENTICATION_RESULT, dataset)
                        .putExtra(AutofillManager.EXTRA_AUTHENTICATION_RESULT_EPHEMERAL_DATASET, true))
                }
                finish()
            }.show()
        dialog?.window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        dialog?.getButton(AlertDialog.BUTTON_POSITIVE)?.filterTouchesWhenObscured = true
    }

    override fun onStop() {
        if (!isFinishing) finish()
        super.onStop()
    }

    override fun onDestroy() {
        timer.removeCallbacksAndMessages(null)
        dialog?.dismiss()
        picker?.let { (it.parent as? android.view.ViewGroup)?.removeView(it); it.destroy() }
        picker = null
        super.onDestroy()
    }
}
