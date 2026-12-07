package net.minecord.preview.minecord_standalone

import java.io.File
import java.security.KeyPairGenerator
import java.security.MessageDigest
import java.security.Signature

fun main() {
    val file = File.createTempFile("minecord-update", ".apk")
    try {
        val bytes = "signed preview fixture".toByteArray()
        val hash = MessageDigest.getInstance("SHA-256").digest(bytes)
        val staged = AndroidReleaseCandidate(412, "1.1.0", bytes.size.toLong(), hash)
        val matching = AndroidReleaseCandidate(412, "1.1.0", bytes.size.toLong(), hash.clone())
        val key = KeyPairGenerator.getInstance("RSA").apply { initialize(2048) }.genKeyPair()
        val payload = hash + staged.version.toByteArray()
        val signature = Signature.getInstance("SHA256withRSA").apply {
            initSign(key.private)
            update(payload)
        }.sign()
        val publicKey = requireNotNull(AndroidReleaseCrypto.key(java.util.Base64.getEncoder().encodeToString(key.public.encoded)))
        check(AndroidReleaseCrypto.verify(publicKey, payload, signature))
        check(!AndroidReleaseCrypto.verify(publicKey, payload + byteArrayOf(1), signature))

        file.writeBytes(bytes)
        var signerChecks = 0
        fun recheck(current: AndroidReleaseCandidate?, signerMatches: Boolean = true): Boolean =
            AndroidReleaseCrypto.recheckForInstall(staged, current, file) {
                signerChecks++
                signerMatches
            }
        check(!recheck(null)) // withdrawn or already installed
        check(!recheck(AndroidReleaseCandidate(413, "1.1.1", staged.size, hash)))
        check(!recheck(AndroidReleaseCandidate(412, "1.1.0", staged.size, ByteArray(32))))
        check(!recheck(AndroidReleaseCandidate(412, "1.1.0", staged.size + 1, hash)))
        check(signerChecks == 0)
        check(recheck(matching))
        check(!recheck(matching, signerMatches = false))
        check(signerChecks == 2)
        file.writeBytes(bytes.reversedArray())
        check(!recheck(matching)) // same-length byte tampering
        file.writeBytes(bytes + byteArrayOf(1))
        check(!recheck(matching)) // oversized staged data
        check(file.delete())
        check(!recheck(matching)) // operating system removed cached download
        check(signerChecks == 2)
        println("Android install-boundary verification fixture passed.")
    } finally {
        file.delete()
    }
}
