package dev.keytomo.passkeys

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class AssociationTest {
    private val caller = NativeCaller("org.example.demo", "fixture", "AA:BB:CC")
    private fun records(pkg: String = caller.pkg, cert: String = caller.fingerprint,
                        relation: String = "delegate_permission/common.get_login_creds"): JSONArray =
        JSONArray().put(JSONObject().put("relation", JSONArray().put(relation))
            .put("target", JSONObject().put("namespace", "android_app")
                .put("package_name", pkg).put("sha256_cert_fingerprints", JSONArray().put(cert))))

    @Test fun exactAssociation() = assertTrue(associated(records(), caller))
    @Test fun wrongCertificate() = assertFalse(associated(records(cert = "AA:BB:DD"), caller))
    @Test fun wrongPackage() = assertFalse(associated(records(pkg = "org.example.demo.b"), caller))
    @Test fun browsingIsNotLogin() =
        assertFalse(associated(records(relation = "delegate_permission/common.handle_all_urls"), caller))
    @Test fun unrelatedClaimsCannotCombine() =
        assertFalse(associated(records(cert = "AC").put(records(pkg = "org.untrusted").get(0)), caller))
}
