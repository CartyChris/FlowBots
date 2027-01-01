import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { _electron as electron, expect, test } from "@playwright/test";
import type { RakazoDesktop } from "@rakazo/contracts";

test("launches the runtime chooser with a narrow privileged bridge and isolated renderer", async () => {
  const configHome = mkdtempSync(path.join(os.tmpdir(), "flowbots-electron-smoke-"));
  const args = process.platform === "linux" && process.env.CI ? ["--no-sandbox", "."] : ["."];
  const app = await electron.launch({
    args,
    cwd: path.resolve(import.meta.dirname, ".."),
    env: {
      ...process.env,
      XDG_CONFIG_HOME: configHome,
    },
  });

  try {
    const page = await app.firstWindow();
    await expect(page.getByText("How should FlowBots run?")).toBeVisible();
    await expect(page).toHaveTitle("Choose how FlowBots runs");

    const renderer = await page.evaluate(async () => {
      const desktop = (window as typeof window & { rakazoDesktop?: RakazoDesktop }).rakazoDesktop;
      let terminalError = "";
      try {
        await desktop?.terminal.create({ cols: 80, rows: 24 });
      } catch (error) {
        terminalError = String(error);
      }

      return {
        bridgeKeys: desktop ? Object.keys(desktop).sort() : [],
        windowKeys: desktop ? Object.keys(desktop.window).sort() : [],
        runtimeKeys: desktop ? Object.keys(desktop.runtime).sort() : [],
        dialogKeys: desktop ? Object.keys(desktop.dialog).sort() : [],
        terminalKeys: desktop ? Object.keys(desktop.terminal).sort() : [],
        terminalError,
        platform: desktop?.platform,
        state: await desktop?.window.state(),
        nodeGlobals: {
          require: typeof (window as unknown as { require?: unknown }).require,
          process: typeof (window as unknown as { process?: unknown }).process,
          module: typeof (window as unknown as { module?: unknown }).module,
        },
      };
    });

    expect(renderer.bridgeKeys).toEqual(["dialog", "platform", "runtime", "terminal", "window"]);
    expect(renderer.windowKeys).toEqual(["close", "minimize", "state", "toggleMaximize"]);
    expect(renderer.runtimeKeys).toEqual([
      "choose",
      "copyDiagnostics",
      "showLauncher",
      "stopReconnect",
    ]);
    expect(renderer.dialogKeys).toEqual(["chooseFiles", "chooseWorkspace"]);
    expect(renderer.terminalKeys).toEqual([
      "close",
      "create",
      "interrupt",
      "onActivity",
      "onData",
      "resize",
      "write",
    ]);
    expect(renderer.terminalError).toMatch(/active loopback FlowBots runtime/i);
    expect(renderer.platform).toBe(process.platform);
    expect(renderer.state).toEqual({ minimized: false, maximized: false, fullScreen: false });
    expect(renderer.nodeGlobals).toEqual({
      require: "undefined",
      process: "undefined",
      module: "undefined",
    });

    const preferences = await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      return {
        count: BrowserWindow.getAllWindows().length,
        nodeIntegration: win?.webContents.getLastWebPreferences().nodeIntegration,
        contextIsolation: win?.webContents.getLastWebPreferences().contextIsolation,
        sandbox: win?.webContents.getLastWebPreferences().sandbox,
        state: {
          minimized: win?.isMinimized(),
          maximized: win?.isMaximized(),
          fullScreen: win?.isFullScreen(),
        },
      };
    });

    expect(preferences).toEqual({
      count: 1,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      state: renderer.state,
    });
  } finally {
    await app.close();
    rmSync(configHome, { recursive: true, force: true });
  }
});

test("waits for an unreachable server, reconnects by itself, and remembers it", async () => {
  const configHome = mkdtempSync(path.join(os.tmpdir(), "flowbots-electron-reconnect-"));
  const requests: string[] = [];
  const server = createServer((request, response) => {
    requests.push(`${request.method} ${request.url}`);
    response.setHeader("content-type", "text/html");
    response.end("<!doctype html><title>Server is back</title><p>Server is back</p>");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  const serverUrl = `http://127.0.0.1:${port}`;

  const args = process.platform === "linux" && process.env.CI ? ["--no-sandbox", "."] : ["."];
  const app = await electron.launch({
    args,
    cwd: path.resolve(import.meta.dirname, ".."),
    env: { ...process.env, XDG_CONFIG_HOME: configHome },
  });

  try {
    const page = await app.firstWindow();
    await page.getByRole("button", { name: /^Remote/ }).click();
    await page.getByLabel("Remote FlowBots server URL").fill(serverUrl);
    await page.getByRole("button", { name: "Connect", exact: true }).click();
    await expect(page.getByText(`Waiting for ${serverUrl}`)).toBeVisible();

    await page.getByRole("button", { name: "Copy Diagnostics" }).click();
    await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
    const copied = await app.evaluate(({ clipboard }) => clipboard.readText());
    expect(copied).toContain(`Server: ${serverUrl}`);
    expect(copied).toContain("Auto-reconnect: on");

    await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
    await expect(page).toHaveTitle("Server is back", { timeout: 20_000 });
    // Reconnecting only opens the page. It must not call anything that could start agent work.
    expect(requests.filter((entry) => !/^GET \/(favicon\.ico)?$/.test(entry))).toEqual([]);

    await app.evaluate(({ BrowserWindow, Menu }) => {
      const items = Menu.getApplicationMenu()?.items.flatMap((item) => item.submenu?.items ?? []);
      items
        ?.find((item) => item.label === "Runtime…")
        ?.click(undefined, BrowserWindow.getAllWindows()[0]);
    });
    await expect(page.getByRole("heading", { name: "Recent servers" })).toBeVisible();
    await expect(page.getByText("Waiting for")).toHaveCount(0);
    await page.getByRole("button", { name: `${serverUrl} Remote` }).click();
    await expect(page).toHaveTitle("Server is back");
  } finally {
    await app.close();
    server.closeAllConnections();
    server.close();
    rmSync(configHome, { recursive: true, force: true });
  }
});
