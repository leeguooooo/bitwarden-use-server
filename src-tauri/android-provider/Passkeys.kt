package dev.keytomo.passkeys

import android.app.Activity
import android.app.AlertDialog
import android.app.PendingIntent
import android.content.Intent
import android.hardware.biometrics.BiometricManager.Authenticators.BIOMETRIC_STRONG
import android.hardware.biometrics.BiometricPrompt
import android.net.Uri
import android.os.*
import android.view.WindowManager
import androidx.annotation.RequiresApi
import androidx.credentials.*
import androidx.credentials.exceptions.*
import androidx.credentials.exceptions.publickeycredential.CreatePublicKeyCredentialDomException
import androidx.credentials.exceptions.publickeycredential.GetPublicKeyCredentialDomException
import androidx.credentials.provider.*
import org.json.JSONObject
import java.util.UUID
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.atomic.AtomicReference

private data class Ticket(val token: String, val create: Boolean, val rp: String?, val challenge: String?, val caller: NativeCaller?,
                          val until: Long, val session: Long)
private val generation = AtomicLong()
private val pending = AtomicReference<Ticket?>()

@RequiresApi(34)
class PasskeyService : CredentialProviderService() {
    override fun onClearCredentialStateRequest(request: ProviderClearCredentialStateRequest,
        cancellationSignal: CancellationSignal, callback: OutcomeReceiver<Void?, ClearCredentialException>) {
        generation.incrementAndGet()
        pending.set(null)
        callback.onResult(null)
    }

    private fun offer(query: String, create: Boolean, caller: CallingAppInfo?): PendingIntent {
        // Begin requests can omit sensitive fields. Only parse the full request
        // from the framework after explicit provider selection.
        require(query.length in 1..65536)
        val options = JSONObject(query)
        val rp = if (create) options.optJSONObject("rp")?.optString("id") else options.optString("rpId")
        val ticket = Ticket(UUID.randomUUID().toString(), create, rp?.takeIf { it.isNotBlank() },
            options.optString("challenge").takeIf { it.isNotBlank() }, caller?.let { NativeCaller.verified(it) },
            SystemClock.elapsedRealtime() + 90_000, generation.get())
        pending.set(ticket)
        val intent = Intent(this, PasskeyActivity::class.java)
            .setData(Uri.parse("keytomo-passkey://request/" + ticket.token))
        return PendingIntent.getActivity(this, 0, intent, PendingIntent.FLAG_ONE_SHOT or PendingIntent.FLAG_MUTABLE)
    }

    override fun onBeginCreateCredentialRequest(request: BeginCreateCredentialRequest,
        cancellationSignal: CancellationSignal,
        callback: OutcomeReceiver<BeginCreateCredentialResponse, CreateCredentialException>) {
        if (cancellationSignal.isCanceled) return
        val response = runCatching {
            require(request is BeginCreatePublicKeyCredentialRequest && request.clientDataHash == null)
            val intent = offer(request.requestJson, true, request.callingAppInfo)
            BeginCreateCredentialResponse(listOf(CreateEntry.Builder("KeyTomo · Android", intent).build()))
        }.getOrElse { BeginCreateCredentialResponse() }
        if (!cancellationSignal.isCanceled) callback.onResult(response)
    }

    override fun onBeginGetCredentialRequest(request: BeginGetCredentialRequest,
        cancellationSignal: CancellationSignal,
        callback: OutcomeReceiver<BeginGetCredentialResponse, GetCredentialException>) {
        if (cancellationSignal.isCanceled) return
        // No account list, network, or local metadata lookup before the user chooses KeyTomo.
        val response = runCatching {
            val option = request.beginGetCredentialOptions.filterIsInstance<BeginGetPublicKeyCredentialOption>().single()
            require(option.clientDataHash == null)
            val intent = offer(option.requestJson, false, request.callingAppInfo)
            val entry = PublicKeyCredentialEntry.Builder(this, "KeyTomo · Android", intent, option).build()
            BeginGetCredentialResponse(listOf(entry))
        }.getOrElse { BeginGetCredentialResponse() }
        if (!cancellationSignal.isCanceled) callback.onResult(response)
    }
}

@RequiresApi(34)
class PasskeyActivity : Activity() {
    private val timer = Handler(Looper.getMainLooper())
    private val cancel = CancellationSignal()
    private lateinit var ticket: Ticket
    private lateinit var caller: NativeCaller
    private var dialog: AlertDialog? = null
    private lateinit var req: Request

    private fun active() = !isFinishing && !isDestroyed && !cancel.isCanceled &&
        ticket.session == generation.get() && SystemClock.elapsedRealtime() < ticket.until
    private fun text(en: String, zh: String, ja: String) = when (resources.configuration.locales[0].language) {
        "zh" -> zh
        "ja" -> ja
        else -> en
    }

    private fun verifyFinal(): NativeCaller {
        val info: CallingAppInfo
        val json: String
        if (ticket.create) {
            val resolved = requireNotNull(PendingIntentHandler.retrieveProviderCreateCredentialRequest(intent))
            val option = resolved.callingRequest as CreatePublicKeyCredentialRequest
            require(option.clientDataHash == null)
            info = resolved.callingAppInfo
            json = option.requestJson
        } else {
            val resolved = requireNotNull(PendingIntentHandler.retrieveProviderGetCredentialRequest(intent))
            val option = resolved.credentialOptions.single() as GetPublicKeyCredentialOption
            require(option.clientDataHash == null)
            info = resolved.callingAppInfo
            json = option.requestJson
        }
        val identity = NativeCaller.verified(info)
        val parsed = Request.parse(json, ticket.create)
        require(ticket.caller == null || ticket.caller == identity)
        require(ticket.rp == null || ticket.rp == parsed.rp)
        require(ticket.challenge == null || ticket.challenge == parsed.challenge)
        if (::req.isInitialized) require(req == parsed) else req = parsed
        return identity
    }

    override fun onCreate(state: Bundle?) {
        super.onCreate(null)
        setResult(RESULT_CANCELED)
        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        window.setHideOverlayWindows(true)
        ticket = pending.getAndSet(null) ?: return finish()
        if (state != null || ticket.token != intent.data?.lastPathSegment || !active()) return finish()
        caller = runCatching { verifyFinal() }.getOrElse { return finish() }
        timer.postDelayed({ finish() }, ticket.until - SystemClock.elapsedRealtime())
        val title = if (req.create) text("Create device passkey?", "创建本机通行密钥？", "端末にパスキーを作成しますか？")
                    else text("Use device passkey?", "使用本机通行密钥？", "端末のパスキーを使いますか？")
        val explanation = text("Check app association over HTTPS. Device only; no backup.",
            "通过 HTTPS 核验应用关联。仅保存在本机，不可备份。", "HTTPS で連携を確認します。端末限定、バックアップなし。")
        show(AlertDialog.Builder(this).setTitle(title)
            .setMessage(req.rp + "\n" + caller.pkg + "\n" + (req.username ?: "") + "\n" + explanation)
            .setPositiveButton(android.R.string.ok) { _, _ -> checkAssociation() })
    }

    private fun show(builder: AlertDialog.Builder) {
        val alert = builder.setOnCancelListener { finish() }
            .setNegativeButton(android.R.string.cancel) { _, _ -> finish() }.create()
        alert.window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        alert.show()
        alert.window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        alert.getButton(AlertDialog.BUTTON_POSITIVE)?.filterTouchesWhenObscured = true
        alert.listView?.filterTouchesWhenObscured = true
        dialog = alert
    }

    private fun checkAssociation() {
        if (!active()) return finish()
        Thread {
            val valid = runCatching { requireAssociation(req.rp, caller) }.isSuccess
            runOnUiThread {
                if (!active()) finish()
                else if (!valid) reject(true)
                else runCatching { selectAccount() }.onFailure { reject(false) }
            }
        }.start()
    }

    private fun reject(security: Boolean) {
        if (!active()) return finish()
        val result = Intent()
        if (req.create) PendingIntentHandler.setCreateCredentialException(result,
            if (security) CreatePublicKeyCredentialDomException(androidx.credentials.exceptions.domerrors.SecurityError())
            else CreateCredentialUnknownException())
        else PendingIntentHandler.setGetCredentialException(result,
            if (security) GetPublicKeyCredentialDomException(androidx.credentials.exceptions.domerrors.SecurityError())
            else GetCredentialUnknownException())
        setResult(RESULT_OK, result)
        finish()
    }

    private fun selectAccount() {
        if (req.create) return verifyUser(null)
        val options = accounts(this, caller, req).filter { req.ids.isEmpty() || it.id in req.ids }
        require(options.isNotEmpty())
        show(AlertDialog.Builder(this).setTitle(req.rp)
            .setItems(options.map { it.label }.toTypedArray()) { _, i ->
                runCatching { verifyUser(options[i]) }.onFailure { reject(false) }
            })
    }

    private fun verifyUser(account: Account?) {
        require(active() && req.create == (account == null))
        val prompt = BiometricPrompt.Builder(this)
            .setAllowedAuthenticators(BIOMETRIC_STRONG)
            .setTitle(req.rp).setSubtitle(account?.label ?: requireNotNull(req.username))
            .setDescription(caller.pkg)
            .setConfirmationRequired(true)
            .setNegativeButton(getString(android.R.string.cancel), mainExecutor) { _, _ -> finish() }
            .build()
        val op = account?.let { operation(it) }
        val listener = object : BiometricPrompt.AuthenticationCallback() {
            override fun onAuthenticationError(errorCode: Int, errString: CharSequence) { finish() }
            override fun onAuthenticationSucceeded(auth: BiometricPrompt.AuthenticationResult) {
                if (!active()) return finish()
                runCatching {
                    require(auth.authenticationType == BiometricPrompt.AUTHENTICATION_RESULT_TYPE_BIOMETRIC)
                    require(verifyFinal() == caller)
                    val result = Intent()
                    if (account == null) {
                        val creation = register(this@PasskeyActivity, caller, req)
                        PendingIntentHandler.setCreateCredentialResponse(result, CreatePublicKeyCredentialResponse(creation))
                    } else {
                        val signature = requireNotNull(auth.cryptoObject?.signature)
                        require(signature === op)
                        val proof = assertion(account, caller, req, signature)
                        PendingIntentHandler.setGetCredentialResponse(result, GetCredentialResponse(PublicKeyCredential(proof)))
                    }
                    setResult(RESULT_OK, result)
                    finish()
                }.onFailure { reject(false) }
            }
        }
        if (op == null) prompt.authenticate(cancel, mainExecutor, listener)
        else prompt.authenticate(BiometricPrompt.CryptoObject(op), cancel, mainExecutor, listener)
    }

    override fun onStop() {
        cancel.cancel()
        finish()
        super.onStop()
    }
    override fun onDestroy() {
        timer.removeCallbacksAndMessages(null)
        cancel.cancel()
        dialog?.dismiss()
        super.onDestroy()
    }
}
