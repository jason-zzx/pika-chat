package io.github.jasonzzx.pikawebview

import android.content.Context
import android.content.res.Configuration
import java.util.Locale

/** Resolves strings in the user's chosen app locale (from SharedPreferences("pika") "locale"), or system default. */
object PikaLocale {
  const val PREF_KEY = "locale"

  fun get(context: Context): String? = PikaPrefs.get(context, PREF_KEY)

  fun set(context: Context, tag: String?) {
    PikaPrefs.set(context, PREF_KEY, tag)
    PikaNotifications.createChannels(context)
  }

  fun localizedContext(context: Context): Context {
    val tag = get(context) ?: return context
    val config = Configuration(context.resources.configuration)
    config.setLocale(Locale.forLanguageTag(tag))
    return context.createConfigurationContext(config)
  }
}
