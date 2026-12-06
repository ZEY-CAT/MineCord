package net.minecord.preview.minecord_standalone

import java.security.KeyFactory
import java.security.MessageDigest
import java.security.Signature
import java.security.interfaces.RSAPublicKey
import java.security.spec.X509EncodedKeySpec
import java.util.Base64

/** Public-key checks shared by the Android bridge and the host-side fixture. */
internal object AndroidReleaseCrypto {
    fun key(raw: String): RSAPublicKey? = try {
        val key = KeyFactory.getInstance("RSA").generatePublic(
            X509EncodedKeySpec(Base64.getDecoder().decode(raw))
        ) as? RSAPublicKey
        key?.takeIf { it.modulus.bitLength() in 2048..4096 }
    } catch (_: Exception) { null }

    fun verify(key: RSAPublicKey, payload: ByteArray, signature: ByteArray): Boolean = try {
        Signature.getInstance("SHA256withRSA").run {
            initVerify(key)
            update(payload)
            verify(signature)
        }
    } catch (_: Exception) { false }

    fun matches(bytes: ByteArray, expected: ByteArray) =
        MessageDigest.isEqual(bytes, expected)
}
