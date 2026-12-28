import type { ExpoConfig } from "expo/config";

import rootPkg from "../../package.json";

const config: ExpoConfig = {
  name: "Pika Chat",
  slug: "pika-chat",
  version: rootPkg.version,
  scheme: "pikachat",
  icon: "./assets/icon.png",
  userInterfaceStyle: "automatic",
  platforms: ["android"],
  android: {
    package: "io.github.jasonzzx.pikachat",
    // major * 10000 + minor * 100 + patch
    versionCode: rootPkg.version
      .replace(/-.*/, "")
      .split(".")
      .reduce((code, part) => code * 100 + Number(part), 0),
    // Added by the Expo template and expo-file-system; the app never uses them.
    blockedPermissions: [
      "android.permission.SYSTEM_ALERT_WINDOW",
      "android.permission.VIBRATE",
      "android.permission.READ_EXTERNAL_STORAGE",
      "android.permission.WRITE_EXTERNAL_STORAGE",
    ],
    predictiveBackGestureEnabled: true,
    adaptiveIcon: {
      backgroundColor: "#35564A",
      foregroundImage: "./assets/ic_launcher_foreground.png",
    },
    intentFilters: [
      {
        action: "VIEW",
        category: ["DEFAULT", "BROWSABLE"],
        data: [
          {
            scheme: "io.github.jasonzzx.pikachat",
            host: "mcp",
            path: "/oauth/return",
          },
        ],
      },
    ],
  },
  plugins: [
    "expo-router",
    [
      "expo-build-properties",
      {
        android: {
          usesCleartextTraffic: true,
          useLegacyPackaging: true,
          minSdkVersion: 26,
          targetSdkVersion: 37,
          enableMinifyInReleaseBuilds: true,
          enableShrinkResourcesInReleaseBuilds: true,
        },
      },
    ],
    [
      "expo-splash-screen",
      {
        image: "./assets/splash.png",
        imageWidth: 160,
        backgroundColor: "#fafafa",
        dark: { backgroundColor: "#0a0a0a" },
      },
    ],
  ],
  experiments: {
    typedRoutes: false,
  },
};

export default config;
