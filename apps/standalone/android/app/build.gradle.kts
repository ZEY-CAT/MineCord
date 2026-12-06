plugins {
    id("com.android.application")
    // The Flutter Gradle Plugin must be applied after the Android and Kotlin Gradle plugins.
    id("dev.flutter.flutter-gradle-plugin")
}

// Stable direct distribution is a separate package and never uses the preview
// debug key. Release inputs belong to the authorized signer, not this checkout.
val sideloadStable = providers.gradleProperty("minecordStableSideload").orNull == "true"
val updatePublicKey = if (sideloadStable) {
    requireNotNull(providers.environmentVariable("MINECORD_ANDROID_UPDATE_PUBLIC_KEY_B64").orNull).also {
        require(it.matches(Regex("[A-Za-z0-9+/=]{200,1500}"))) { "Supply the Android catalog public key." }
    }
} else ""

fun stableSigningValue(key: String): String =
    requireNotNull(providers.environmentVariable(key).orNull?.takeIf { it.isNotBlank() }) {
        "Missing stable Android signing input: $key"
    }

android {
    namespace = "net.minecord.preview.minecord_standalone"
    compileSdk = flutter.compileSdkVersion
    ndkVersion = flutter.ndkVersion
    buildFeatures { buildConfig = true }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    defaultConfig {
        applicationId = if (sideloadStable) "net.minecord.standalone" else "net.minecord.preview.minecord_standalone"
        manifestPlaceholders["minecordAppName"] = if (sideloadStable) "MineCord" else "MineCord Preview"
        buildConfigField("String", "UPDATE_CATALOG_PUBLIC_KEY", "\"$updatePublicKey\"")
        minSdk = flutter.minSdkVersion
        targetSdk = flutter.targetSdkVersion
        versionCode = flutter.versionCode
        versionName = flutter.versionName
    }

    if (sideloadStable) {
        sourceSets.getByName("release").manifest.srcFile("src/stable/AndroidManifest.xml")
        signingConfigs.create("stableDistribution") {
            storeFile = file(stableSigningValue("MINECORD_ANDROID_KEYSTORE"))
            require(storeFile?.isFile == true) { "Stable Android keystore file is missing." }
            storePassword = stableSigningValue("MINECORD_ANDROID_KEYSTORE_PASSWORD")
            keyAlias = stableSigningValue("MINECORD_ANDROID_KEY_ALIAS")
            keyPassword = stableSigningValue("MINECORD_ANDROID_KEY_PASSWORD")
        }
    }

    buildTypes {
        release {
            signingConfig = signingConfigs.getByName(if (sideloadStable) "stableDistribution" else "debug")
        }
    }
}

androidComponents {
    beforeVariants(selector().withBuildType("debug")) { if (sideloadStable) it.enable = false }
    beforeVariants(selector().withBuildType("profile")) { if (sideloadStable) it.enable = false }
}

kotlin {
    compilerOptions {
        jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17
    }
}

flutter {
    source = "../.."
}
