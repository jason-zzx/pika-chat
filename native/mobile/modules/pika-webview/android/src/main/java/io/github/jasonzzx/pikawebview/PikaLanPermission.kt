package io.github.jasonzzx.pikawebview

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.content.ContextCompat
import java.net.Inet6Address
import java.net.InetAddress
import java.net.UnknownHostException

/** Android 17 (API 37) `ACCESS_LOCAL_NETWORK`, shown to users as "Nearby devices". */
object PikaLanPermission {
  /** Resolves the host, so it must run off the main thread. */
  fun isNeeded(context: Context, host: String): Boolean =
    Build.VERSION.SDK_INT >= 37 &&
      ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_LOCAL_NETWORK) !=
      PackageManager.PERMISSION_GRANTED &&
      isLanHost(host)

  private fun isLanHost(host: String): Boolean =
    // .local resolution itself can require permission. Other names may use split DNS.
    host.trimEnd('.').endsWith(".local") || try {
      InetAddress.getAllByName(host).any { address ->
        address.isSiteLocalAddress || address.isLinkLocalAddress ||
          (address is Inet6Address && (address.address[0].toInt() and 0xfe) == 0xfc)
      }
    } catch (_: UnknownHostException) {
      false // The HTTP proxy may resolve the name itself.
    }
}
