import { expect, type Page, test } from "@playwright/test";

test("a bot can get a personality, be nudged into Buzz, and talk in the Lounge", async ({
  page,
}) => {
  await signup(page, `social-${Date.now()}@rakazo.test`, "password12", "Social User");
  await completeOnboarding(page, ["A bit of everything", "Clear and tight"]);

  await page.getByTitle("New bot").click();
  await expect(page.getByRole("button", { name: "No personality" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.getByPlaceholder("Name this bot").fill("Moss");
  await page.getByRole("button", { name: "Zen personality" }).click();
  await page.getByRole("slider", { name: "Humor" }).fill("60");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page.getByPlaceholder("Message Moss")).toBeVisible();

  await page.getByTitle("Agent computer").click();
  await page.getByTitle("Bot settings").click();
  await expect(page.getByRole("button", { name: "Zen personality" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.getByRole("slider", { name: "Humor" })).toHaveValue("60");
  await page.getByTitle("Close panel").click();

  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByRole("menuitem", { name: "brief", exact: true }).click();
  await expect(page.getByPlaceholder("Message Moss")).toHaveValue("/brief ");
  await page.getByPlaceholder("Message Moss").fill("");

  await page.getByRole("button", { name: "Nudge", exact: true }).click();
  await expect(page.locator("main").getByText(/^Moss: /)).toBeVisible();

  await page.getByRole("button", { name: "Buzz", exact: true }).click();
  await expect(page).toHaveURL(/\/buzz$/);
  await expect(page.getByRole("button", { name: /Moss.*nudge/ })).toBeVisible();
  await page.getByRole("button", { name: "Back to chats" }).click();

  await expect(page.getByPlaceholder(/^Message /)).toBeVisible();
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByPlaceholder("Jump to a chat, room or tool").fill("Lounge");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/lounge$/);
  await page.getByRole("button", { name: "Hot take court" }).click();
  await page.getByRole("button", { name: "Start the Lounge" }).click();
  const talk = page.getByRole("region", { name: "Hot take court" });
  await expect(talk.getByText("Moss on Hot take court.")).toBeVisible({ timeout: 30_000 });
  await expect(talk.getByText("Chief on Hot take court.")).toBeVisible();
});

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
