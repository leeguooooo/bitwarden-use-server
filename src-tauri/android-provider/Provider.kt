@file:Suppress("DEPRECATION")

package dev.keytomo.autofill

import android.app.Activity
import android.app.AlertDialog
import android.app.PendingIntent
import android.app.assist.AssistStructure
import android.content.ComponentName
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

private const val ORIGIN = "https://appassets.androidplatform.net"
private const val PAGE = "$ORIGIN/index.html"
private const val TIMEOUT = 120_000L
private val files = setOf("index.html", "picker.css", "picker.js", "policy.js", "personal-access.js", "totp.js",
    "client.js", "crypto.js", "offline.js", "drafts.js", "storage.js")

private data class Target(val pkg: String, val binding: String, val user: AutofillId?, val credential: AutofillId) {
    val oneTime: Boolean get() = user == null
}
private data class Ticket(val id: String, val target: Target, val deadline: Long)
// No credentials, entered values, intents or AssistStructure are retained.
private val requests = FillRequests<Ticket>()

private fun Context.binding(pkg: String): String? {
    if (pkg == packageName || !pkg.matches(Regex("[a-zA-Z][a-zA-Z0-9_]*(\\.[a-zA-Z][a-zA-Z0-9_]*)+"))) return null
    val info = packageManager.getPackageInfo(pkg, PackageManager.GET_SIGNING_CERTIFICATES)
    val cert = info.signingInfo?.apkContentsSigners?.singleOrNull() ?: return null
    val hash = MessageDigest.getInstance("SHA-256").digest(cert.toByteArray())
        .joinToString("") { "%02x".format(it.toInt() and 255) }
    return "keytomo-app://$pkg/sha256/$hash"
}

// One native login pair OR one explicitly hinted authenticator-code input.
private fun Context.inspect(structure: AssistStructure): Target? {
    if (structure.windowNodeCount != 1) return null
    val pkg = structure.activityComponent?.packageName ?: return null
    var user: AutofillId? = null
    var pass: AutofillId? = null
    var otp: AutofillId? = null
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
            // Android 15 appends passwordAuto to an explicitly hinted password.
            // Never infer a role from passwordAuto alone, labels, IDs or input text.
            val hints = node.autofillHints?.toSet() ?: return false
            val hint = when {
                hints.isEmpty() -> return false
                hints == setOf("2faAppOTPCode") -> "2faAppOTPCode"
                hints.all { it == View.AUTOFILL_HINT_USERNAME || it == View.AUTOFILL_HINT_EMAIL_ADDRESS } ->
                    View.AUTOFILL_HINT_USERNAME
                View.AUTOFILL_HINT_PASSWORD in hints &&
                    hints.all { it == View.AUTOFILL_HINT_PASSWORD || it == "passwordAuto" } ->
                    View.AUTOFILL_HINT_PASSWORD
                else -> return false
            }
            val kind = node.inputType and InputType.TYPE_MASK_CLASS
            if (hint != "2faAppOTPCode" && kind != InputType.TYPE_CLASS_TEXT) return false
            val variation = node.inputType and InputType.TYPE_MASK_VARIATION
            when (hint) {
                "2faAppOTPCode" -> {
                    if (otp != null || !node.isFocused ||
                        kind !in setOf(InputType.TYPE_CLASS_TEXT, InputType.TYPE_CLASS_NUMBER) ||
                        variation != 0) return false
                    otp = id
                }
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
    if (!visit(structure.getWindowNodeAt(0).rootViewNode, true) || !focused) return null
    otp?.let { code ->
        if (user != null || pass != null) return null
        return Target(pkg, binding(pkg) ?: return null, null, code)
    }
    if (user == pass) return null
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
        // WebView can request Autofill while the user unlocks this very picker.
        // Decline before replacing the originating application's one-shot ticket.
        // Every other request still supersedes it, including unsupported forms.
        val structure = request.fillContexts.lastOrNull()?.structure
        if (structure?.activityComponent == ComponentName(this, PickerActivity::class.java)) {
            callback.onSuccess(null)
            return
        }
        val id = UUID.randomUUID().toString()
        val deadline = SystemClock.elapsedRealtime() + TIMEOUT
        requests.begin(id, deadline)
        signal.setOnCancelListener { requests.cancel(id) }
        val response = runCatching {
            if (Build.VERSION.SDK_INT < 31) return@runCatching null
            val target = inspect(structure ?: return@runCatching null) ?: return@runCatching null
            val ticket = Ticket(id, target, deadline)
            if (!requests.offer(id, ticket, SystemClock.elapsedRealtime())) return@runCatching null
            // Mutable only for the framework's EXTRA_ASSIST_STRUCTURE. The component and
            // single-use nonce are explicit and immutable to the fill-in intent.
            val intent = Intent(this, PickerActivity::class.java).setData(Uri.parse("keytomo-fill://request/" + ticket.id))
            val sender = PendingIntent.getActivity(this, 0, intent,
                PendingIntent.FLAG_ONE_SHOT or PendingIntent.FLAG_MUTABLE)
            val offer = Dataset.Builder(presentation(target.pkg))
            target.user?.let { offer.setValue(it, null) }
            val locked = offer.setValue(target.credential, null).setAuthentication(sender.intentSender).build()
            FillResponse.Builder().addDataset(locked).build()
        }.getOrNull()
        if (response == null || signal.isCanceled) requests.cancel(id)
        if (!signal.isCanceled) callback.onSuccess(response)
    }
}

class PickerActivity : Activity() {
    private val timer = Handler(Looper.getMainLooper())
    private var picker: WebView? = null
    private var dialog: AlertDialog? = null
    private var ownedRequest: String? = null
    private var challenge: String? = null
    private var afterFocus: (() -> Unit)? = null

    override fun onWindowFocusChanged(focused: Boolean) {
        super.onWindowFocusChanged(focused)
        if (focused) dispatchApproval()
    }

    private fun dispatchApproval() {
        if (!hasWindowFocus() || isFinishing) return
        val send = afterFocus ?: return
        afterFocus = null
        runCatching { send() }.onFailure { finish() }
    }

    override fun onCreate(state: Bundle?) {
        super.onCreate(null)
        setResult(RESULT_CANCELED)
        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        if (state != null || Build.VERSION.SDK_INT < 31 || !WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            finish()
            return
        }
        window.setHideOverlayWindows(true)
        val ticket = requests.claim(intent.data?.lastPathSegment, SystemClock.elapsedRealtime())
        ownedRequest = ticket?.id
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
        WebViewCompat.addWebMessageListener(web, "keytomoChoice", setOf(ORIGIN)) { view, message, origin, main, reply ->
            if (main && origin.toString().trimEnd('/') == ORIGIN && view === picker &&
                view.url?.substringBefore('#') == PAGE && hasWindowFocus() && !isFinishing && dialog == null) {
                runCatching {
                    val result = JSONObject(message.data ?: "")
                    if (challenge != null) deliverCode(ticket, result)
                    else confirm(ticket, result) { nonce -> reply.postMessage(nonce) }
                }.onFailure { finish() }
            }
        }
        setContentView(web)
        val prefix = if (ticket.target.oneTime) "#otp:" else "#"
        web.loadUrl(PAGE + prefix + Uri.encode(ticket.target.binding))
    }

    private fun valid(ticket: Ticket): Boolean = !isFinishing &&
        requests.active(ticket.id, SystemClock.elapsedRealtime()) &&
        runCatching { binding(ticket.target.pkg) }.getOrNull() == ticket.target.binding

    private fun deliverCode(ticket: Ticket, result: JSONObject) {
        val nonce = requireNotNull(challenge)
        challenge = null
        require(ticket.target.oneTime && valid(ticket) && result.length() == 5 &&
            result.get("binding") == ticket.target.binding && result.get("challenge") == nonce)
        val code = result.get("code") as String
        val generated = result.get("generated") as Long
        val expires = result.get("expires") as Long
        val now = System.currentTimeMillis()
        require(code.matches(Regex("[0-9]{6,8}")) && generated in (now - 5000L)..now &&
            expires in (now + 1001L)..(generated + 86400000L))
        val dataset = Dataset.Builder(presentation(ticket.target.pkg))
            .setValue(ticket.target.credential, AutofillValue.forText(code)).build()
        complete(ticket, dataset)
    }

    private fun complete(ticket: Ticket, dataset: Dataset) {
        if (!valid(ticket) || !requests.complete(ticket.id, SystemClock.elapsedRealtime())) {
            finish()
            return
        }
        setResult(RESULT_OK, Intent()
            .putExtra(AutofillManager.EXTRA_AUTHENTICATION_RESULT, dataset)
            .putExtra(AutofillManager.EXTRA_AUTHENTICATION_RESULT_EPHEMERAL_DATASET, true))
        finish()
    }

    private fun confirm(ticket: Ticket, result: JSONObject, reply: (String) -> Unit) {
        val target = ticket.target
        require(valid(ticket) && result.get("binding") == target.binding)
        require(result.length() == (if (target.oneTime) 2 else 3))
        val user = result.get("user") as String
        val pass = if (target.oneTime) null else result.get("password") as String
        require(user.isNotBlank() && (target.oneTime || !pass.isNullOrEmpty()) && user.length <= 256 &&
            user.none { it.isISOControl() || Character.getType(it) == Character.FORMAT.toInt() })
        val lang = resources.configuration.locales[0].language
        val question = if (target.oneTime) when (lang) {
            "zh" -> "仅填入动态验证码？"
            "ja" -> "認証コードのみを入力しますか？"
            else -> "Fill only the authenticator code?"
        } else when (lang) {
            "zh" -> "填入账号和密码？"
            "ja" -> "アカウントとパスワードを入力しますか？"
            else -> "Fill username and password?"
        }
        dialog = AlertDialog.Builder(this).setTitle(question)
            .setMessage(target.pkg + "\n\n" + user)
            .setNegativeButton(android.R.string.cancel) { _, _ -> finish() }
            .setOnCancelListener { finish() }
            .setPositiveButton(android.R.string.ok) { _, _ ->
                if (!valid(ticket)) {
                    finish()
                } else if (target.oneTime) {
                    val nonce = UUID.randomUUID().toString()
                    challenge = nonce
                    afterFocus = {
                        if (valid(ticket) && challenge == nonce) reply(nonce) else finish()
                    }
                    dialog = null
                    picker?.post { dispatchApproval() }
                } else {
                    val dataset = Dataset.Builder(presentation(target.pkg))
                        .setValue(requireNotNull(target.user), AutofillValue.forText(user))
                        .setValue(target.credential, AutofillValue.forText(requireNotNull(pass))).build()
                    complete(ticket, dataset)
                }
            }.show()
        dialog?.window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        dialog?.getButton(AlertDialog.BUTTON_POSITIVE)?.filterTouchesWhenObscured = true
    }

    private fun revoke() {
        ownedRequest?.let { requests.cancel(it) }
        ownedRequest = null
        afterFocus = null
        challenge = null
    }

    override fun onStop() {
        revoke()
        if (!isFinishing) finish()
        super.onStop()
    }

    override fun onDestroy() {
        revoke()
        timer.removeCallbacksAndMessages(null)
        dialog?.dismiss()
        picker?.let { (it.parent as? android.view.ViewGroup)?.removeView(it); it.destroy() }
        picker = null
        super.onDestroy()
    }
}
