import { z } from "zod";

// The modifiers the web recorder (src/lib/desktop-hotkey.ts) emits.
const MODIFIERS = new Set(["CommandOrControl", "Control", "Super", "Alt", "Shift"]);

// A remote page sets this global shortcut, so a bare or Shift-only key (which would hijack typing
// system-wide) is refused: modifiers first, at least one of them not Shift, then exactly one key.
export const hotkeySchema = z
  .string()
  .max(100)
  .refine((accelerator) => {
    const parts = accelerator.split("+");
    const key = parts.pop() ?? "";
    return (
      key.length > 0 &&
      !MODIFIERS.has(key) &&
      parts.every((part) => MODIFIERS.has(part)) &&
      parts.some((part) => part !== "Shift")
    );
  })
  .nullable();
