import { execFile } from "node:child_process";
import { posix, win32 } from "node:path";
import { promisify } from "node:util";

const execute = promisify(execFile);

const appleScript = `try
  return POSIX path of (choose folder with prompt "Choose a working folder")
on error number -128
  return ""
end try`;

const powerShell = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Windows.Forms
$dialog = New-Object System.Windows.Forms.FolderBrowserDialog
$dialog.Description = 'Choose a working folder'
if ($dialog.ShowDialog() -eq 'OK') { [Console]::WriteLine($dialog.SelectedPath) }
`;

type DialogCommand = [string, string[]];

function dialogs(platform: NodeJS.Platform): DialogCommand[] {
  switch (platform) {
    case "darwin":
      return [["/usr/bin/osascript", ["-e", appleScript]]];
    case "win32":
      return [["powershell.exe", ["-NoProfile", "-NonInteractive", "-STA", "-Command", powerShell]]];
    case "linux":
      return [
        ["zenity", ["--file-selection", "--directory", "--title=Choose a working folder"]],
        ["kdialog", ["--getexistingdirectory"]],
      ];
    default:
      return [];
  }
}

async function launch(command: string, args: string[], signal: AbortSignal) {
  if (process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
    throw new Error("No display available.");
  }
  const { stdout } = await execute(command, args, { signal, windowsHide: true, timeout: 300_000 });
  return stdout;
}

export async function pickFolder(signal: AbortSignal, platform = process.platform, run = launch): Promise<string | undefined> {
  const paths = platform === "win32" ? win32 : posix;
  for (const [command, args] of dialogs(platform)) {
    signal.throwIfAborted();
    try {
      const output = await run(command, args, signal);
      const path = output.replace(/\r?\n$/, "");
      if (!path) return;
      if (paths.isAbsolute(path)) return platform === "darwin" && path.length > 1 ? path.replace(/\/$/, "") : path;
    } catch (error) {
      if (platform !== "linux" || !(error instanceof Error)) continue;
      if ("code" in error && error.code === 1 && !("stderr" in error && /cannot open display/i.test(String(error.stderr)))) return;
    }
  }
  throw new Error("The system folder picker is unavailable.");
}
