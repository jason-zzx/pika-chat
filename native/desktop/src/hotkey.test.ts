import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { hotkeySchema } from "./hotkey";

describe("hotkeySchema", () => {
  it("accepts what the web recorder produces, and null to clear", () => {
    for (const accelerator of [
      "CommandOrControl+Shift+Space",
      "CommandOrControl+K",
      "Alt+Shift+F5",
      "CommandOrControl+Super+Alt+Shift+Return",
      "Control+/",
      null,
    ]) {
      assert.equal(hotkeySchema.safeParse(accelerator).success, true, String(accelerator));
    }
  });

  it("refuses a key that would hijack typing or is not one key behind modifiers", () => {
    for (const accelerator of [
      "",
      "A",
      "Backspace",
      "Shift+A",
      "Shift+Shift+A",
      "CommandOrControl",
      "CommandOrControl+Shift",
      "CommandOrControl+",
      "CommandOrControl+A+B",
      "CmdOrCtrl+A",
      "Meta+A",
      `CommandOrControl+${"A".repeat(100)}`,
    ]) {
      assert.equal(hotkeySchema.safeParse(accelerator).success, false, accelerator);
    }
  });
});
