// Decrypts the Electron client's local/secrets.bin without Electron.
// Usage: node decrypt-secrets.mjs <copy of the userData directory>   (never the live one)
// Linux entries tied to the system keyring (v11) also need its password in KEYRING_PASSWORD.
import { execFileSync } from "node:child_process";
import { createDecipheriv, pbkdf2Sync } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const userData = process.argv[2];
const blob = readFileSync(join(userData, "local", "secrets.bin"));
const version = blob.subarray(0, 3).toString();
const body = blob.subarray(3);

const decryptWindows = () => {
  const wrapped = Buffer.from(JSON.parse(readFileSync(join(userData, "Local State"), "utf8")).os_crypt.encrypted_key, "base64").subarray("DPAPI".length);
  const script = "Add-Type -AssemblyName System.Security; [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String([Console]::In.ReadToEnd()), $null, 'CurrentUser'))";
  const key = Buffer.from(execFileSync("powershell", ["-NoProfile", "-Command", script], { input: wrapped.toString("base64"), encoding: "utf8" }), "base64");
  const decipher = createDecipheriv("aes-256-gcm", key, body.subarray(0, 12)).setAuthTag(body.subarray(-16));
  return Buffer.concat([decipher.update(body.subarray(12, -16)), decipher.final()]);
};
const decryptLinux = () => {
  const password = version === "v10" ? "peanuts" : process.env.KEYRING_PASSWORD;
  if (!password) throw new Error(`${version} needs KEYRING_PASSWORD`);
  const decipher = createDecipheriv("aes-128-cbc", pbkdf2Sync(password, "saltysalt", 1, 16, "sha1"), Buffer.alloc(16, " "));
  return Buffer.concat([decipher.update(body), decipher.final()]);
};
const secrets = JSON.parse((process.platform === "win32" ? decryptWindows() : decryptLinux()).toString());
if (process.argv.includes("--print")) console.log(JSON.stringify(secrets));
else console.log(JSON.stringify({ version, keys: Object.fromEntries(Object.entries(secrets).map(([key, value]) => [key, `${value.length} chars`])) }));
