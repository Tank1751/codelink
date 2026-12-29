// Kotlin itself comes with the Android plugin (built in since version 9).
plugins {
    id("com.android.application")
}

val keystorePath: String? = System.getenv("STEPOFF_KEYSTORE")?.takeIf { it.isNotBlank() }

android {
    namespace = "app.stepoff"
    compileSdk = 36

    defaultConfig {
        applicationId = "app.stepoff"
        minSdk = 28
        targetSdk = 36
        versionCode = 1
        versionName = "1.0.0"
    }

    buildFeatures {
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    signingConfigs {
        if (keystorePath != null) {
            create("release") {
                fun required(name: String) =
                    System.getenv(name) ?: error("STEPOFF_KEYSTORE is set, so $name is needed too")
                storeFile = file(keystorePath)
                storePassword = required("STEPOFF_KEYSTORE_PASSWORD")
                keyAlias = required("STEPOFF_KEY_ALIAS")
                keyPassword = required("STEPOFF_KEYSTORE_PASSWORD")
            }
        }
    }

    buildTypes {
        // check/ tests the app shrunk like the real one: ./gradlew assembleDebug -Pshrink
        if (project.hasProperty("shrink")) {
            debug {
                isMinifyEnabled = true
                isShrinkResources = true
                proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            }
        }
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            // Without the environment variables the APK is simply left unsigned.
            signingConfig = signingConfigs.findByName("release")
        }
    }
}

dependencies {
    // core 1.18 and later need a newer compileSdk than 36.
    implementation("androidx.core:core:1.17.0")
    implementation("androidx.activity:activity:1.11.0")
    implementation("androidx.health.connect:connect-client:1.1.0")
    implementation("androidx.work:work-runtime:2.11.2")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.10.2")

    testImplementation("junit:junit:4.13.2")
    // The org.json inside android.jar only throws; tests need a working one.
    testImplementation("org.json:json:20251224")
}
