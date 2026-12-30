package dev.keytomo.passkeys

import android.util.Base64
import androidx.credentials.provider.CallingAppInfo
import okhttp3.Dns
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import org.json.JSONArray
import org.json.JSONObject
import java.net.Inet4Address
import java.net.Proxy
import java.security.MessageDigest
import java.util.concurrent.TimeUnit

internal fun sha256(bytes: ByteArray) = MessageDigest.getInstance("SHA-256").digest(bytes)
internal fun b64(bytes: ByteArray): String =
    Base64.encodeToString(bytes, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
internal fun decode(value: String, range: IntRange): ByteArray {
    require(value.length <= range.last * 2)
    val data = Base64.decode(value, Base64.URL_SAFE or Base64.NO_WRAP)
    require(data.size in range && b64(data) == value)
    return data
}

internal data class NativeCaller(val pkg: String, val origin: String, val fingerprint: String) {
    companion object {
        fun verified(info: CallingAppInfo): NativeCaller {
            // Web/privileged delegations and multiple signing identities aren't supported.
            require(!info.isOriginPopulated())
            val signer = requireNotNull(info.signingInfo.apkContentsSigners?.singleOrNull())
            val hash = sha256(signer.toByteArray())
            return NativeCaller(info.packageName, "android:apk-key-hash:" + b64(hash),
                hash.joinToString(":") { "%02X".format(it.toInt() and 255) })
        }
    }
}

private fun JSONArray.values() = (0 until length()).map { get(it) }
private fun JSONObject.descriptors(name: String): Set<String> {
    if (!has(name)) return emptySet()
    val list = getJSONArray(name)
    require(list.length() <= 128)
    return list.values().map {
        val descriptor = it as JSONObject
        require(descriptor.getString("type") == "public-key")
        descriptor.getString("id").also { id -> decode(id, 1..1023) }
    }.toSet()
}

internal data class Request(
    val create: Boolean, val rp: String, val challenge: String, val ids: Set<String>,
    val userId: String?, val username: String?
) {
    companion object {
        fun parse(json: String, create: Boolean): Request {
            require(json.length in 1..65536)
            val root = JSONObject(json)
            val rp = if (create) root.getJSONObject("rp").getString("id") else root.getString("rpId")
            require(rp.length <= 253 && rp.matches(Regex("([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]{2,63}")))
            val challenge = root.getString("challenge")
            decode(challenge, 16..1024)
            if (root.has("extensions")) {
                val extensions = root.getJSONObject("extensions")
                require(extensions.keys().asSequence().all { it == "credProps" })
            }
            if (!create) return Request(false, rp, challenge, root.descriptors("allowCredentials"), null, null)
            require(root.optString("attestation", "none") == "none")
            require(root.optJSONObject("authenticatorSelection")?.optString("authenticatorAttachment") != "cross-platform")
            val es256 = root.getJSONArray("pubKeyCredParams").values().any {
                it is JSONObject && it.optString("type") == "public-key" && it.optInt("alg") == -7
            }
            require(es256)
            val user = root.getJSONObject("user")
            val name = user.getString("name")
            require(name.isNotBlank() && name.length <= 128 &&
                name.none { it.isISOControl() || Character.getType(it) == Character.FORMAT.toInt() })
            val id = user.getString("id")
            decode(id, 1..64)
            return Request(true, rp, challenge, root.descriptors("excludeCredentials"), id, name)
        }
    }
}

// No privileged browsers, redirects, HTTP fallback, subdomain inheritance or cached decisions.
// DNS filtering is applied to the actual connection, not a separate preflight lookup.
internal fun requireAssociation(rp: String, caller: NativeCaller) {
    val url = "https://$rp/.well-known/assetlinks.json".toHttpUrl()
    require(url.host == rp && url.topPrivateDomain() != null)
    val publicDns = object : Dns {
        override fun lookup(hostname: String) = Dns.SYSTEM.lookup(hostname).filter { address ->
            val ip = address.address.map { it.toInt() and 255 }
            hostname == rp && address is Inet4Address && !address.isAnyLocalAddress &&
                !address.isLoopbackAddress && !address.isSiteLocalAddress && !address.isLinkLocalAddress &&
                ip[0] in 1..223 && ip[0] != 192 && !(ip[0] == 100 && ip[1] in 64..127) &&
                !(ip[0] == 198 && ip[1] in listOf(18, 19, 51)) && !(ip[0] == 203 && ip[1] == 0 && ip[2] == 113)
        }
    }
    val client = OkHttpClient.Builder().dns(publicDns).proxy(Proxy.NO_PROXY).followRedirects(false)
        .followSslRedirects(false).callTimeout(8, TimeUnit.SECONDS).build()
    client.newCall(okhttp3.Request.Builder().url(url).get().build()).execute().use { response ->
        require(response.code == 200 && response.isSuccessful)
        val body = requireNotNull(response.body)
        val mime = body.contentType()
        require(mime != null && mime.type == "application" && mime.subtype == "json")
        val source = body.source()
        require(!source.request(262145))
        require(associated(JSONArray(source.readUtf8()), caller))
    }
}

internal fun associated(records: JSONArray, caller: NativeCaller): Boolean = records.values().any {
    val record = it as? JSONObject ?: return@any false
    val target = record.optJSONObject("target") ?: return@any false
    target.optString("namespace") == "android_app" &&
        target.optString("package_name") == caller.pkg &&
        target.optJSONArray("sha256_cert_fingerprints")?.values()?.contains(caller.fingerprint) == true &&
        record.optJSONArray("relation")?.values()?.contains("delegate_permission/common.get_login_creds") == true
}
