import type { NativeIntent } from "expo-router";

/**
 * The app has a single route, so a link from outside must never navigate: it would show the 404 page.
 * Kotlin handles the MCP OAuth callback.
 */
export const redirectSystemPath: NonNullable<
  NativeIntent["redirectSystemPath"]
> = () => null;
