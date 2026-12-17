package app.floatphone.shell

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

internal class SiteLogin(context: Context) {
    private val prefs = context.getSharedPreferences("site_login", Context.MODE_PRIVATE)
    private val alias = "site-login-v1"
    private fun key(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        return store.getKey(alias, null) as? SecretKey ?:
            KeyGenerator.getInstance("AES", "AndroidKeyStore").apply {
                init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build())
            }.generateKey()
    }

    fun clear() = prefs.edit().clear().apply()

    fun save(scope: String, password: String) {
        clear()
        runCatching {
            val expiry = System.currentTimeMillis() + 30L * 86400000
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, key())
            cipher.updateAAD("$scope|$expiry".toByteArray())
            val blob = cipher.iv + cipher.doFinal(password.toByteArray())
            prefs.edit().putLong("expiry", expiry)
                .putString("blob", Base64.encodeToString(blob, Base64.NO_WRAP)).apply()
        }
    }

    fun read(scope: String): String? {
        val expiry = prefs.getLong("expiry", 0)
        if (expiry <= System.currentTimeMillis()) { clear(); return null }
        return runCatching {
            val blob = Base64.decode(prefs.getString("blob", ""), Base64.NO_WRAP)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, blob, 0, 12))
            cipher.updateAAD("$scope|$expiry".toByteArray())
            String(cipher.doFinal(blob, 12, blob.size - 12), Charsets.UTF_8)
        }.onFailure { clear() }.getOrNull()
    }
}
