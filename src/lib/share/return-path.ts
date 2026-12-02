/** The only post-sign-in destination `?next=` may name: a share page. */
export function safeShareReturnPath(
  value: string | undefined,
): string | undefined {
  return value !== undefined && /^\/s\/[A-Za-z0-9_-]+$/.test(value)
    ? value
    : undefined;
}
