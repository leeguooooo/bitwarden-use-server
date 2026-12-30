package dev.keytomo.passkeys

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyInfo
import android.security.keystore.KeyProperties
import com.upokecenter.cbor.CBORObject
import org.json.JSONArray
import org.json.JSONObject
import java.math.BigInteger
import java.security.*
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

private const val STORE = "AndroidKeyStore"
private const val META = "keytomo-passkeys-metadata-v1"
private const val PREFIX = "keytomo-device-es256-v1-"
private fun keyStore() = KeyStore.getInstance(STORE).apply { load(null) }
private fun randomId() = b64(ByteArray(32).also { SecureRandom().nextBytes(it) })
private fun String.hash() = sha256(toByteArray(Charsets.UTF_8))

internal data class Account(val id: String, val handle: String, val label: String)

private fun metadataKey(store: KeyStore): SecretKey {
    if (store.containsAlias(META)) return store.getKey(META, null) as SecretKey
    return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, STORE).run {
        init(KeyGenParameterSpec.Builder(META, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256).setUnlockedDeviceRequired(true).build())
        generateKey()
    }
}

private fun scope(caller: NativeCaller, rp: String) =
    b64(JSONArray().put(caller.pkg).put(caller.origin).put(rp).toString().hash()) + "."

private fun metadata(context: Context) = context.getSharedPreferences(META, Context.MODE_PRIVATE)

@Synchronized
internal fun accounts(context: Context, caller: NativeCaller, request: Request): List<Account> {
    val store = keyStore()
    val prefix = scope(caller, request.rp)
    return metadata(context).all.filterKeys { it.startsWith(prefix) }.map { (entry, record) ->
        val id = entry.removePrefix(prefix)
        decode(id, 32..32)
        require(store.containsAlias(PREFIX + id))
        val blob = decode(record as String, 29..4096)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, metadataKey(store), GCMParameterSpec(128, blob.copyOfRange(0, 12)))
        cipher.updateAAD(entry.toByteArray())
        val value = cipher.doFinal(blob, 12, blob.size - 12)
        try {
            val json = JSONObject(String(value, Charsets.UTF_8))
            Account(id, json.getString("handle"), json.getString("label"))
        } finally { value.fill(0) }
    }
}

private fun clientData(caller: NativeCaller, request: Request) = JSONObject()
    .put("type", if (request.create) "webauthn.create" else "webauthn.get")
    .put("challenge", request.challenge).put("origin", caller.origin)
    .put("androidPackageName", caller.pkg).put("crossOrigin", false).toString().toByteArray()

private fun credential(id: String, response: JSONObject) = JSONObject().put("id", id).put("rawId", id)
    .put("type", "public-key").put("authenticatorAttachment", "platform")
    .put("response", response).put("clientExtensionResults", JSONObject()).toString()

private fun coordinate(number: BigInteger): ByteArray {
    val value = number.toByteArray()
    require(number.signum() >= 0 && number.bitLength() <= 256)
    return (ByteArray(32) + value).takeLast(32).toByteArray()
}

private fun attestation(id: String, key: ECPublicKey, caller: NativeCaller, request: Request): String {
    val cose = CBORObject.NewMap().Add(1, 2).Add(3, -7).Add(-1, 1)
        .Add(-2, coordinate(key.w.affineX)).Add(-3, coordinate(key.w.affineY)).EncodeToBytes()
    // UP, UV and AT. No cloud backup or signature counter. None attestation uses a zero AAGUID.
    val data = request.rp.hash() + byteArrayOf(0x45) + ByteArray(4 + 16) +
        byteArrayOf(0, 32) + decode(id, 32..32) + cose
    val attested = CBORObject.NewMap().Add("fmt", "none").Add("attStmt", CBORObject.NewMap())
        .Add("authData", data).EncodeToBytes()
    return credential(id, JSONObject().put("clientDataJSON", b64(clientData(caller, request)))
        .put("attestationObject", b64(attested)).put("transports", JSONArray().put("internal"))
        .put("publicKey", b64(key.encoded)).put("publicKeyAlgorithm", -7).put("authenticatorData", b64(data)))
}

// Called only from a successful strong biometric callback for this request.
@Synchronized
internal fun register(context: Context, caller: NativeCaller, request: Request): String {
    val all = accounts(context, caller, request)
    require(request.create && all.none { it.id in request.ids || it.handle == request.userId })
    val id = randomId()
    val alias = PREFIX + id
    val store = keyStore()
    require(!store.containsAlias(alias))
    try {
        val generator = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, STORE)
        generator.initialize(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN)
            .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
            .setDigests(KeyProperties.DIGEST_SHA256).setUserAuthenticationRequired(true)
            .setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG)
            .setInvalidatedByBiometricEnrollment(true).build())
        val pair = generator.generateKeyPair()
        val info = KeyFactory.getInstance(KeyProperties.KEY_ALGORITHM_EC, STORE)
            .getKeySpec(pair.private, KeyInfo::class.java)
        require(info.securityLevel == KeyProperties.SECURITY_LEVEL_TRUSTED_ENVIRONMENT ||
            info.securityLevel == KeyProperties.SECURITY_LEVEL_STRONGBOX)
        require(info.isUserAuthenticationRequirementEnforcedBySecureHardware)
        val result = attestation(id, pair.public as ECPublicKey, caller, request)
        val entry = scope(caller, request.rp) + id
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, metadataKey(store))
        require(cipher.iv.size == 12)
        cipher.updateAAD(entry.toByteArray())
        val data = JSONObject().put("handle", request.userId).put("label", request.username).toString().toByteArray()
        val encrypted = try { cipher.doFinal(data) } finally { data.fill(0) }
        require(metadata(context).edit().putString(entry, b64(cipher.iv + encrypted)).commit())
        return result
    } catch (error: Exception) {
        store.deleteEntry(alias)
        throw error
    }
}

// The opaque keystore handle is passed only to Signature, never serialized or returned.
internal fun operation(account: Account): Signature = Signature.getInstance("SHA256withECDSA").apply {
    initSign(keyStore().getKey(PREFIX + account.id, null) as PrivateKey)
}

internal fun assertion(account: Account, caller: NativeCaller, request: Request, authorized: Signature): String {
    require(!request.create && (request.ids.isEmpty() || account.id in request.ids))
    val client = clientData(caller, request)
    val data = request.rp.hash() + byteArrayOf(0x05, 0, 0, 0, 0)
    authorized.update(data + sha256(client))
    return credential(account.id, JSONObject().put("clientDataJSON", b64(client))
        .put("authenticatorData", b64(data)).put("userHandle", account.handle)
        .put("signature", b64(authorized.sign())))
}
