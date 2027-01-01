import { mkdirSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
const OUT = process.env.LAB_OUT ?? "/tmp/shots";
mkdirSync(OUT, { recursive: true });
test.describe.configure({ mode: "serial" });
async function shot(page: Page, name: string) {
  await page.waitForTimeout(350);
  await page.screenshot({ path: `${OUT}/${name}.jpg`, type: "jpeg", quality: 55, animations: "disabled" }).catch((e) => console.log("@@SAY shot failed", name, String(e).slice(0, 200)));
  const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  if (over > 1) console.log(`@@SAY overflow ${name} ${over}px`);
}
async function soft(name: string, fn: () => Promise<void>) {
  try { await fn(); } catch (e) { console.log(`@@SAY step failed ${name}: ${String(e).split("\n")[0]}`); }
}
async function signup(page: Page, email: string) {
  await page.goto("/sign-up");
  await page.getByPlaceholder("Your name").fill("Tour User");
  await page.getByPlaceholder("Your email address").fill(email);
  await page.getByPlaceholder("Password").fill("password12");
  await page.getByRole("button", { name: "Create account" }).click();
}
async function escapeAll(page: Page) {
  for (let i = 0; i < 3; i++) await page.keyboard.press("Escape");
  for (const n of [/^Close/]) {
    const b = page.getByRole("button", { name: n }).last();
    if (await b.isVisible().catch(() => false)) await b.click({ timeout: 2000 }).catch(() => {});
  }
}
for (const mode of ["desktop", "phone"] as const) {
  test(`@tour ${mode}`, async ({ browser }) => {
    test.setTimeout(240_000);
    const ctx = await browser.newContext(mode === "phone"
      ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 1.5, isMobile: true, hasTouch: true }
      : { viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    page.setDefaultTimeout(8000);
    page.on("pageerror", (e) => console.log(`@@SAY pageerror ${mode} ${e.message.slice(0, 200)}`));
    const p = mode === "phone" ? "p" : "d";
    await page.goto("/"); await shot(page, `${p}00-welcome`);
    await signup(page, `tour-${mode}-${Date.now()}@rakazo.test`);
    await page.waitForURL(/onboarding|app/);
    await expect(page.getByRole("heading", { name: /Connect a model|Create your first bot/ })).toBeVisible({ timeout: 20000 });
    await shot(page, `${p}01-model`);
    await page.getByRole("button", { name: "Skip for now" }).click();
    await shot(page, `${p}02-first-bot`);
    await page.locator("label:has-text('Name') input").fill("Chief");
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByText("A bit of everything", { exact: true }).click();
    await page.getByText("Clear and tight", { exact: true }).click();
    await page.getByRole("button", { name: /^Open / }).click();
    await page.waitForURL(/\/app\//);
    await page.waitForTimeout(1200);
    await shot(page, `${p}03-empty-chat`);
    await soft("chat", async () => {
      const c = page.getByPlaceholder(/Message/);
      await c.fill("write a file in your home called notes/result.txt that says tour-ok"); await c.press("Enter");
      await page.waitForTimeout(4000); await shot(page, `${p}04-chat`);
      await c.fill("spawn a bot named Scout to research venues"); await c.press("Enter");
      await page.waitForTimeout(5000); await shot(page, `${p}05-spawned`);
    });
    await soft("sidebar", async () => {
      const b = page.getByRole("button", { name: "Open chats" });
      if (await b.isVisible().catch(() => false)) { await b.click(); await shot(page, `${p}06-chats`); await escapeAll(page); }
    });
    await soft("panel", async () => {
      await page.getByTitle("Agent computer").click(); await page.waitForTimeout(1200); await shot(page, `${p}07-computer`);
      await page.locator("button:has-text('⚙')").first().click(); await shot(page, `${p}08-settings`);
      await page.locator("button:has-text('✕')").first().click({ timeout: 1500 }).catch(() => {});
    });
    for (const [n, label] of [["09-office", "Virtual Office"], ["10-workbench", "Workbench"], ["11-steer", "Steering Studio"], ["12-look", "Look Studio"], ["13-approve", "Action approvals"]] as const)
      await soft(label, async () => {
        const tools = page.getByRole("button", { name: "Bot tools" });
        if (await tools.isVisible().catch(() => false)) { await tools.click(); if (n === "09-office") await shot(page, `${p}09a-tools`); }
        await page.getByRole("button", { name: label, exact: true }).or(page.getByRole("menuitem", { name: label })).first().click();
        await page.waitForTimeout(900); await shot(page, `${p}${n}`); await escapeAll(page); await page.waitForTimeout(200);
      });
    for (const [n, label] of [["14-models", "Models"], ["15-plugins", "Plugins"], ["16-harnesses", "Harnesses"]] as const)
      await soft(label, async () => {
        const b = page.getByRole("button", { name: "Open chats" });
        if (await b.isVisible().catch(() => false)) { await b.click(); await page.waitForTimeout(300); }
        await page.getByRole("button", { name: label }).first().click(); await page.waitForTimeout(1500); await shot(page, `${p}${n}`); await escapeAll(page);
      });
    await soft("group", async () => {
      const b = page.getByRole("button", { name: "Open chats" });
      if (await b.isVisible().catch(() => false)) { await b.click(); await page.waitForTimeout(300); }
      await page.getByRole("button", { name: "New group chat" }).click();
      await page.getByLabel("Group name").fill("Launch Room");
      for (const x of await page.getByRole("checkbox").all()) await x.check();
      await shot(page, `${p}17-group-new`);
      await page.getByRole("button", { name: "Create group" }).click();
      await page.waitForURL(/groups/); await page.waitForTimeout(900); await shot(page, `${p}18-group-empty`);
      const c = page.getByPlaceholder("Message Launch Room");
      await c.fill("@all Reply with your own name."); await c.press("Enter"); await page.waitForTimeout(5000);
      await shot(page, `${p}19-group`);
    });
    await soft("palette", async () => {
      await page.keyboard.press("Control+k"); await page.waitForTimeout(400); await shot(page, `${p}20-room-palette`);
      await page.goto("/app"); await page.getByPlaceholder(/Message/).waitFor(); await page.waitForTimeout(800);
      await page.keyboard.press("Control+k"); await page.waitForTimeout(500); await shot(page, `${p}21-palette`);
      await page.keyboard.type("of"); await page.keyboard.press("Enter"); await page.waitForTimeout(900); await shot(page, `${p}22-office-from-palette`); await escapeAll(page);
      const c = page.getByPlaceholder(/Message/); await c.fill("First line of a longer request\n\n- keep the line breaks\n- keep this draft\n- and grow with the text"); await page.waitForTimeout(500);
      await shot(page, `${p}23-draft`); await page.reload(); await page.getByPlaceholder(/Message/).waitFor(); await page.waitForTimeout(600);
      console.log("@@SAY draft kept " + (await page.getByPlaceholder(/Message/).inputValue()).includes("keep this draft"));
      await page.getByPlaceholder(/Message/).fill("");
    });
    await soft("routine", async () => {
      await page.getByTitle("Agent computer").click(); await page.getByText("+ New routine").click(); await page.waitForTimeout(500); await shot(page, `${p}24-routine`); await page.locator("button:has-text('✕')").first().click();
      const b = page.getByRole("button", { name: "Open chats" }); if (await b.isVisible().catch(() => false)) await b.click();
      await page.getByTitle("New bot").click(); await page.waitForTimeout(500); await shot(page, `${p}25-new-bot`); await page.getByRole("button", { name: "Close new bot" }).click();
    });
    await ctx.close();
  });
}
test("@tour speed", async ({ browser }) => {
  test.setTimeout(120_000);
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  await signup(page, `speed-${Date.now()}@rakazo.test`);
  await page.getByRole("button", { name: "Skip for now" }).click();
  await page.locator("label:has-text('Name') input").fill("Chief");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByText("A bit of everything", { exact: true }).click();
  await page.getByText("Clear and tight", { exact: true }).click();
  await page.getByRole("button", { name: /^Open / }).click();
  await page.waitForURL(/\/app\//);
  const url = page.url();
  // a thread with something in it, so "first message" can be timed too
  const c = page.getByPlaceholder("Message Chief"); await c.fill("speed marker message"); await c.press("Enter"); await page.waitForTimeout(3000);
  const { cpSync, rmSync, existsSync } = await import("node:fs");
  const root = process.cwd(); const dist = `${root}/dist`; const mine = "/tmp/dist-new"; cpSync(dist, mine, { recursive: true });
  const use = (which: string) => { rmSync(dist, { recursive: true, force: true }); cpSync(which === "new" ? mine : `${root}/../../lab-dist/main`, dist, { recursive: true }); };
  if (existsSync(`${root}/../../lab-dist/main`)) for (const [name, rate] of [["desktop", 1], ["phone-cpu-4x-fast4g", 4]] as const) {
    const data: Record<string, number[][]> = { main: [], new: [] };
    for (let i = 0; i < 9; i++) for (const which of i % 2 ? ["main", "new"] : ["new", "main"]) {
      use(which);
      const p = await ctx.newPage();
      const cdp = await ctx.newCDPSession(p);
      await cdp.send("Network.enable"); await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
      await p.route(/fonts\.g/, (r) => r.abort());
      if (rate > 1) { await cdp.send("Emulation.setCPUThrottlingRate", { rate }); await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 60, downloadThroughput: 1_100_000, uploadThroughput: 500_000 }); }
      await p.addInitScript(() => {
        const w = window as unknown as { t: Record<string, number> }; w.t = {};
        const look = () => { if (!w.t.box && document.querySelector('[placeholder="Message Chief"]')) w.t.box = performance.now(); if (!w.t.msg && document.body?.innerText.includes("speed marker")) { const m = [...document.querySelectorAll("main *")].some((e) => e.textContent === "speed marker message"); if (m) w.t.msg = performance.now(); } requestAnimationFrame(look); };
        requestAnimationFrame(look);
      });
      await p.goto(url, { waitUntil: "commit" });
      await p.waitForFunction(() => { const w = window as unknown as { t: Record<string, number> }; return w.t.box && w.t.msg; });
      const t = await p.evaluate(() => (window as unknown as { t: Record<string, number> }).t);
      const paint = await p.evaluate(() => performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? 0);
      data[which]!.push([paint, t.box!, t.msg!]); await p.close();
    }
    const med = (rows: number[][], k: number) => Math.round(rows.map((r) => r[k]!).sort((a, b) => a - b)[4]!);
    for (const which of ["main", "new"]) console.log(`@@SAY speed ${name} ${which}: first paint ${med(data[which]!, 0)} box ${med(data[which]!, 1)} messages ${med(data[which]!, 2)} ms`);
  }
  use("new");
  // requests made by an idle chat in 20 s
  const p = await ctx.newPage(); let n = 0; let bytes = 0;
  await p.goto(url); await p.getByPlaceholder("Message Chief").waitFor(); await p.waitForTimeout(1500);
  const cdp = await ctx.newCDPSession(p); await cdp.send("Network.enable"); cdp.on("Network.loadingFinished", (e) => { n++; bytes += e.encodedDataLength; });
  await p.waitForTimeout(20000); console.log(`@@SAY idle 20s requests ${n} bytes ${bytes}`);
  await ctx.close();
});
