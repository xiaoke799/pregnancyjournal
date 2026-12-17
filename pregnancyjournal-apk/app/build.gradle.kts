plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

android {
    namespace = "com.xiaoke799.pregnancyjournal"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.xiaoke799.pregnancyjournal"
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = "0.1.0"

        // 内置组网原生库覆盖四个 ABI（Android 8.0+ 全机型）：arm64-v8a / armeabi-v7a / x86 / x86_64
        // 具体按 ABI 拆分在下面的 splits 里配置（abiFilters 与 splits 同时设置 Gradle 会报冲突）
    }

    splits {
        // 内置组网的 .so 每个 ABI 约 44MB：合成一个包会 170MB+，按 ABI 拆开每个包只带一份，
        // 四个 ABI 全覆盖 = Android 8.0+ 的所有机型（armeabi-v7a 老机 / arm64 / x86 模拟器 / x86_64）
        abi {
            isEnable = true
            reset()
            include("armeabi-v7a", "arm64-v8a", "x86", "x86_64")
            isUniversalApk = false
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            // 直接用 debug 签名，方便自用安装（NAS 私有部署，不上架商店）
            signingConfig = signingConfigs.getByName("debug")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    buildFeatures {
        compose = true
    }

    packaging {
        resources.excludes += "/META-INF/{AL2.0,LGPL2.1}"
    }
}

dependencies {
    // 内置组网：tailscale tsnet 经 gomobile 绑出来的 AAR（arm64-v8a）
    implementation(files("libs/pjts.aar"))

    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.activity:activity-compose:1.9.2")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.6")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.8.6")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.8.6")

    implementation(platform("androidx.compose:compose-bom:2024.09.03"))
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-graphics")
    implementation("androidx.compose.ui:ui-tooling-preview")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-extended")

    debugImplementation("androidx.compose.ui:ui-tooling")
}