import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

// 正式签名的口令文件位置（不存在时回退 debug 签名，见下方 signingConfigs）
val releaseKeystorePropsFile = rootProject.file(".verify/release-keystore/keystore.properties")

android {
    namespace = "com.xiaoke799.pregnancyjournal"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.xiaoke799.pregnancyjournal"
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = "1.0.0"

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

    // 正式签名（2026-12-23 上线轮）：密钥库放在 .verify/release-keystore/（该目录被 .gitignore 忽略，
    // *.jks 也在仓库根级被忽略），口令只在本机 keystore.properties 里，不进仓库、不进日志。
    // 别人 clone 后没有这个文件 → 自动回退 debug 签名，仍能出包，不会卡构建。
    // 换签名会让同包名无法覆盖升级（必须卸载重装），所以这一步越早做越好，发版前定死。
    signingConfigs {
        if (releaseKeystorePropsFile.exists()) {
            create("release") {
                val p = Properties()
                releaseKeystorePropsFile.inputStream().use { p.load(it) }
                storeFile = rootProject.file(p.getProperty("storeFile"))
                storePassword = p.getProperty("storePassword")
                keyAlias = p.getProperty("keyAlias")
                keyPassword = p.getProperty("keyPassword")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            // 有正式 keystore 用正式签名；没有则沿用 debug 签名（仅限自用安装，NAS 私有部署不上架商店）
            signingConfig = if (releaseKeystorePropsFile.exists()) {
                signingConfigs.getByName("release")
            } else {
                signingConfigs.getByName("debug")
            }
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
        // 设置页「关于」要显示真实客户端版本。以前是硬编码 "0.1.0"，
        // 改 versionName 时界面不会跟着变 —— 打开 buildConfig 后用 BuildConfig.VERSION_NAME。
        buildConfig = true
    }

    packaging {
        resources.excludes += "/META-INF/{AL2.0,LGPL2.1}"
    }
}

dependencies {
    // 内置组网：tailscale tsnet 经 gomobile 绑出来的 AAR（内含 armeabi-v7a / arm64-v8a / x86 / x86_64 四 ABI，按上方 splits 拆包）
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