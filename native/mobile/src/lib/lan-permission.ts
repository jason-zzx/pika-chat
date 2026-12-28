import { PermissionsAndroid } from "react-native";

import PikaWebViewModule from "../../modules/pika-webview";

/** Asks for Android 17's "Nearby devices" permission if this server needs it. `false` means the user refused. */
export async function ensureLanPermission(serverUrl: string) {
  const isNeeded = await PikaWebViewModule.needsLanPermission(
    new URL(serverUrl).hostname,
  );
  if (!isNeeded) return true;
  const status = await PermissionsAndroid.request(
    PermissionsAndroid.PERMISSIONS.ACCESS_LOCAL_NETWORK,
  );
  return status === PermissionsAndroid.RESULTS.GRANTED;
}
