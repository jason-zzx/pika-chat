import type { ExpoConfig } from "expo/config";

import rootPkg from "../../package.json";

const config: ExpoConfig = {
  name: "Pika Chat Dev",
  slug: "pika-chat",
  version: rootPkg.version,
  scheme: "pikachatdev",
  icon: "./assets/icon.png",
  userInterfaceStyle: "automatic",
  platforms: ["android"],
  android: {
    package: "io.github.jasonzzx.pikachat.dev",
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
        },
      },
    ],
  ],
  experiments: {
    typedRoutes: false,
  },
};

export default config;
