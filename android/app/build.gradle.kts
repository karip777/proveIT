import org.jetbrains.kotlin.gradle.dsl.JvmTarget
import java.util.Properties

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
    alias(libs.plugins.kotlin.kapt)
    alias(libs.plugins.kotlin.compose)
    id("com.google.dagger.hilt.android")
}

val localProperties = Properties().apply {
    val localPropertiesFile = rootProject.file("local.properties")
    if (localPropertiesFile.exists()) {
        localPropertiesFile.inputStream().use(::load)
    }
}

val defaultAndroidAppBaseUrl = "https://proveit-app.com"

fun escapeBuildConfigString(value: String): String {
    return value
        .replace("\\", "\\\\")
        .replace("\"", "\\\"")
}

fun resolveAndroidApiBaseUrl(defaultValue: String): String {
    val rawValue = providers.gradleProperty("proveit.apiBaseUrl").orNull
        ?: System.getenv("PROVEIT_ANDROID_API_BASE_URL")
        ?: localProperties.getProperty("proveit.apiBaseUrl")
        ?: defaultValue

    return if (rawValue.endsWith("/")) rawValue else "$rawValue/"
}

fun deriveAndroidAppBaseUrl(apiBaseUrl: String): String {
    val withoutApiPath = apiBaseUrl.removeSuffix("/").removeSuffix("/api/v1")
    return withoutApiPath.replace("://10.0.2.2", "://localhost")
}

fun resolveAndroidAppBaseUrl(apiBaseUrl: String, defaultValue: String? = null): String {
    val rawValue = providers.gradleProperty("proveit.appBaseUrl").orNull
        ?: System.getenv("PROVEIT_ANDROID_APP_BASE_URL")
        ?: localProperties.getProperty("proveit.appBaseUrl")
        ?: defaultValue
        ?: deriveAndroidAppBaseUrl(apiBaseUrl)

    return rawValue.trimEnd('/')
}

fun resolvePlayIntegrityCloudProjectNumber(): String {
    return providers.gradleProperty("proveit.playIntegrityCloudProjectNumber").orNull
        ?: System.getenv("PROVEIT_ANDROID_PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER")
        ?: localProperties.getProperty("proveit.playIntegrityCloudProjectNumber")
        ?: ""
}

val debugApiBaseUrl = resolveAndroidApiBaseUrl("http://10.0.2.2:3000/api/v1/")
val debugAppBaseUrl = resolveAndroidAppBaseUrl(debugApiBaseUrl, defaultAndroidAppBaseUrl)
val playIntegrityCloudProjectNumber = resolvePlayIntegrityCloudProjectNumber()

android {
    namespace = "com.proveit.app"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.proveit.app"
        minSdk = 26
        targetSdk = 34
        versionCode = 1
        versionName = "1.0.0"

        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        
        vectorDrawables {
            useSupportLibrary = true
        }
        
        // Build config fields
        buildConfigField("String", "API_BASE_URL", "\"${escapeBuildConfigString(debugApiBaseUrl)}\"")
        buildConfigField("String", "APP_BASE_URL", "\"${escapeBuildConfigString(debugAppBaseUrl)}\"")
        buildConfigField("String", "PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER", "\"${escapeBuildConfigString(playIntegrityCloudProjectNumber)}\"")
        buildConfigField("String", "SUPABASE_URL", "\"https://twwloqyceqhzwnqbauhz.supabase.co\"")
        buildConfigField("String", "SUPABASE_ANON_KEY", "\"eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InR3d2xvcXljZXFoenducWJhdWh6Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjkwNjc1NTQsImV4cCI6MjA4NDY0MzU1NH0.cfJ6fenfWCpHDBf4cOBEWwRoGTSFdWKMKehcga91gnU\"")
    }

    buildTypes {
        debug {
            isMinifyEnabled = false
            buildConfigField("String", "API_BASE_URL", "\"${escapeBuildConfigString(debugApiBaseUrl)}\"")
            buildConfigField("String", "APP_BASE_URL", "\"${escapeBuildConfigString(debugAppBaseUrl)}\"")
            buildConfigField("String", "PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER", "\"${escapeBuildConfigString(playIntegrityCloudProjectNumber)}\"")
            buildConfigField("String", "SUPABASE_URL", "\"https://twwloqyceqhzwnqbauhz.supabase.co\"")
            buildConfigField("String", "SUPABASE_ANON_KEY", "\"eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InR3d2xvcXljZXFoenducWJhdWh6Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjkwNjc1NTQsImV4cCI6MjA4NDY0MzU1NH0.cfJ6fenfWCpHDBf4cOBEWwRoGTSFdWKMKehcga91gnU\"")
        }
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
            buildConfigField("String", "API_BASE_URL", "\"https://proveit-app.com/api/v1/\"")
            buildConfigField("String", "APP_BASE_URL", "\"https://proveit-app.com\"")
            buildConfigField("String", "PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER", "\"${escapeBuildConfigString(playIntegrityCloudProjectNumber)}\"")
            buildConfigField("String", "SUPABASE_URL", "\"https://twwloqyceqhzwnqbauhz.supabase.co\"")
            buildConfigField("String", "SUPABASE_ANON_KEY", "\"eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InR3d2xvcXljZXFoenducWJhdWh6Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjkwNjc1NTQsImV4cCI6MjA4NDY0MzU1NH0.cfJ6fenfWCpHDBf4cOBEWwRoGTSFdWKMKehcga91gnU\"")
        }
    }
    
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    
    buildFeatures {
        compose = true
        buildConfig = true
    }
    
    packaging {
        resources {
            excludes += "/META-INF/{AL2.0,LGPL2.1}"
        }
    }
}

kotlin {
    compilerOptions {
        jvmTarget.set(JvmTarget.JVM_17)
    }
}

dependencies {
    // AndroidX Core
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.lifecycle.runtime.ktx)
    implementation(libs.androidx.lifecycle.viewmodel.compose)
    implementation(libs.androidx.activity.compose)
    
    // Compose
    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.ui)
    implementation(libs.androidx.ui.graphics)
    implementation(libs.androidx.ui.tooling.preview)
    implementation(libs.androidx.material3)
    implementation(libs.androidx.material.icons.extended)
    
    // Navigation
    implementation(libs.androidx.navigation.compose)
    
    // Hilt
    implementation(libs.hilt.android)
    kapt(libs.hilt.compiler)
    implementation(libs.hilt.navigation.compose)
    
    // Networking
    implementation(libs.retrofit)
    implementation(libs.retrofit.gson)
    implementation(libs.okhttp)
    implementation(libs.okhttp.logging)
    implementation(libs.ktor.client.okhttp)
    implementation(platform(libs.supabase.bom))
    implementation(libs.supabase.auth)
    
    // CameraX
    implementation(libs.camerax.core)
    implementation(libs.camerax.camera2)
    implementation(libs.camerax.lifecycle)
    implementation(libs.camerax.video)
    implementation(libs.camerax.view)
    
    // Image loading
    implementation(libs.coil.compose)
    
    // Security
    implementation(libs.androidx.security.crypto)
    
    // Coroutines
    implementation(libs.kotlinx.coroutines.core)
    implementation(libs.kotlinx.coroutines.android)
    
    // DataStore
    implementation(libs.datastore.preferences)
    
    // Play Integrity
    implementation(libs.play.integrity)
    
    // Testing
    testImplementation(libs.junit)
    androidTestImplementation(libs.androidx.junit)
    androidTestImplementation(libs.androidx.espresso.core)
    androidTestImplementation(platform(libs.androidx.compose.bom))
    androidTestImplementation(libs.androidx.ui.test.junit4)
    debugImplementation(libs.androidx.ui.tooling)
    debugImplementation(libs.androidx.ui.test.manifest)
}
