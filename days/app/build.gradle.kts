// Kotlin itself comes with the Android plugin (built in since version 9).
plugins {
    id("com.android.application")
}

val keystorePath: String? = System.getenv("DAYTINT_KEYSTORE")?.takeIf { it.isNotBlank() }

android {
    namespace = "app.daytint"
    compileSdk = 36

    defaultConfig {
        applicationId = "app.daytint"
        minSdk = 31
        targetSdk = 36
        versionCode = 1
        versionName = "1.0"
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    signingConfigs {
        if (keystorePath != null) {
            create("release") {
                val password = System.getenv("DAYTINT_KEYSTORE_PASSWORD")
                    ?: error("DAYTINT_KEYSTORE is set, so DAYTINT_KEYSTORE_PASSWORD is needed too")
                storeFile = file(keystorePath)
                storePassword = password
                keyAlias = "daytint"
                keyPassword = password
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
            // Without the environment variables the APK is simply left unsigned.
            signingConfig = signingConfigs.findByName("release")
        }
    }

    testOptions.unitTests.isIncludeAndroidResources = true
}

dependencies {
    // The app itself uses nothing but Android.
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.robolectric:robolectric:4.16")
}
