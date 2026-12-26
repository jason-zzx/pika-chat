import type { NativeIntent } from "expo-router";

/** Kotlin handles the MCP OAuth callback; as a route it would show the 404 page. */
export const redirectSystemPath: NonNullable<
  NativeIntent["redirectSystemPath"]
> = ({ path }) =>
  path.startsWith("io.github.jasonzzx.pikachat://mcp/oauth/return")
    ? null
    : path;
