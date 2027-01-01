import { expect, type Page, test } from "@playwright/test";

test("a phone can switch chats, keeps each bot's draft, and never scrolls sideways", async ({
  page,
}) => {
  await signup(page, `phone-${Date.now()}@rakazo.test`, "password12", "Phone User");
  await completeOnboarding(page, ["A bit of everything", "Clear and tight"]);
  await createBot(page, "Randy", "Research specialist");
  await createBot(page, "Susie", "Builder specialist");

  await page.setViewportSize({ width: 390, height: 844 });
  const draft = "First line\n\n- keep the line breaks";
  await page.getByPlaceholder("Message Susie").fill(draft);

  await page.getByRole("button", { name: "Open chats" }).click();
  await page.locator("aside").first().getByRole("button", { name: /Randy/ }).click();
  await expect(page.getByPlaceholder("Message Randy")).toHaveValue("");

  await page.getByRole("button", { name: "Open chats" }).click();
  await page.locator("aside").first().getByRole("button", { name: /Susie/ }).click();
  await expect(page.getByPlaceholder("Message Susie")).toHaveValue(draft);
  await page.reload();
  await expect(page.getByPlaceholder("Message Susie")).toHaveValue(draft);

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test("the quick switcher opens another chat from the keyboard", async ({ page }) => {
  await signup(page, `switcher-${Date.now()}@rakazo.test`, "password12", "Switcher");
  await completeOnboarding(page, ["A bit of everything", "Clear and tight"]);
  await createBot(page, "Randy", "Research specialist");
  await createBot(page, "Susie", "Builder specialist");

  await page.keyboard.press("ControlOrMeta+k");
  await page.getByPlaceholder("Jump to a chat, room or tool").fill("Randy");
  await page.keyboard.press("Enter");
  await expect(page.getByPlaceholder("Message Randy")).toBeVisible();
});

test("a message that fails to send returns to the chat it was written in", async ({ page }) => {
  await signup(page, `unsent-${Date.now()}@rakazo.test`, "password12", "Unsent");
  await completeOnboarding(page, ["A bit of everything", "Clear and tight"]);
  await createBot(page, "Randy", "Research specialist");
  await createBot(page, "Susie", "Builder specialist");

  let fail = () => {};
  const held = new Promise<void>((resolve) => {
    fail = resolve;
  });
  await page.route(/\/threads\/send/, async (route) => {
    await held;
    await route.abort();
  });
  await page.getByPlaceholder("Message Susie").fill("for Susie only");
  await page.keyboard.press("Enter");
  const sidebar = page.locator("aside").first();
  await sidebar.getByRole("button", { name: /Randy/ }).click();
  await expect(page.getByPlaceholder("Message Randy")).toBeVisible();
  const failed = page.waitForEvent("requestfailed", (request) =>
    request.url().includes("/threads/send"),
  );
  fail();
  await failed;

  await expect(page.getByPlaceholder("Message Randy")).toHaveValue("");
  await sidebar.getByRole("button", { name: /Susie/ }).click();
  await expect(page.getByPlaceholder("Message Susie")).toHaveValue("for Susie only");
});

test("a failed answer offers paid backups, and only a press turns them on", async ({ page }) => {
  await signup(page, `offer-${Date.now()}@rakazo.test`, "password12", "Offer");
  await completeOnboarding(page, ["A bit of everything", "Clear and tight"]);
  await createBot(page, "Randy", "Research specialist");

  // The test runtime never fails, so its answer is shown as the failure the server would write.
  const failure =
    "I hit a problem: openrouter/model has reached its usage limit. You also connected Venice. " +
    "Turn on backup models to let a bot finish there. It uses that provider's credit.";
  await page.route(/\/threads\/get/, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    for (const message of body.json?.messages ?? []) {
      if (message.role === "bot") message.blocks = [{ kind: "text", text: failure }];
    }
    await route.fulfill({ response, json: body });
  });
  await page.getByPlaceholder("Message Randy").fill("say hello");
  await page.keyboard.press("Enter");

  const offer = page.getByRole("button", { name: "Turn on backups and try again" });
  await expect(offer).toBeVisible({ timeout: 30_000 });
  const saved = page.waitForRequest((request) => request.url().includes("/capabilities/install"));
  const sentAgain = page.waitForRequest((request) => request.url().includes("/threads/send"));
  await offer.click();
  expect((await saved).postData()).toContain('"enabled":true');
  expect((await sentAgain).postData()).toContain("say hello");
});

test("the backup model choice is saved", async ({ page }) => {
  await signup(page, `backup-${Date.now()}@rakazo.test`, "password12", "Backup");
  await completeOnboarding(page, ["A bit of everything", "Clear and tight"]);

  await page.getByRole("button", { name: "Models" }).click();
  const toggle = page.getByRole("checkbox", { name: "Use backup models" });
  await expect(toggle).not.toBeChecked();
  const saved = page.waitForResponse((response) =>
    response.url().includes("/capabilities/install"),
  );
  await toggle.click();
  await saved;
  await expect(toggle).toBeChecked();
  await page.reload();
  await page.getByRole("button", { name: "Models" }).click();
  await expect(page.getByRole("checkbox", { name: "Use backup models" })).toBeChecked();
});

async function createBot(page: Page, name: string, title: string) {
  await page.getByTitle("New bot").click();
  await page.getByPlaceholder("Name this bot").fill(name);
  await page.getByPlaceholder("Describe what this bot does").fill(title);
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page.getByPlaceholder(`Message ${name}`)).toBeVisible();
}

async function completeOnboarding(page: Page, answers: string[]) {
  await page.waitForURL(/\/(onboarding|app)/, { timeout: 20_000 });
  const heading = page.getByRole("heading", { name: /Connect a model|Create your first bot/ });
  const chief = page.getByText("Chief").first();
  await heading.or(chief).waitFor({ timeout: 20_000 });
  if ((await chief.isVisible().catch(() => false)) && page.url().includes("/app")) return;
  if (
    await page
      .getByRole("heading", { name: "Connect a model" })
      .isVisible()
      .catch(() => false)
  ) {
    await page.getByRole("button", { name: "Skip for now" }).click();
  }
  if (
    await page
      .getByRole("heading", { name: "Create your first bot" })
      .isVisible()
      .catch(() => false)
  ) {
    await page.locator("label:has-text('Name') input").fill("Chief");
    await page.getByRole("button", { name: "Continue" }).click();
    for (const answer of answers) await page.getByText(answer, { exact: true }).click();
    await page.getByRole("button", { name: "Open FlowBots" }).click();
  }
  await page.waitForURL(/\/app/);
  await expect(page.getByText("Chief").first()).toBeVisible();
}

async function signup(page: Page, email: string, password: string, name: string) {
  await page.goto("/sign-up");
  await page.getByPlaceholder("Your name").fill(name);
  await page.getByPlaceholder("Your email address").fill(email);
  await page.getByPlaceholder("Password").fill(password);
  await page.getByRole("button", { name: "Create account" }).click();
}
