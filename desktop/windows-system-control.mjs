import crypto from "node:crypto";
import fsp from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
export const SYSTEM_CONTROL_MODES = Object.freeze(["off", "read", "full"]);
export function normalizeSystemControlMode(value) {
  return SYSTEM_CONTROL_MODES.includes(value) ? value : "off";
}

const SETTINGS = Object.freeze([
  ["system", "System", "ms-settings:system"],
  ["display", "Display", "ms-settings:display"],
  ["sound", "Sound", "ms-settings:sound"],
  ["notifications", "Notifications", "ms-settings:notifications"],
  ["power", "Power & battery", "ms-settings:powersleep"],
  ["storage", "Storage", "ms-settings:storagesense"],
  ["bluetooth", "Bluetooth & devices", "ms-settings:bluetooth"],
  ["printers", "Printers & scanners", "ms-settings:printers"],
  ["network", "Network & internet", "ms-settings:network"],
  ["wifi", "Wi-Fi", "ms-settings:network-wifi"],
  ["ethernet", "Ethernet", "ms-settings:network-ethernet"],
  ["vpn", "VPN", "ms-settings:network-vpn"],
  ["proxy", "Proxy", "ms-settings:network-proxy"],
  ["apps", "Installed apps", "ms-settings:appsfeatures"],
  ["default-apps", "Default apps", "ms-settings:defaultapps"],
  ["startup-apps", "Startup apps", "ms-settings:startupapps"],
  ["optional-features", "Optional features", "ms-settings:optionalfeatures"],
  ["accounts", "Accounts", "ms-settings:yourinfo"],
  ["privacy", "Privacy & security", "ms-settings:privacy"],
  ["windows-update", "Windows Update", "ms-settings:windowsupdate"],
  ["activation", "Activation", "ms-settings:activation"],
  ["about", "About", "ms-settings:about"],
  ["control-panel", "Control Panel", "control.exe"],
  ["device-manager", "Device Manager", "devmgmt.msc"],
  ["task-manager", "Task Manager", "taskmgr.exe"],
  ["services", "Services", "services.msc"],
  ["event-viewer", "Event Viewer", "eventvwr.msc"],
  ["programs-features", "Programs and Features", "appwiz.cpl"],
  ["network-connections", "Network Connections", "ncpa.cpl"],
]);

const BLOCKED_REGISTRY = [
  /\\SAM(?:\\|$)/i,
  /\\SECURITY(?:\\|$)/i,
  /\\SYSTEM\\CurrentControlSet\\Control\\Lsa(?:\\|$)/i,
  /\\Microsoft\\Credentials(?:\\|$)/i,
  /\\Microsoft\\Protect(?:\\|$)/i,
  /\\Microsoft\\Vault(?:\\|$)/i,
];
const BLOCKED_SYSTEM_FILES = [
  /\\System32\\config\\(?:SAM|SECURITY|SYSTEM|DEFAULT)(?:$|\\)/i,
  /\\NTDS\\ntds\.dit$/i,
  /\\Microsoft\\(?:Credentials|Protect|Vault)(?:\\|$)/i,
  /\.(?:pfx|p12|key|pem)$/i,
];
function inside(root, target) {
  const rel = path.relative(path.resolve(root), path.resolve(target));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}
function registryPath(input) {
  const raw = String(input || "")
    .trim()
    .replaceAll("/", "\\");
  const aliases = [
    [/^(?:HKLM:|HKLM|HKEY_LOCAL_MACHINE)(?:\\|$)/i, "HKEY_LOCAL_MACHINE"],
    [/^(?:HKCU:|HKCU|HKEY_CURRENT_USER)(?:\\|$)/i, "HKEY_CURRENT_USER"],
    [/^(?:HKCR:|HKCR|HKEY_CLASSES_ROOT)(?:\\|$)/i, "HKEY_CLASSES_ROOT"],
    [/^(?:HKU:|HKU|HKEY_USERS)(?:\\|$)/i, "HKEY_USERS"],
    [/^(?:HKCC:|HKCC|HKEY_CURRENT_CONFIG)(?:\\|$)/i, "HKEY_CURRENT_CONFIG"],
  ];
  for (const [rx, hive] of aliases) {
    if (!rx.test(raw)) continue;
    const rest = raw.replace(rx, "").replace(/^\\+/, "");
    const normalized = hive + (rest ? "\\" + rest : "");
    if (BLOCKED_REGISTRY.some((x) => x.test(normalized)))
      throw new Error(
        "That Registry location is blocked because it can contain credential or authentication material.",
      );
    return "Registry::" + normalized;
  }
  throw new Error(
    "Registry path must start with HKLM, HKCU, HKCR, HKU, or HKCC.",
  );
}

export class WindowsSystemControl {
  constructor(options = {}) {
    if (!options.dataDir) throw new Error("dataDir is required");
    if (typeof options.getMode !== "function")
      throw new Error("getMode must be a function");
    this.dataDir = path.resolve(options.dataDir);
    this.getMode = options.getMode;
    this.audit =
      typeof options.audit === "function" ? options.audit : async () => {};
    this.guardUi =
      typeof options.guardUi === "function"
        ? options.guardUi
        : async () => {
            throw new Error(
              "UI_AUTOMATION_DISABLED: Remote Windows UI mutation is disabled by ForgeLink safety policy.",
            );
          };
    this.interactiveEnabled =
      typeof options.interactiveEnabled === "function"
        ? options.interactiveEnabled
        : () => false;
    this.guardInteractive =
      typeof options.guardInteractive === "function"
        ? options.guardInteractive
        : async () => {
            throw new Error(
              "INTERACTIVE_UI_DISABLED: Request interactive desktop control and wait for the owner to approve the ChatGPT card.",
            );
          };
    this.platform = options.platform || process.platform;
    this.exec = options.exec || execFileAsync;
    this.tempDir = path.join(this.dataDir, "system-observation");
    this.screenshotScript =
      options.screenshotScript ||
      path.join(process.env.MCP_ASSET_DIR || process.cwd(), "desktop", "windows-screenshot.ps1");
    this.powershell =
      options.powershell ||
      path.join(
        process.env.SystemRoot || "C:\\Windows",
        "System32",
        "WindowsPowerShell",
        "v1.0",
        "powershell.exe",
      );
  }
  mode() {
    return normalizeSystemControlMode(this.getMode());
  }
  requireWindows() {
    if (this.platform !== "win32")
      throw new Error("Windows System Control is available only on Windows.");
  }
  requireRead() {
    this.requireWindows();
    if (this.mode() === "off")
      throw new Error(
        "System Control is Off. Request Windows Read or Full with request_windows_control_access and wait for the owner to approve the ChatGPT card.",
      );
  }
  requireFullUi() {
    this.requireWindows();
    if (this.mode() !== "full")
      throw new Error(
        "Full System Control is required to launch Windows UI surfaces. Request Full with request_windows_control_access and wait for the owner to approve the ChatGPT card.",
      );
  }
  requireInteractiveUi() {
    this.requireFullUi();
    if (this.interactiveEnabled() !== true) {
      throw new Error(
        "INTERACTIVE_UI_DISABLED: Request interactive desktop control and wait for the owner to approve the ChatGPT card.",
      );
    }
  }
  async runPowerShell(script, args = {}, options = {}) {
    this.requireWindows();
    const prefix =
      "$ErrorActionPreference='Stop';$a=$env:FORGELINK_WINDOWS_ARGS|ConvertFrom-Json;";
    const encoded = Buffer.from(prefix + script, "utf16le").toString("base64");
    let result;
    try {
      result = await this.exec(
        this.powershell,
        [
          "-NoLogo",
          "-NoProfile",
          "-NonInteractive",
          "-EncodedCommand",
          encoded,
        ],
        {
          windowsHide: true,
          timeout: options.timeoutMs || 30000,
          maxBuffer: options.maxBuffer || 4 * 1024 * 1024,
          env: { ...process.env, FORGELINK_WINDOWS_ARGS: JSON.stringify(args) },
        },
      );
    } catch (error) {
      const detail = [error && error.stderr, error && error.stdout]
        .map((value) => String(value || "").trim())
        .filter(Boolean)
        .join("\n");
      if (detail) error.message = `${error.message}\n${detail}`;
      throw error;
    }
    return {
      stdout: String(result.stdout || "").trim(),
      stderr: String(result.stderr || "").trim(),
    };
  }
  async runJson(script, args = {}, options = {}) {
    const result = await this.runPowerShell(
      script + "|ConvertTo-Json -Compress -Depth 10",
      args,
      options,
    );
    return result.stdout ? JSON.parse(result.stdout) : null;
  }
  async interactiveInput(input = {}) {
    this.requireInteractiveUi();
    const action = String(input.action || "");
    const allowed = new Set(["move", "click", "type", "key"]);
    if (!allowed.has(action)) throw new Error("Interactive desktop action must be move, click, type, or key.");
    if (action === "type") {
      if (typeof input.text !== "string" || !input.text.length || input.text.length > 1000) {
        throw new Error("Type actions require 1 to 1000 characters of text.");
      }
    }
    if (action === "key" && !["enter", "tab", "escape", "backspace", "delete", "up", "down", "left", "right"].includes(input.key)) {
      throw new Error("Unsupported key. Use enter, tab, escape, backspace, delete, up, down, left, or right.");
    }
    if (["move", "click"].includes(action) && ((input.x == null) !== (input.y == null))) {
      throw new Error("Pointer actions require both x and y when coordinates are supplied.");
    }
    await this.guardInteractive({ action, target: action === "type" ? `text:${input.text.length}` : `${input.x ?? "current"},${input.y ?? "current"}` });
    const script = String.raw`
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class ForgeLinkInput {
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
  [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Explicit)] public struct INPUTUNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public INPUTUNION U; }
  [DllImport("user32.dll")] public static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT point);
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int nIndex);
}
'@
$p = $a
function Send-ForgeInput([ForgeLinkInput+INPUT[]]$items) {
  $sent = [ForgeLinkInput]::SendInput([uint32]$items.Length, $items, [Runtime.InteropServices.Marshal]::SizeOf([type][ForgeLinkInput+INPUT]))
  if ($sent -ne $items.Length) { throw 'Windows rejected an interactive input event.' }
}
function Move-ForgeCursor($x, $y) {
  $left = [ForgeLinkInput]::GetSystemMetrics(76); $top = [ForgeLinkInput]::GetSystemMetrics(77)
  $width = [Math]::Max(1, [ForgeLinkInput]::GetSystemMetrics(78)); $height = [Math]::Max(1, [ForgeLinkInput]::GetSystemMetrics(79))
  $nx = [Math]::Round((([Math]::Max($left, [Math]::Min($left + $width - 1, [int]$x)) - $left) * 65535) / [Math]::Max(1, $width - 1))
  $ny = [Math]::Round((([Math]::Max($top, [Math]::Min($top + $height - 1, [int]$y)) - $top) * 65535) / [Math]::Max(1, $height - 1))
  $input = New-Object ForgeLinkInput+INPUT; $input.type = 0; $input.U.mi.dx = [int]$nx; $input.U.mi.dy = [int]$ny; $input.U.mi.dwFlags = 0xC001
  Send-ForgeInput @($input)
}
if ($p.action -eq 'move') { Move-ForgeCursor $p.x $p.y }
elseif ($p.action -eq 'click') {
  if ($null -ne $p.x) { Move-ForgeCursor $p.x $p.y }
  $down = New-Object ForgeLinkInput+INPUT; $down.type = 0; $down.U.mi.dwFlags = 0x0002
  $up = New-Object ForgeLinkInput+INPUT; $up.type = 0; $up.U.mi.dwFlags = 0x0004
  Send-ForgeInput @($down, $up)
}
elseif ($p.action -eq 'type') {
  $events = New-Object System.Collections.Generic.List[ForgeLinkInput+INPUT]
  foreach ($char in $p.text.ToCharArray()) {
    $down = New-Object ForgeLinkInput+INPUT; $down.type = 1; $down.U.ki.wScan = [uint16][char]$char; $down.U.ki.dwFlags = 0x0004; $events.Add($down)
    $up = New-Object ForgeLinkInput+INPUT; $up.type = 1; $up.U.ki.wScan = [uint16][char]$char; $up.U.ki.dwFlags = 0x0006; $events.Add($up)
  }
  Send-ForgeInput $events.ToArray()
}
else {
  $keys = @{ enter = 0x0D; tab = 0x09; escape = 0x1B; backspace = 0x08; delete = 0x2E; up = 0x26; down = 0x28; left = 0x25; right = 0x27 }
  $down = New-Object ForgeLinkInput+INPUT; $down.type = 1; $down.U.ki.wVk = [uint16]$keys[$p.key]
  $up = New-Object ForgeLinkInput+INPUT; $up.type = 1; $up.U.ki.wVk = [uint16]$keys[$p.key]; $up.U.ki.dwFlags = 0x0002
  Send-ForgeInput @($down, $up)
}
$point = New-Object ForgeLinkInput+POINT; [void][ForgeLinkInput]::GetCursorPos([ref]$point)
[pscustomobject]@{ action = $p.action; cursor = [pscustomobject]@{ x = $point.X; y = $point.Y } }
`;
    const result = await this.runJson(script, input, { timeoutMs: 15000, maxBuffer: 256 * 1024 });
    await this.audit("windows.interactive_input", { action, textLength: action === "type" ? input.text.length : undefined, x: input.x ?? null, y: input.y ?? null, key: input.key ?? null });
    return result;
  }
  async runScreenshotJson(args = {}, options = {}) {
    this.requireWindows();
    let result;
    try {
      result = await this.exec(
        this.powershell,
        [
          "-NoLogo",
          "-NoProfile",
          "-NonInteractive",
          "-File",
          this.screenshotScript,
          "-Mode",
          String(args.mode),
          "-Display",
          String(args.display),
          "-X",
          String(args.x),
          "-Y",
          String(args.y),
          "-Width",
          String(args.width),
          "-Height",
          String(args.height),
          "-Output",
          String(args.output),
        ],
        {
          windowsHide: true,
          timeout: options.timeoutMs || 30000,
          maxBuffer: options.maxBuffer || 4 * 1024 * 1024,
        },
      );
    } catch (error) {
      const detail = [error && error.stderr, error && error.stdout]
        .map((value) => String(value || "").trim())
        .filter(Boolean)
        .join("\n");
      if (detail) error.message = `${error.message}\n${detail}`;
      throw error;
    }
    return result.stdout ? JSON.parse(String(result.stdout || "")) : null;
  }
  async status() {
    this.requireWindows();
    const base = {
      mode: this.mode(),
      platform: "win32",
      uiAutomationMode: this.interactiveEnabled() ? "interactive" : "off",
      capabilities: {
        screenshot: true,
        settingsRead: true,
        settingsOpen: false,
        desktopState: true,
        browserTabs: true,
        installedApps: true,
        appLaunch: false,
        appFocus: false,
        appGracefulClose: false,
        interactiveInput: this.interactiveEnabled(),
        realtimeState: true,
        registryRead: true,
        servicesRead: true,
        processesRead: true,
        tasksRead: true,
        startupRead: true,
        eventLogs: true,
        networkRead: true,
        powerRead: true,
        devicesRead: true,
        systemFilesRead: true,
      },
      mutationPath: this.interactiveEnabled()
        ? "Interactive input is enabled for the active desktop through the dedicated windows_interactive_input tool."
        : "Remote Windows UI mutation is disabled until interactive desktop control is separately approved.",
    };
    if (this.mode() === "off") return { ...base, active: false };
    const info = await this.runJson(
      "$os=Get-CimInstance Win32_OperatingSystem;$cs=Get-CimInstance Win32_ComputerSystem;$id=[Security.Principal.WindowsIdentity]::GetCurrent();$p=New-Object Security.Principal.WindowsPrincipal($id);[pscustomobject]@{caption=$os.Caption;version=$os.Version;build=$os.BuildNumber;architecture=$os.OSArchitecture;manufacturer=$cs.Manufacturer;model=$cs.Model;memory=$cs.TotalPhysicalMemory;elevated=$p.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator);psVersion=$PSVersionTable.PSVersion.ToString()}",
    );
    return {
      ...base,
      active: true,
      elevated: Boolean(info && info.elevated),
      powershellVersion: info && info.psVersion,
      windows: info,
    };
  }
  listSettings(query = "") {
    this.requireRead();
    const q = String(query || "").toLowerCase();
    return SETTINGS.map((x) => ({
      id: x[0],
      title: x[1],
      target: x[2],
      kind: x[2].startsWith("ms-settings:") ? "settings" : "classic",
    })).filter(
      (x) =>
        !q || (x.id + " " + x.title + " " + x.target).toLowerCase().includes(q),
    );
  }
  async openSetting(id) {
    this.requireFullUi();
    const item = this.listSettings().find((x) => x.id === id);
    if (!item) throw new Error("Unknown Windows settings destination.");
    await this.guardUi({ action: "settings_open", target: item.id });
    if (item.target.startsWith("ms-settings:"))
      await this.runPowerShell("Start-Process -FilePath $a.target|Out-Null", {
        target: item.target,
      });
    else
      await this.runPowerShell(
        "$parts=$a.target -split ' ',2;Start-Process -FilePath $parts[0] -ArgumentList @($parts[1])|Out-Null",
        { target: item.target },
      );
    await this.audit("system.settings.open", { id });
    return { launched: true, ...item };
  }
  async screenshot(input = {}) {
    this.requireRead();
    await fsp.mkdir(this.tempDir, { recursive: true });
    const mode = input.mode || "desktop";
    const output = path.join(
      this.tempDir,
      "screen-" + crypto.randomUUID() + ".png",
    );
    let meta;
    try {
      meta = await this.runScreenshotJson({
        mode,
        display: Number(input.display || 0),
        x: Number(input.x || 0),
        y: Number(input.y || 0),
        width: Number(input.width || 0),
        height: Number(input.height || 0),
        output,
      });
      const stat = await fsp.stat(output);
      if (stat.size > 12 * 1024 * 1024)
        throw new Error("Screenshot exceeds the 12 MiB output limit.");
      const buffer = await fsp.readFile(output);
      await this.audit("system.screenshot", {
        mode,
        width: meta.width,
        height: meta.height,
        size: stat.size,
      });
      return {
        buffer,
        metadata: { ...meta, size: stat.size, mimeType: "image/png" },
      };
    } finally {
      await fsp.rm(output, { force: true }).catch(() => {});
    }
  }
  async registry(input = {}) {
    this.requireRead();
    const action = input.action || "get";
    if (!["get", "list", "search"].includes(action))
      throw new Error(
        "Registry access is read-only in the Windows system layer.",
      );
    const target = registryPath(input.path);
    const limit = Math.max(1, Math.min(Number(input.limit || 100), 250));
    if (action === "get" || action === "list") {
      return await this.runJson(
        "$p=$a.path;$item=Get-Item -LiteralPath $p;$props=Get-ItemProperty -LiteralPath $p;$values=@($props.PSObject.Properties|Where-Object{$_.Name -notmatch '^PS(Path|ParentPath|ChildName|Drive|Provider)$'}|ForEach-Object{[pscustomobject]@{name=$_.Name;value=$_.Value}});$keys=@();if($a.keys){$keys=@(Get-ChildItem -LiteralPath $p -ErrorAction SilentlyContinue|Select-Object -First ([int]$a.limit)|ForEach-Object{$_.Name})};[pscustomobject]@{path=$item.Name;values=$values;subKeys=$keys;truncated=($keys.Count -ge [int]$a.limit)}",
        { path: target, limit, keys: action === "list" },
      );
    }
    const query = String(input.query || "").trim();
    if (!query) throw new Error("Registry search requires query.");
    const depth = Math.max(
      0,
      Math.min(Number(input.maxDepth == null ? 3 : input.maxDepth), 5),
    );
    return await this.runJson(
      "$rx=[regex]::Escape([string]$a.query);$items=@();Get-ChildItem -LiteralPath $a.path -Recurse -Depth ([int]$a.depth) -ErrorAction SilentlyContinue|ForEach-Object{if($_.Name -match $rx -and $items.Count -lt [int]$a.limit){$items += [pscustomobject]@{kind='key';path=$_.Name}}};[pscustomobject]@{query=$a.query;root=$a.path;results=$items;truncated=($items.Count -ge [int]$a.limit)}",
      { path: target, query, depth, limit },
      { timeoutMs: 45000 },
    );
  }
  async services(input = {}) {
    this.requireRead();
    const action = input.action || "list";
    if (!["list", "get"].includes(action))
      throw new Error(
        "Service access is read-only in the Windows system layer.",
      );
    if (action === "list") {
      const limit = Math.max(1, Math.min(Number(input.limit || 150), 300));
      return await this.runJson(
        "@(Get-CimInstance Win32_Service|Sort-Object Name|Select-Object -First ([int]$a.limit) Name,DisplayName,State,StartMode,ProcessId)",
        { limit },
      );
    }
    const name = String(input.name || "").trim();
    if (!name) throw new Error("Service get requires an exact service name.");
    return await this.runJson(
      '$s=Get-CimInstance Win32_Service -Filter ("Name=\'"+($a.name -replace "\'","\'\'")+"\'");if(-not $s){throw \'Service not found\'};[pscustomobject]@{Name=$s.Name;DisplayName=$s.DisplayName;State=$s.State;StartMode=$s.StartMode;ProcessId=$s.ProcessId;PathName=$s.PathName}',
      { name },
    );
  }
  async processes(input = {}) {
    this.requireRead();
    const action = input.action || "list";
    if (!["list", "get"].includes(action))
      throw new Error(
        "Process access is read-only in the Windows system layer.",
      );
    if (action === "list") {
      const limit = Math.max(1, Math.min(Number(input.limit || 150), 300));
      return await this.runJson(
        "@(Get-CimInstance Win32_Process|Sort-Object ProcessId|Select-Object -First ([int]$a.limit) ProcessId,ParentProcessId,Name,ExecutablePath,CreationDate)",
        { limit },
      );
    }
    const pid = Number(input.pid);
    if (!Number.isInteger(pid) || pid <= 0)
      throw new Error("A positive integer pid is required.");
    return await this.runJson(
      "$p=Get-CimInstance Win32_Process -Filter (\"ProcessId=\"+[int]$a.pid);if(-not $p){throw 'Process not found'};[pscustomobject]@{ProcessId=$p.ProcessId;ParentProcessId=$p.ParentProcessId;Name=$p.Name;ExecutablePath=$p.ExecutablePath;CreationDate=$p.CreationDate}",
      { pid },
    );
  }
  async tasks(input = {}) {
    this.requireRead();
    const action = input.action || "list";
    if (!["list", "get"].includes(action))
      throw new Error(
        "Scheduled-task access is read-only in the Windows system layer.",
      );
    if (action === "list") {
      const limit = Math.max(1, Math.min(Number(input.limit || 150), 300));
      return await this.runJson(
        "@(Get-ScheduledTask|Sort-Object TaskPath,TaskName|Select-Object -First ([int]$a.limit) TaskName,TaskPath,State)",
        { limit },
      );
    }
    const name = String(input.name || "").trim();
    if (!name) throw new Error("Task get requires a task name.");
    return await this.runJson(
      "$t=Get-ScheduledTask -TaskName $a.name -ErrorAction Stop;[pscustomobject]@{TaskName=$t.TaskName;TaskPath=$t.TaskPath;State=$t.State;Actions=$t.Actions;Triggers=$t.Triggers}",
      { name },
    );
  }
  async startup() {
    this.requireRead();
    return await this.runJson(
      "$run='HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';$values=@();if(Test-Path $run){$p=Get-ItemProperty $run;$values=@($p.PSObject.Properties|Where-Object{$_.Name -notmatch '^PS'}|ForEach-Object{[pscustomobject]@{name=$_.Name;command=$_.Value}})};$folder=[Environment]::GetFolderPath('Startup');$files=@(Get-ChildItem -LiteralPath $folder -ErrorAction SilentlyContinue|Select-Object Name,FullName,Length,LastWriteTime);[pscustomobject]@{registry=$values;startupFolder=$folder;files=$files}",
    );
  }
  async eventLogs(input = {}) {
    this.requireRead();
    const log = String(input.logName || "System");
    if (!["System", "Application"].includes(log))
      throw new Error("logName must be System or Application.");
    const maxEvents = Math.max(
      1,
      Math.min(Number(input.maxEvents || 100), 250),
    );
    const minutes = Math.max(1, Math.min(Number(input.minutes || 240), 10080));
    return await this.runJson(
      "$start=(Get-Date).AddMinutes(-[int]$a.minutes);$filter=@{LogName=$a.logName;StartTime=$start};if($a.level -and [int]$a.level -gt 0){$filter.Level=[int]$a.level};@(Get-WinEvent -FilterHashtable $filter -ErrorAction Stop|Select-Object -First ([int]$a.maxEvents)|ForEach-Object{[pscustomobject]@{TimeCreated=$_.TimeCreated;Id=$_.Id;Level=$_.LevelDisplayName;Provider=$_.ProviderName;Message=([string]$_.Message).Substring(0,[Math]::Min(2000,([string]$_.Message).Length))}})",
      { logName: log, maxEvents, minutes, level: Number(input.level || 0) },
      { timeoutMs: 45000 },
    );
  }
  async network() {
    this.requireRead();
    return await this.runJson(
      "$adapters=@(Get-NetAdapter -ErrorAction SilentlyContinue|Select-Object Name,InterfaceDescription,Status,LinkSpeed,MacAddress,ifIndex);$ip=@(Get-NetIPConfiguration -ErrorAction SilentlyContinue|ForEach-Object{[pscustomobject]@{InterfaceAlias=$_.InterfaceAlias;IPv4Address=@($_.IPv4Address.IPAddress);IPv6Address=@($_.IPv6Address.IPAddress);IPv4DefaultGateway=$_.IPv4DefaultGateway.NextHop;DNSServer=@($_.DNSServer.ServerAddresses)}});$routes=@(Get-NetRoute -AddressFamily IPv4 -ErrorAction SilentlyContinue|Where-Object{$_.DestinationPrefix -eq '0.0.0.0/0'}|Select-Object InterfaceAlias,NextHop,RouteMetric);[pscustomobject]@{adapters=$adapters;ip=$ip;defaultRoutes=$routes;winHttpProxy=((& netsh winhttp show proxy|Out-String).Trim())}",
    );
  }
  async power() {
    this.requireRead();
    return await this.runJson(
      "$active=(& powercfg /getactivescheme|Out-String).Trim();$battery=@(Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue|Select-Object Name,BatteryStatus,EstimatedChargeRemaining,EstimatedRunTime);[pscustomobject]@{activeScheme=$active;battery=$battery}",
    );
  }
  async devices(input = {}) {
    this.requireRead();
    const limit = Math.max(1, Math.min(Number(input.limit || 150), 300));
    const query = String(input.query || "").trim();
    return await this.runJson(
      "$items=Get-PnpDevice -ErrorAction SilentlyContinue;if($a.query){$items=$items|Where-Object{$_.FriendlyName -like ('*'+$a.query+'*') -or $_.Class -like ('*'+$a.query+'*') -or $_.InstanceId -like ('*'+$a.query+'*')}};@($items|Select-Object -First ([int]$a.limit) Status,Class,FriendlyName,InstanceId,Problem)",
      { limit, query },
    );
  }
  async desktopState(input = {}) {
    this.requireRead();
    const limit = Math.max(1, Math.min(Number(input.limit || 100), 250));
    const query = String(input.query || "").trim();
    const script =
      "$src='using System;using System.Runtime.InteropServices;public static class FLForeground{[DllImport(\"user32.dll\")]public static extern IntPtr GetForegroundWindow();[DllImport(\"user32.dll\")]public static extern uint GetWindowThreadProcessId(IntPtr hWnd,out uint pid);}';Add-Type -TypeDefinition $src -ErrorAction SilentlyContinue;$fg=[FLForeground]::GetForegroundWindow();[uint32]$fgPid=0;if($fg -ne [IntPtr]::Zero){[void][FLForeground]::GetWindowThreadProcessId($fg,[ref]$fgPid)};$items=@(Get-Process -ErrorAction SilentlyContinue|Where-Object{$_.MainWindowHandle -ne 0 -and -not [string]::IsNullOrWhiteSpace($_.MainWindowTitle)}|ForEach-Object{$p=$_;$path=$null;$started=$null;try{$path=$p.Path}catch{};try{$started=$p.StartTime.ToUniversalTime().ToString('o')}catch{};[pscustomobject]@{pid=$p.Id;processName=$p.ProcessName;processPath=$path;title=$p.MainWindowTitle;mainWindowHandle=$p.MainWindowHandle.ToInt64();foreground=($p.Id -eq [int]$fgPid);responding=$p.Responding;startedAt=$started;workingSetBytes=$p.WorkingSet64}});if($a.query){$items=@($items|Where-Object{$_.title -like ('*'+$a.query+'*') -or $_.processName -like ('*'+$a.query+'*')})};$ordered=@($items|Sort-Object @{Expression='foreground';Descending=$true},processName,title);$limited=@($ordered|Select-Object -First ([int]$a.limit));[pscustomobject]@{capturedAt=(Get-Date).ToUniversalTime().ToString('o');foreground=@($limited|Where-Object{$_.foreground}|Select-Object -First 1);apps=$limited;totalMatching=$ordered.Count;truncated=($ordered.Count -gt [int]$a.limit)}";
    return await this.runJson(script, { limit, query });
  }
  async browserTabs(input = {}) {
    this.requireRead();
    const limit = Math.max(1, Math.min(Number(input.limit || 100), 200));
    const query = String(input.query || "").trim();
    const script =
      "Add-Type -AssemblyName UIAutomationClient;Add-Type -AssemblyName UIAutomationTypes;$names=@('msedge','chrome','firefox','brave','opera','vivaldi');$rows=@();$errors=@();foreach($p in @(Get-Process -ErrorAction SilentlyContinue|Where-Object{$names -contains $_.ProcessName -and $_.MainWindowHandle -ne 0})){try{$root=[System.Windows.Automation.AutomationElement]::FromHandle($p.MainWindowHandle);$cond=New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty,[System.Windows.Automation.ControlType]::TabItem);$tabs=$root.FindAll([System.Windows.Automation.TreeScope]::Descendants,$cond);foreach($tab in $tabs){if($rows.Count -ge [int]$a.limit){break};$title=[string]$tab.Current.Name;if([string]::IsNullOrWhiteSpace($title)){continue};if($a.query -and $title -notlike ('*'+$a.query+'*')){continue};$selected=$false;try{$pat=$tab.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern);$selected=$pat.Current.IsSelected}catch{};$rows += [pscustomobject]@{browser=$p.ProcessName;pid=$p.Id;windowTitle=$p.MainWindowTitle;tabTitle=$title;selected=$selected}}}catch{$errors += [pscustomobject]@{browser=$p.ProcessName;pid=$p.Id;error=$_.Exception.Message}};if($rows.Count -ge [int]$a.limit){break}};[pscustomobject]@{capturedAt=(Get-Date).ToUniversalTime().ToString('o');tabs=@($rows);errors=@($errors);truncated=($rows.Count -ge [int]$a.limit);urlsExposed=$false}";
    return await this.runJson(script, { limit, query }, { timeoutMs: 20000 });
  }
  async installedApps(input = {}) {
    this.requireRead();
    const limit = Math.max(1, Math.min(Number(input.limit || 100), 200));
    const query = String(input.query || "").trim();
    const script =
      "$q=[string]$a.query;$n=[int]$a.limit;$launchable=@(Get-StartApps -ErrorAction SilentlyContinue|Where-Object{-not $q -or $_.Name -like ('*'+$q+'*')}|Sort-Object Name|Select-Object -First $n|ForEach-Object{[pscustomobject]@{name=$_.Name;appId=$_.AppID}});$paths=@('HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*');$desktopRaw=@(foreach($rp in $paths){Get-ItemProperty $rp -ErrorAction SilentlyContinue|Where-Object{$_.DisplayName -and (-not $q -or $_.DisplayName -like ('*'+$q+'*'))}|ForEach-Object{[pscustomobject]@{name=$_.DisplayName;version=$_.DisplayVersion;publisher=$_.Publisher;installLocation=$_.InstallLocation}}});$desktop=@($desktopRaw|Sort-Object name -Unique|Select-Object -First $n);$packages=@(Get-AppxPackage -ErrorAction SilentlyContinue|Where-Object{-not $q -or $_.Name -like ('*'+$q+'*')}|Sort-Object Name|Select-Object -First $n|ForEach-Object{[pscustomobject]@{name=$_.Name;packageFamilyName=$_.PackageFamilyName;version=$_.Version.ToString()}});[pscustomobject]@{capturedAt=(Get-Date).ToUniversalTime().ToString('o');launchable=$launchable;desktopInstalled=$desktop;appPackages=$packages;perCategoryLimit=$n}";
    return await this.runJson(script, { limit, query }, { timeoutMs: 30000 });
  }
  async appControl(input = {}) {
    this.requireFullUi();
    const action = String(input.action || "").trim();
    if (!["launch", "focus", "close"].includes(action))
      throw new Error("action must be launch, focus, or close.");
    const requestedTarget =
      action === "launch"
        ? String(input.appId || input.name || "").trim()
        : String(input.pid || "");
    await this.guardUi({ action: "app_" + action, target: requestedTarget });
    if (action === "launch") {
      const appId = String(input.appId || "").trim();
      const name = String(input.name || "").trim();
      if (!appId && !name)
        throw new Error(
          "launch requires an exact appId or exact app name from windows_installed_apps.",
        );
      const result = await this.runJson(
        "$apps=@(Get-StartApps -ErrorAction Stop);if($a.appId){$m=@($apps|Where-Object{$_.AppID -eq $a.appId})}else{$m=@($apps|Where-Object{$_.Name -eq $a.name})};if($m.Count -ne 1){throw ('Expected exactly one launchable app match; found '+$m.Count)};$target=$m[0];Start-Process -FilePath explorer.exe -ArgumentList ('shell:AppsFolder\\'+$target.AppID)|Out-Null;[pscustomobject]@{action='launch';name=$target.Name;appId=$target.AppID;requested=$true}",
        { appId, name },
      );
      await this.audit("system.app.launch", {
        name: result.name,
        appId: result.appId,
      });
      return result;
    }
    const pid = Number(input.pid);
    if (!Number.isInteger(pid) || pid <= 0)
      throw new Error(
        "focus/close requires an exact positive pid from windows_desktop_state.",
      );
    const expected = String(input.expectedProcessName || "").trim();
    if (!expected)
      throw new Error(
        "focus/close requires expectedProcessName to guard against PID reuse.",
      );
    if (action === "close" && input.confirmClose !== true)
      throw new Error(
        "close requires confirmClose=true because unsaved work may be present.",
      );
    const script =
      "$p=Get-Process -Id ([int]$a.pid) -ErrorAction Stop;if($p.ProcessName -ne $a.expected){throw ('PID now belongs to '+$p.ProcessName+' instead of '+$a.expected)};if($p.MainWindowHandle -eq 0){throw 'The process has no main window to control.'};if($a.action -eq 'focus'){$src='using System;using System.Runtime.InteropServices;public static class FLFocus{[DllImport(\"user32.dll\")]public static extern bool SetForegroundWindow(IntPtr hWnd);[DllImport(\"user32.dll\")]public static extern bool ShowWindowAsync(IntPtr hWnd,int nCmdShow);}';Add-Type -TypeDefinition $src -ErrorAction SilentlyContinue;[void][FLFocus]::ShowWindowAsync($p.MainWindowHandle,9);$ok=[FLFocus]::SetForegroundWindow($p.MainWindowHandle);[pscustomobject]@{action='focus';pid=$p.Id;processName=$p.ProcessName;requested=$ok;stillRunning=$true}}else{$ok=$p.CloseMainWindow();Start-Sleep -Milliseconds 350;$still=Get-Process -Id $p.Id -ErrorAction SilentlyContinue;[pscustomobject]@{action='close';pid=$p.Id;processName=$p.ProcessName;closeRequested=$ok;stillRunning=($null -ne $still);forceKilled=$false}}";
    const result = await this.runJson(script, { action, pid, expected });
    await this.audit("system.app." + action, {
      pid,
      processName: result.processName,
      forceKilled: false,
    });
    return result;
  }
  async realtimeState(input = {}) {
    this.requireRead();
    const windowLimit = Math.max(
      1,
      Math.min(Number(input.windowLimit || 80), 200),
    );
    const tabLimit = Math.max(1, Math.min(Number(input.tabLimit || 80), 200));
    const query = String(input.query || "").trim();
    const settled = await Promise.allSettled([
      this.desktopState({ limit: windowLimit, query }),
      this.browserTabs({ limit: tabLimit, query }),
    ]);
    return {
      capturedAt: new Date().toISOString(),
      desktop:
        settled[0].status === "fulfilled"
          ? settled[0].value
          : {
              error: String(
                (settled[0].reason && settled[0].reason.message) ||
                  settled[0].reason,
              ),
            },
      browserTabs:
        settled[1].status === "fulfilled"
          ? settled[1].value
          : {
              error: String(
                (settled[1].reason && settled[1].reason.message) ||
                  settled[1].reason,
              ),
            },
    };
  }
  systemRoots() {
    return [
      process.env.SystemRoot,
      process.env.ProgramFiles,
      process.env["ProgramFiles(x86)"],
      process.env.ProgramData,
    ]
      .filter(Boolean)
      .map((x) => path.resolve(x));
  }
  checkedSystemPath(input) {
    const target = path.resolve(String(input || ""));
    if (
      !path.isAbsolute(target) ||
      !this.systemRoots().some((root) => inside(root, target))
    )
      throw new Error(
        "System-file inspection is limited to Windows, Program Files, Program Files (x86), and ProgramData.",
      );
    if (BLOCKED_SYSTEM_FILES.some((rx) => rx.test(target)))
      throw new Error(
        "That path is blocked because it may contain credential or protected identity material.",
      );
    return target;
  }
  async systemFile(input = {}) {
    this.requireRead();
    const action = input.action || "info";
    if (!["info", "hash"].includes(action))
      throw new Error(
        "System-file inspection supports metadata and hashes only.",
      );
    const target = this.checkedSystemPath(input.path);
    const stat = await fsp.stat(target);
    if (!stat.isFile()) throw new Error("System path must be a regular file.");
    if (action === "info")
      return {
        path: target,
        size: stat.size,
        modified: stat.mtime.toISOString(),
        extension: path.extname(target),
      };
    const algorithm = ["sha256", "sha512"].includes(input.algorithm)
      ? input.algorithm
      : "sha256";
    const data = await fsp.readFile(target);
    return {
      path: target,
      size: stat.size,
      algorithm,
      digest: crypto.createHash(algorithm).update(data).digest("hex"),
    };
  }
  async overview() {
    this.requireRead();
    const settled = await Promise.allSettled([
      this.status(),
      this.network(),
      this.power(),
      this.startup(),
      this.services({ action: "list", limit: 30 }),
      this.processes({ action: "list", limit: 30 }),
      this.tasks({ action: "list", limit: 30 }),
      this.devices({ limit: 30 }),
    ]);
    const names = [
      "status",
      "network",
      "power",
      "startup",
      "services",
      "processes",
      "scheduledTasks",
      "devices",
    ];
    const out = {};
    settled.forEach((item, index) => {
      out[names[index]] =
        item.status === "fulfilled"
          ? item.value
          : {
              error: String(
                (item.reason && item.reason.message) || item.reason,
              ),
            };
    });
    return out;
  }
}
