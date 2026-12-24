// Operates the packaged full app in CI. Its local server has to start, to end with the app in every case, and to find
// its port, its data and its sign-in again. This judges by the log, the processes and the database, not by the screen.
// Usage: node smoke-local.mjs <command that starts the app> [arguments]
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as sleep } from "node:timers/promises";

if (!process.env.CI) {
  console.error("Only for CI: this replaces the settings of the Pika Chat on this computer, and ends it.");
  process.exit(1);
}

const [command, ...args] = process.argv.slice(2);
const powershell = (script) => ["pwsh", "-NoProfile", "-Command", script];

// `programs` prints the id and the program file of every process. The names would not do, since Next.js changes its
// own. Without `quit`, that part is left out.
const { settings, logs, app, server, programs, quit, screenshot } = {
  linux: {
    settings: `${homedir()}/.config/Pika Chat`,
    logs: `${homedir()}/.local/share/io.github.jasonzzx.pikachat/logs`,
    app: "/pika-chat",
    server: "/pika-chat-server/node",
    programs: ["sh", "-c", "find /proc -maxdepth 2 -name exe -printf '%P %l\\n' 2> /dev/null"],
  },
  darwin: {
    settings: `${homedir()}/Library/Application Support/Pika Chat`,
    logs: `${homedir()}/Library/Logs/io.github.jasonzzx.pikachat`,
    app: "/pika-chat",
    server: "/pika-chat-server/node",
    programs: ["sh", "-c", `
      lsof -d txt -Fn 2> /dev/null | awk '/^p/ { id = substr($0, 2) } /^n/ { print id, substr($0, 2) }'`],
    // What the Dock does as well. AppleScript's own `quit` would need a permission that nobody can give here.
    quit: ["osascript", "-l", "JavaScript", "-e", `
      ObjC.import("AppKit");
      $.NSRunningApplication.runningApplicationsWithBundleIdentifier("io.github.jasonzzx.pikachat").js[0].terminate`],
    screenshot: ["screencapture", "-x", "smoke/local.png"],
  },
  win32: {
    settings: `${process.env.APPDATA}/Pika Chat`,
    logs: `${process.env.LOCALAPPDATA}/io.github.jasonzzx.pikachat/logs`,
    app: "\\pika-chat.exe",
    server: "\\pika-chat-server\\node.exe",
    programs: powershell("Get-Process | ForEach-Object { '{0} {1}' -f $_.Id, $_.Path }"),
    quit: powershell("(Get-Process pika-chat).CloseMainWindow()"),
    screenshot: powershell(`
      Add-Type -AssemblyName System.Drawing, System.Windows.Forms
      $size = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds.Size
      $bitmap = New-Object System.Drawing.Bitmap $size.Width, $size.Height
      [System.Drawing.Graphics]::FromImage($bitmap).CopyFromScreen(0, 0, 0, 0, $size)
      $bitmap.Save('smoke/local.png')`),
  },
}[process.platform];
const config = `${settings}/config.json`;
const desktopLog = `${logs}/desktop.log`;

const run = ([tool, ...options]) =>
  spawnSync(tool, options, { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], timeout: 30_000 });
const running = (file) =>
  run(programs).stdout.split(/\r?\n/).filter((line) => line.endsWith(file)).map((line) => parseInt(line));
const kill = (file) => running(file).forEach((id) => process.kill(id, "SIGKILL"));
const read = (path) => (existsSync(path) ? readFileSync(path, "utf8") : "");

function query(sql) {
  const database = new DatabaseSync(`${settings}/local/pika-chat.db`, { readOnly: true });
  const [value] = Object.values(database.prepare(sql).get());
  database.close();
  return value;
}

let checked;
/** Waits until `test` returns true. As long as it does not, it returns what is wrong. */
async function check(what, seconds, test) {
  checked = what;
  for (const since = Date.now(); ; await sleep(200)) {
    const answer = test();
    if (answer === true) break;
    if (Date.now() - since > seconds * 1000) throw new Error(seconds ? `${answer} after ${seconds} seconds` : answer);
  }
  console.log(`PASS  ${what}`);
}

const ended = (file) => () => running(file).length === 0 || "it is still running";

async function start(which) {
  rmSync(desktopLog, { force: true });
  spawn(command, args, { stdio: "inherit" }).unref();
  // By then the app itself has given up on a server that does not answer, and logged why.
  await check(`${which} start: the app is signed in to its server`, 120, () => {
    const failure = read(desktopLog).match(/attempt \d+ has failed: .*/);
    if (failure) throw new Error(failure[0]);
    return /attempt \d+ is connected/.test(read(desktopLog)) || "it is not connected";
  });
  // The app saves its settings right after that line.
  await sleep(1000);
  await check("one app and one server are running", 0, () => {
    const [apps, servers] = [running(app).length, running(server).length];
    return (apps === 1 && servers === 1) || `there are ${apps} and ${servers}`;
  });
  return JSON.parse(read(config)).localPort;
}

async function startAgain(which) {
  const now = await start(which);
  await check("the port is the same", 0, () => now === port || `${port} became ${now}`);
}

mkdirSync(settings, { recursive: true });
mkdirSync("smoke", { recursive: true });
writeFileSync(config, JSON.stringify({ lastServerId: "local", closeAction: "quit" }));
let port;
try {
  port = await start("first");
  if (quit) {
    const sessions = query("SELECT count(*) FROM sessions");
    run(quit);
    await check("quitting ends the app", 20, ended(app));
    await check("and its server", 10, ended(server));
    await startAgain("second");
    const now = query("SELECT count(*) FROM sessions");
    await check("the sign-in is the same", 0, () => now === sessions || `${sessions} sessions became ${now}`);
  }
  kill(app);
  await check("the server ends by itself when the app is killed", 15, ended(server));
  await check("the database is intact", 0, () => {
    const answer = query("PRAGMA integrity_check");
    return answer === "ok" || answer;
  });
  await startAgain("last");
} catch (error) {
  console.log(`FAIL  ${checked}: ${error.message}`);
  for (const path of [desktopLog, `${settings}/local/server.log`]) console.log(`\n${path}:\n${read(path)}`);
  process.exitCode = 1;
}
if (screenshot) run(screenshot);
// The server first, since it would end while this looks for it.
kill(server);
kill(app);
