package com.glitch.zenithhub

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageInstaller
import androidx.core.content.ContextCompat
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.core.content.FileProvider
import java.io.File

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    // Android reports back on each install. When it needs the user (a first install, or an app Hub didn't install),
    // it hands over its confirm screen and Hub shows it; updates to apps Hub installed go through with no popup (Android 12+)
    ContextCompat.registerReceiver(this, object : BroadcastReceiver() {
      override fun onReceive(c: Context, i: Intent) {
        if (i.getIntExtra(PackageInstaller.EXTRA_STATUS, -999) != PackageInstaller.STATUS_PENDING_USER_ACTION) return
        @Suppress("DEPRECATION") val ui: Intent? = if (Build.VERSION.SDK_INT >= 33) i.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java) else i.getParcelableExtra(Intent.EXTRA_INTENT)
        ui?.let { runCatching { startActivity(it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) } }
      }
    }, IntentFilter("$packageName.INSTALL_STATUS"), ContextCompat.RECEIVER_NOT_EXPORTED)
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    webView.addJavascriptInterface(Bridge(), "HubAndroid")
  }

  // What the page can ask Android for: is this a TV, and install an APK that Hub downloaded into its cache
  inner class Bridge {
    @JavascriptInterface
    fun isTelevision(): Boolean = packageManager.hasSystemFeature(PackageManager.FEATURE_LEANBACK) ||
      !packageManager.hasSystemFeature(PackageManager.FEATURE_TOUCHSCREEN)

    // Open another app; false when it isn't installed
    @android.webkit.JavascriptInterface
    fun launch(pkg: String): Boolean { val i = packageManager.getLaunchIntentForPackage(pkg) ?: packageManager.getLeanbackLaunchIntentForPackage(pkg) ?: return false; startActivity(i); return true }

    // Ask Android to uninstall another app (Android shows its own confirm)
    @android.webkit.JavascriptInterface
    fun uninstall(pkg: String) { startActivity(android.content.Intent(android.content.Intent.ACTION_DELETE, android.net.Uri.parse("package:$pkg"))) }

    // The installed version of another app ("" when it isn't installed)
    @android.webkit.JavascriptInterface
    fun version(pkg: String): String = try { packageManager.getPackageInfo(pkg, 0).versionName ?: "?" } catch (e: Exception) { "" }

    // "ok", "permission" (the user has to allow installs from Hub first; their settings page is opened), or "failed"
    @JavascriptInterface
    fun install(path: String): String {
      val file = File(path)
      if (!file.exists() || !file.canonicalPath.startsWith(cacheDir.canonicalPath) || !file.name.endsWith(".apk")) return "failed"
      if (Build.VERSION.SDK_INT >= 26 && !packageManager.canRequestPackageInstalls()) {
        runOnUiThread {
          runCatching { startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:$packageName")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
        }
        return "permission"
      }
      // A package installer session: updates to apps Hub installed don't ask again (Android 12+); anything else
      // falls back to Android's own install screen
      return try {
        val installer = packageManager.packageInstaller
        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
        if (Build.VERSION.SDK_INT >= 31) params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
        val id = installer.createSession(params)
        installer.openSession(id).use { session ->
          file.inputStream().use { input -> session.openWrite("app.apk", 0, file.length()).use { out -> input.copyTo(out); session.fsync(out) } }
          val flags = PendingIntent.FLAG_UPDATE_CURRENT or (if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0)
          session.commit(PendingIntent.getBroadcast(this@MainActivity, id, Intent("$packageName.INSTALL_STATUS").setPackage(packageName), flags).intentSender)
        }
        "ok"
      } catch (e: Exception) {
        try {
          val uri = FileProvider.getUriForFile(this@MainActivity, "$packageName.fileprovider", file)
          val intent = Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
          runOnUiThread { startActivity(intent) }
          "ok"
        } catch (e2: Exception) { "failed" }
      }
    }
  }
}
