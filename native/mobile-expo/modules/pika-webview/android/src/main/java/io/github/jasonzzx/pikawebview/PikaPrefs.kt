package io.github.jasonzzx.pikawebview

import android.content.Context

/**
 * Direct reader/writer for the existing Capacitor `SharedPreferences("pika")`
 * file so server list, theme preference, connectedSince, and temporary topic
 * survive seamlessly across upgrade installs without any migration layer.
 */
object PikaPrefs {
  private const val PREFS_NAME = "pika"

  private fun prefs(context: Context) =
    context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

  fun get(context: Context, key: String): String? = prefs(context).getString(key, null)

  fun set(context: Context, key: String, value: String?) {
    val editor = prefs(context).edit()
    if (value == null) editor.remove(key) else editor.putString(key, value)
    editor.apply()
  }
}
