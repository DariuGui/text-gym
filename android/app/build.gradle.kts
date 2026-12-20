import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val keystoreProps = Properties()
val keystorePropsFile = rootProject.file("keystore.properties")
if (keystorePropsFile.isFile) {
    keystorePropsFile.inputStream().use { keystoreProps.load(it) }
}

fun signingValue(propKey: String, envKey: String): String? {
    val fromProp = keystoreProps.getProperty(propKey)?.trim()
    if (!fromProp.isNullOrEmpty()) return fromProp
    val fromEnv = System.getenv(envKey)?.trim()
    if (!fromEnv.isNullOrEmpty()) return fromEnv
    return null
}

val ksPath = signingValue("storeFile", "ANDROID_KEYSTORE_PATH")
val ksPassword = signingValue("storePassword", "ANDROID_KEYSTORE_PASSWORD")
val ksAlias = signingValue("keyAlias", "ANDROID_KEY_ALIAS")
val ksKeyPassword = signingValue("keyPassword", "ANDROID_KEY_PASSWORD")
val hasReleaseSigning = !ksPath.isNullOrEmpty() &&
    !ksPassword.isNullOrEmpty() &&
    !ksAlias.isNullOrEmpty() &&
    !ksKeyPassword.isNullOrEmpty() &&
    file(ksPath).let { it.isFile || rootProject.file(ksPath).isFile }

val resolvedVersionCode = (findProperty("versionCode") as String?)?.toIntOrNull()?.coerceAtLeast(1) ?: 1
val resolvedVersionName = (findProperty("versionName") as String?)?.takeIf { it.isNotBlank() } ?: "1.0"

val generatedPwaAssetsDir = layout.buildDirectory.dir("generated/pwaAssets")

val syncPwaAssets by tasks.registering(Sync::class) {
    description = "Copia os arquivos do PWA da raiz para assets/www/ e injeta android-bridge.js no index.html gerado."
    group = "build"

    val repoRoot = rootProject.projectDir.parentFile
    filteringCharset = "UTF-8"
    from(repoRoot) {
        include(
            "index.html",
            "*.css",
            "*.js",
            "manifest.json",
            "icon.svg",
            "icon*.png",
            "assets/**"
        )
        exclude(
            "sw.js",
            "tests.mjs",
            "README.md",
            "android/**",
            ".git/**",
            ".github/**"
        )
    }

    into(generatedPwaAssetsDir.map { it.dir("www") })

    filesMatching("index.html") {
        val target = "<script type=\"module\" src=\"./app.js\"></script>"
        val bridgeTag = "  <script src=\"./android-bridge.js\"></script>"
        filter { line ->
            if (line.contains(target)) {
                "$bridgeTag\n$line"
            } else {
                line
            }
        }
    }

    doLast {
        val outIndex = generatedPwaAssetsDir.get().file("www/index.html").asFile
        if (!outIndex.isFile || !outIndex.readText(Charsets.UTF_8).contains("android-bridge.js")) {
            throw GradleException("Falha ao injetar android-bridge.js em index.html gerado ($outIndex).")
        }
    }
}

android {
    namespace = "com.treinomd.app"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.treinomd.app"
        minSdk = 24
        targetSdk = 35
        versionCode = resolvedVersionCode
        versionName = resolvedVersionName
    }

    buildFeatures {
        buildConfig = true
    }

    signingConfigs {
        if (hasReleaseSigning) {
            create("release") {
                val resolvedStore = file(ksPath!!).let { if (it.isFile) it else rootProject.file(ksPath) }
                storeFile = resolvedStore
                storePassword = ksPassword
                keyAlias = ksAlias
                keyPassword = ksKeyPassword
            }
        }
    }

    buildTypes {
        debug {
            isMinifyEnabled = false
        }
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
            signingConfig = if (hasReleaseSigning) {
                signingConfigs.getByName("release")
            } else {
                signingConfigs.getByName("debug")
            }
        }
    }

    sourceSets {
        getByName("main") {
            assets.srcDir(generatedPwaAssetsDir)
        }
    }

    packaging {
        jniLibs {
            useLegacyPackaging = false
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }
}

tasks.named("preBuild") {
    dependsOn(syncPwaAssets)
}

tasks.matching { it.name.startsWith("merge") && it.name.endsWith("Assets") }.configureEach {
    dependsOn(syncPwaAssets)
}

dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.webkit:webkit:1.13.0")
}
