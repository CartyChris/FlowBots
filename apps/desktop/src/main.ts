import { existsSync } from "node:fs";
import path from "node:path";
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu } from "electron";
import * as nodePty from "node-pty";
import { startLocalRuntime } from "./local-runtime.js";
import { createNodePtyFactory } from "./node-pty-factory.js";
import { readRecentServers, rememberServer, writeRecentServers } from "./recent-servers.js";
import {
  launcherDocumentUrl,
  resolveRuntimeResourcePaths,
  trustedRuntimeSender,
  trustedTerminalSender,
} from "./runtime-bootstrap.js";
import { runtimeDiagnosticsText } from "./runtime-diagnostics.js";
import { probeRuntimeOrigin } from "./runtime-health.js";
import {
  activateRuntimeProfile,
  normalizeRuntimeProfile,
  type RuntimeProfile,
  type ServerRuntimeProfile,
} from "./runtime-profile.js";
import { RuntimeReconnector } from "./runtime-reconnect.js";
import { DesktopRuntimeSession } from "./runtime-session.js";
import {
  readRuntimeProfile as readRuntimeSettings,
  writeRuntimeProfile as writeRuntimeSettings,
} from "./runtime-settings.js";
import { TerminalSessionManager } from "./terminal-session.js";
import { browserWindowOptions } from "./window-options.js";

const MAX_TERMINAL_WRITE_BYTES = 1024 * 1024;

let mainWindow: BrowserWindow | undefined;
let session: DesktopRuntimeSession | undefined;
let terminalManager: TerminalSessionManager | undefined;
const terminalOwners = new Map<string, number>();
let trustedLauncherUrl = "";
let trustedTerminalOrigin = "";
let stoppingForQuit = false;
let recentServers: ServerRuntimeProfile[] = [];
let lastProfile: RuntimeProfile | null = null;
let lastRuntimeError = "";
let reopening: ServerRuntimeProfile | undefined;

const reconnector = new RuntimeReconnector({
  probe: (target) => probeRuntimeOrigin(target),
  reconnect: async (profile) => {
    reopening = profile;
    await session?.choose(profile);
  },
});

function windowFrom(event: Electron.IpcMainInvokeEvent) {
  return BrowserWindow.fromWebContents(event.sender);
}

function developmentIcon() {
  if (app.isPackaged) return undefined;
  const icon = path.join(app.getAppPath(), "assets", "icon.png");
  return existsSync(icon) ? icon : undefined;
}

function runtimeSettingsPath() {
  return path.join(app.getPath("userData"), "runtime-profile.json");
}

function recentServersPath() {
  return path.join(app.getPath("userData"), "recent-servers.json");
}

async function copyRuntimeDiagnostics() {
  const profile = lastProfile;
  const health =
    profile && profile.mode !== "lite"
      ? await probeRuntimeOrigin({ mode: profile.mode, origin: profile.serverUrl })
      : undefined;
  clipboard.writeText(
    runtimeDiagnosticsText({
      appVersion: app.getVersion(),
      electronVersion: process.versions.electron ?? "unknown",
      platform: `${process.platform} ${process.arch}`,
      profile,
      lastError: lastRuntimeError,
      ...(health ? { health } : {}),
      reconnecting: Boolean(reconnector.target),
    }),
  );
}

function runtimePaths() {
  return resolveRuntimeResourcePaths({
    isPackaged: app.isPackaged,
    appPath: app.getAppPath(),
    resourcesPath: process.resourcesPath,
    userData: app.getPath("userData"),
  });
}

function senderUrl(event: Electron.IpcMainInvokeEvent) {
  return event.senderFrame?.url || event.sender.getURL();
}

function assertTrustedRuntimeSender(event: Electron.IpcMainInvokeEvent) {
  if (!trustedRuntimeSender(senderUrl(event), trustedLauncherUrl)) {
    throw new Error(
      "Runtime controls are available only from the FlowBots local runtime launcher.",
    );
  }
}

function assertTrustedTerminalSender(event: Electron.IpcMainInvokeEvent) {
  if (!trustedTerminalSender(senderUrl(event), trustedTerminalOrigin)) {
    throw new Error(
      "Host terminal access is available only to the active loopback FlowBots runtime.",
    );
  }
}

function requireTerminalManager(): TerminalSessionManager {
  if (!terminalManager) throw new Error("FlowBots terminal service is unavailable.");
  return terminalManager;
}

function assertTerminalOwner(event: Electron.IpcMainInvokeEvent, sessionId: string): void {
  if (terminalOwners.get(sessionId) !== event.sender.id) {
    throw new Error("Terminal session is not owned by this FlowBots window.");
  }
}

function defaultShell(): string {
  const configured = process.env.SHELL;
  if (configured && path.isAbsolute(configured)) return configured;
  if (process.platform === "win32") {
    const comspec = process.env.COMSPEC;
    if (comspec && path.isAbsolute(comspec)) return comspec;
    return "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
  }
  return process.platform === "darwin" ? "/bin/zsh" : "/bin/bash";
}

function terminalEnvironment(): Record<string, string> {
  return Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  );
}

function installTerminalService(): void {
  terminalManager = new TerminalSessionManager({
    factory: createNodePtyFactory(nodePty),
    allowedRoots: [app.getPath("home")],
    defaultShell: defaultShell(),
    homeDir: app.getPath("home"),
    env: terminalEnvironment(),
    onActivity: (activity) => {
      if (activity.type !== "terminal.started") terminalOwners.delete(activity.sessionId);
      const win = mainWindow;
      if (win && !win.isDestroyed()) win.webContents.send("desktop.terminal.activity", activity);
    },
  });
}

async function createWindow() {
  const icon = developmentIcon();
  const win = new BrowserWindow({
    ...browserWindowOptions(process.platform),
    ...(icon ? { icon } : {}),
    webPreferences: {
      preload: path.join(import.meta.dirname, "preload.cjs"),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });
  mainWindow = win;

  const paths = runtimePaths();
  const settingsPath = runtimeSettingsPath();
  const nextSession = new DesktopRuntimeSession({
    activate: (profile) => {
      lastProfile = profile;
      return activateRuntimeProfile(profile, {
        startLite: () =>
          startLocalRuntime({
            dataDir: paths.dataDir,
            migrationsDir: paths.migrationsDir,
            webDir: existsSync(paths.webDir) ? paths.webDir : undefined,
          }),
      });
    },
    probe: (target) => probeRuntimeOrigin(target),
    navigate: async (origin) => {
      const previousTerminalOrigin = trustedTerminalOrigin;
      const previousLauncherUrl = trustedLauncherUrl;
      const nextTerminalOrigin = new URL(origin).origin;
      trustedTerminalOrigin = nextTerminalOrigin;
      try {
        await win.loadURL(origin);
        trustedLauncherUrl = "";
        lastRuntimeError = "";
      } catch (error) {
        // A newer choice may have moved the window on already; leave its trust as it set it.
        if (trustedTerminalOrigin === nextTerminalOrigin) {
          trustedTerminalOrigin = previousTerminalOrigin;
          trustedLauncherUrl = previousLauncherUrl;
        }
        throw error;
      }
    },
    persist: async (profile: RuntimeProfile) => {
      await writeRuntimeSettings(settingsPath, profile);
      recentServers = rememberServer(recentServers, profile);
      // The list is a convenience, so a full disk must not keep anyone from connecting.
      await writeRecentServers(recentServersPath(), recentServers).catch(() => undefined);
    },
    showLauncher: async (error) => {
      trustedTerminalOrigin = "";
      lastRuntimeError = error;
      // Only a server that failed is waited for. Lite starts on a click and never by itself.
      const unreachable = error && lastProfile && lastProfile.mode !== "lite" ? lastProfile : null;
      if (unreachable) reconnector.start(unreachable);
      else reconnector.stop();
      trustedLauncherUrl = launcherDocumentUrl(error, {
        recentServers,
        ...(unreachable ? { reconnecting: unreachable } : {}),
      });
      await win.loadURL(trustedLauncherUrl);
    },
  });
  session = nextSession;

  win.on("closed", () => {
    if (mainWindow !== win) return;
    reconnector.stop();
    terminalManager?.closeAll();
    terminalOwners.clear();
    trustedTerminalOrigin = "";
    trustedLauncherUrl = "";
    mainWindow = undefined;
    if (session === nextSession) session = undefined;
    void nextSession.stop();
  });

  recentServers = await readRecentServers(recentServersPath());
  await nextSession.start(await readRuntimeSettings(settingsPath));
}

function installApplicationMenu() {
  const template: Electron.MenuItemConstructorOptions[] = [];
  if (process.platform === "darwin") {
    template.push({
      label: app.name,
      submenu: [
        { role: "about" },
        { type: "separator" },
        {
          label: "Runtime…",
          accelerator: "CmdOrCtrl+,",
          click: () => void session?.showLauncher(),
        },
        { type: "separator" },
        { role: "services" },
        { type: "separator" },
        { role: "hide" },
        { role: "hideOthers" },
        { role: "unhide" },
        { type: "separator" },
        { role: "quit" },
      ],
    });
  } else {
    template.push({
      label: "File",
      submenu: [
        {
          label: "Runtime…",
          accelerator: "CmdOrCtrl+,",
          click: () => void session?.showLauncher(),
        },
        { type: "separator" },
        { role: "quit" },
      ],
    });
  }
  template.push(
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" },
      ],
    },
    {
      label: "View",
      submenu: [
        { role: "reload" },
        { role: "toggleDevTools" },
        { type: "separator" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
    {
      label: "Window",
      submenu: [
        { role: "minimize" },
        { role: "zoom" },
        ...(process.platform === "darwin"
          ? [{ type: "separator" as const }, { role: "front" as const }]
          : [{ role: "close" as const }]),
      ],
    },
  );
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

app.whenReady().then(async () => {
  const icon = developmentIcon();
  if (process.platform === "darwin" && icon) app.dock?.setIcon(icon);

  installTerminalService();

  ipcMain.handle("desktop.platform", () => process.platform);
  ipcMain.handle("desktop.window.close", (event) => {
    windowFrom(event)?.close();
  });
  ipcMain.handle("desktop.window.minimize", (event) => {
    windowFrom(event)?.minimize();
  });
  ipcMain.handle("desktop.window.toggleMaximize", (event) => {
    const win = windowFrom(event);
    if (!win) return;
    if (win.isMaximized() || win.isFullScreen()) {
      win.setFullScreen(false);
      if (win.isMaximized()) win.unmaximize();
    } else {
      win.maximize();
    }
  });
  ipcMain.handle("desktop.window.state", (event) => {
    const win = windowFrom(event);
    return {
      minimized: win?.isMinimized() ?? false,
      maximized: win?.isMaximized() ?? false,
      fullScreen: win?.isFullScreen() ?? false,
    };
  });
  ipcMain.handle("desktop.runtime.choose", async (event, raw: unknown) => {
    assertTrustedRuntimeSender(event);
    const profile = normalizeRuntimeProfile((raw ?? {}) as { mode: string; serverUrl?: string });
    if (!session) throw new Error("FlowBots runtime session is unavailable.");
    reconnector.stop();
    return session.choose(profile);
  });
  ipcMain.handle("desktop.runtime.showLauncher", async (event) => {
    assertTrustedRuntimeSender(event);
    return session?.showLauncher();
  });
  ipcMain.handle("desktop.runtime.stopReconnect", (event) => {
    assertTrustedRuntimeSender(event);
    reconnector.stop();
    // The server may have answered a moment ago, with its page already on the way.
    if (reopening && session?.cancel(reopening)) event.sender.stop();
  });
  ipcMain.handle("desktop.runtime.copyDiagnostics", (event) => {
    assertTrustedRuntimeSender(event);
    return copyRuntimeDiagnostics();
  });
  ipcMain.handle("desktop.dialog.chooseFiles", async (event) => {
    assertTrustedTerminalSender(event);
    const win = windowFrom(event);
    const options: Electron.OpenDialogOptions = {
      title: "Choose files for FlowBots",
      properties: ["openFile", "multiSelections"],
    };
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);
    if (result.canceled) return [];
    return result.filePaths.map((filePath) => ({ name: path.basename(filePath), path: filePath }));
  });
  ipcMain.handle("desktop.dialog.chooseWorkspace", async (event) => {
    assertTrustedTerminalSender(event);
    const win = windowFrom(event);
    const options: Electron.OpenDialogOptions = {
      title: "Choose a workspace for FlowBots",
      properties: ["openDirectory"],
    };
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);
    const selected = result.canceled ? undefined : result.filePaths[0];
    return selected ? { name: path.basename(selected), path: selected } : null;
  });
  ipcMain.handle("desktop.terminal.create", (event, raw: unknown) => {
    assertTrustedTerminalSender(event);
    const input = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
    const cwd = typeof input.cwd === "string" ? input.cwd : undefined;
    const terminal = requireTerminalManager();
    const info = terminal.create({
      ...(cwd ? { cwd } : {}),
      cols: Number(input.cols),
      rows: Number(input.rows),
    });
    terminalOwners.set(info.id, event.sender.id);
    terminal.subscribe(info.id, (data) => {
      if (!event.sender.isDestroyed()) {
        event.sender.send("desktop.terminal.data", { sessionId: info.id, data });
      }
    });
    return info;
  });
  ipcMain.handle("desktop.terminal.write", (event, sessionId: unknown, data: unknown) => {
    assertTrustedTerminalSender(event);
    if (typeof sessionId !== "string" || typeof data !== "string") {
      throw new Error("Invalid terminal write request.");
    }
    if (Buffer.byteLength(data, "utf8") > MAX_TERMINAL_WRITE_BYTES) {
      throw new Error("Terminal write exceeds the maximum payload size.");
    }
    assertTerminalOwner(event, sessionId);
    requireTerminalManager().write(sessionId, data);
  });
  ipcMain.handle(
    "desktop.terminal.resize",
    (event, sessionId: unknown, cols: unknown, rows: unknown) => {
      assertTrustedTerminalSender(event);
      if (typeof sessionId !== "string") throw new Error("Invalid terminal resize request.");
      assertTerminalOwner(event, sessionId);
      requireTerminalManager().resize(sessionId, Number(cols), Number(rows));
    },
  );
  ipcMain.handle("desktop.terminal.interrupt", (event, sessionId: unknown) => {
    assertTrustedTerminalSender(event);
    if (typeof sessionId !== "string") throw new Error("Invalid terminal interrupt request.");
    assertTerminalOwner(event, sessionId);
    requireTerminalManager().interrupt(sessionId);
  });
  ipcMain.handle("desktop.terminal.close", (event, sessionId: unknown) => {
    assertTrustedTerminalSender(event);
    if (typeof sessionId !== "string") throw new Error("Invalid terminal close request.");
    assertTerminalOwner(event, sessionId);
    const closed = requireTerminalManager().close(sessionId);
    if (closed) terminalOwners.delete(sessionId);
    return closed;
  });

  installApplicationMenu();
  await createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) void createWindow();
  });
});

app.on("before-quit", (event) => {
  reconnector.stop();
  terminalManager?.closeAll();
  terminalOwners.clear();
  trustedTerminalOrigin = "";
  trustedLauncherUrl = "";
  if (stoppingForQuit || !session) return;
  event.preventDefault();
  stoppingForQuit = true;
  void session.stop().finally(() => app.quit());
});

app.on("window-all-closed", () => {
  terminalManager?.closeAll();
  terminalOwners.clear();
  trustedTerminalOrigin = "";
  trustedLauncherUrl = "";
  if (process.platform !== "darwin") app.quit();
});
