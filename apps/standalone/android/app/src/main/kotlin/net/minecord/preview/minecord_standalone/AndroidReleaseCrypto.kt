package net.minecord.preview.minecord_standalone

import java.io.File
import java.security.KeyFactory
import java.security.MessageDigest
import java.security.Signature
import java.security.interfaces.RSAPublicKey
import java.security.spec.X509EncodedKeySpec
import java.util.Base64

internal class AndroidReleaseCandidate(
    val code: Int, val version: String, val size: Long, val hash: ByteArray
)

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

    /**
     * A download receipt alone is not install authorization. Compare with the
     * freshly authenticated catalog and recheck the exact bytes about to be
     * handed to Android, including the independently checked native signer.
     */
    fun recheckForInstall(
        staged: AndroidReleaseCandidate,
        current: AndroidReleaseCandidate?,
        apk: File,
        verifyArchive: () -> Boolean
    ): Boolean {
        if (current == null || staged.code != current.code || staged.version != current.version ||
            staged.size != current.size || !matches(staged.hash, current.hash) ||
            !apk.isFile || apk.length() != current.size) return false
        val digest = MessageDigest.getInstance("SHA-256")
        val observed = apk.inputStream().use { input ->
            val buffer = ByteArray(64 * 1024)
            var count = 0L
            while (true) {
                if (Thread.currentThread().isInterrupted) return false
                val n = input.read(buffer)
                if (n < 0) break
                count += n
                if (count > current.size) return false
                digest.update(buffer, 0, n)
            }
            count
        }
        return observed == current.size && matches(digest.digest(), current.hash) && verifyArchive()
    }

    fun matches(bytes: ByteArray, expected: ByteArray) =
        MessageDigest.isEqual(bytes, expected)
}
