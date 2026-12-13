plugins {
    id("com.android.application")
}

android {
    namespace = "app.yolka.phone"
    compileSdk = 35
    buildToolsVersion = "35.0.0"

    defaultConfig {
        applicationId = "app.yolka.phone"
        minSdk = 24
        targetSdk = 35
        versionCode = 1
        versionName = "1.0"
    }

    // Ключ подписи лежит вне репозитория: путь и пароли — в переменных среды
    signingConfigs {
        create("release") {
            val ks = System.getenv("YOLKA_KS")
            if (ks != null) {
                storeFile = file(ks)
                storePassword = System.getenv("YOLKA_KS_PASS")
                keyAlias = "yolka"
                keyPassword = System.getenv("YOLKA_KS_PASS")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            if (System.getenv("YOLKA_KS") != null) signingConfig = signingConfigs.getByName("release")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    implementation("androidx.core:core:1.13.1")
}
