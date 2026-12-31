// Read-only real-browser checks: intercept the nonsecret settings DTO, never contact a provider
// or mutate installation policy. The signed-in admin still comes from the ordinary E2E setup.
// The saved notice follows the PUT answer alone: the session reload behind it is held until the
// notice shows, so a slow `GET /api/v1/identity` on a busy server cannot fail the check.
// "Verbindung prüfen" is intercepted too: its answer and the last failure are drawn in the
// real browser, in both languages and colour schemes, without a request to the server's route.
import type {
  AiConnectionCheckRequest,
  AiConnectionCheckResponse,
  AiSettingsResponse,
  UpdateAiSettingsRequest,
} from "@c4visual/api-contract";
import type { Locator } from "@playwright/test";
import { expect, test } from "./support/test";
import { t, tEn } from "./support/texts";

function fixture(): AiSettingsResponse {
  const retention = {
    invitationExpiryDays: 17,
    activeInactivityDays: 8,
    pausedInactivityDays: 31,
    activeAbsoluteExpiryDays: 91,
    pausedAbsoluteExpiryDays: 92,
    cancelledCleanupDays: 21,
    expiredCleanupDays: 22,
    abandonedCleanupDays: 23,
    closedProposalTranscriptDays: 97,
  };
  return {
    settings: {
      enabled: true,
      model: "configured-test-model",
      effort: "high",
      maxOutputTokens: 2048,
      interviewTokenLimit: 43210,
      monthlyTokenLimit: 765432,
      reportTokenLimit: 200000,
      reportMonthlyTokenLimit: 500000,
      documentDraftsEnabled: false,
      processDraftsEnabled: false,
      draftTokenLimit: 300000,
      draftMonthlyTokenLimit: 10000000,
      retention,
    },
    keyConfigured: true,
    aiAvailable: true,
    availability: "available",
    usage: { month: "2026-11", consumedTokens: 12400, reservedTokens: 8000 },
    dataNotice: {
      version: "8",
      provider: "Anthropic",
      fields: ["answers", "department-excerpt", "catalog-summary", "pasted-notes"],
      retention,
    },
    lastFailure: { reason: "provider_unavailable", at: "2026-11-14T10:00:00.000Z" },
  };
}
async function box(panel: Locator) {
  const result = await panel.boundingBox();
  if (!result) throw new Error("Settings panel has no rendered box");
  return result;
}
for (const locale of ["de", "en"] as const) {
  const text = locale === "de" ? t : tEn;
  for (const colorScheme of ["light", "dark"] as const) {
    test(`AI settings preserve policy and support keyboard confirmation (${locale}, ${colorScheme})`, async ({
      page,
    }) => {
      const info = test.info();
      let dto = fixture();
      const original = structuredClone(dto.settings);
      const writes: UpdateAiSettingsRequest[] = [];
      await page.emulateMedia({ colorScheme });
      await page.route("**/api/v1/admin/ai", async (route) => {
        if (route.request().method() === "PUT") {
          const request = route.request().postDataJSON() as UpdateAiSettingsRequest;
          writes.push(request);
          const { seen: _, ...body } = request;
          dto = {
            ...dto,
            settings: body,
            aiAvailable: body.enabled,
            availability: body.enabled ? "available" : "disabled",
            dataNotice: { ...dto.dataNotice, retention: body.retention },
          };
        }
        await route.fulfill({ json: dto });
      });
      const checks: AiConnectionCheckRequest[] = [];
      await page.route("**/api/v1/admin/ai/check", async (route) => {
        checks.push(route.request().postDataJSON() as AiConnectionCheckRequest);
        const answer: AiConnectionCheckResponse = {
          outcome: "rate_limited",
          model: null,
          checkedAt: "2026-11-14T10:00:05.000Z",
        };
        await route.fulfill({ json: answer });
      });
      await page.addInitScript((locale) => localStorage.setItem("c4v.locale", locale), locale);
      await page.goto("/admin/ai-settings");
      await expect(
        page.getByRole("heading", { level: 1, name: text("admin.aiSettings.title") }),
      ).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute("lang", locale);
      if (colorScheme === "dark")
        await expect(page.locator("html")).toHaveClass(/(^|\s)dark(\s|$)/);
      const model = page.getByRole("textbox", { name: text("admin.aiSettings.fields.model") });
      await expect(model).toHaveValue(original.model);
      await expect(
        page.getByLabel(text("admin.aiSettings.fields.activeInactivityDays")),
      ).toHaveAttribute("readonly", "");
      await expect(model).toHaveCSS("min-height", "40px");
      const panel = (name: string) =>
        page
          .getByRole("heading", { level: 2, name, exact: true })
          .locator("xpath=ancestor::section[1]");
      const configuration = panel(text("admin.aiSettings.configuration"));
      const key = panel(text("admin.aiSettings.key"));
      const notice = panel(text("admin.aiSettings.dataNotice"));
      const retention = panel(text("admin.aiSettings.retention"));
      const usage = panel(text("admin.aiSettings.usage"));
      const deadlines = panel(text("admin.aiSettings.deadlines"));
      const configBox = await box(configuration);
      const keyBox = await box(key);
      expect(Math.abs(configBox.y - keyBox.y)).toBeLessThan(1);
      expect(keyBox.x).toBeGreaterThan(configBox.x + configBox.width);
      expect(Math.abs((await box(notice)).y - (await box(retention)).y)).toBeLessThan(1);
      expect((await box(usage)).width).toBeGreaterThan(configBox.width + keyBox.width);
      expect((await box(deadlines)).width).toBeGreaterThan(configBox.width + keyBox.width);
      // The check's secondary button beside the guide button, its answer as a neutral chip with
      // a sentence, and the last failure in the usage panel.
      const check = key.getByRole("button", {
        name: text("admin.aiSettings.check.action"),
        exact: true,
      });
      await expect(check).toHaveCSS("min-height", "40px");
      // The installed guide in the reader's language (ADR-0011): German has its own page.
      const guide = key.getByRole("link", { name: text("admin.aiSettings.guide"), exact: true });
      await expect(guide).toHaveAttribute(
        "href",
        locale === "de"
          ? "/help/de/operate/ai-assistant#einrichten"
          : "/help/operate/ai-assistant#set-it-up",
      );
      await expect(guide).not.toHaveAttribute("hreflang");
      await expect(guide).toHaveAttribute("target", "_blank");
      await expect(guide).toHaveAttribute("rel", "noopener noreferrer");
      expect(Math.abs((await box(check)).y - (await box(guide)).y)).toBeLessThan(1);
      await check.click();
      const answer = key.getByRole("status");
      await expect(answer).toContainText(text("admin.aiSettings.check.outcome.rate_limited.chip"));
      await expect(answer).toContainText(text("admin.aiSettings.check.outcome.rate_limited.text"));
      await expect(check).toBeEnabled();
      expect(checks).toEqual([{ model: original.model, effort: original.effort }]);
      await expect(usage.getByText(text("admin.aiSettings.lastFailure"))).toBeVisible();
      await expect(
        usage.getByText(text("admin.aiSettings.check.outcome.provider_unavailable.chip"), {
          exact: true,
        }),
      ).toBeVisible();
      await info.attach(`settings-${locale}-${colorScheme}-desktop`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: "image/png",
      });
      const enabled = page.getByRole("checkbox", { name: text("admin.aiSettings.enable") });
      await enabled.uncheck();
      const save = page.getByRole("button", { name: text("admin.aiSettings.save") });
      await expect(save).toHaveCSS("min-height", "40px");
      await save.click();
      const dialog = page.getByRole("dialog", { name: text("admin.aiSettings.disableTitle") });
      await expect(
        dialog.getByRole("button", { name: text("admin.aiSettings.back") }),
      ).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(
        dialog.getByRole("button", { name: text("admin.aiSettings.disable") }),
      ).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(
        dialog.getByRole("button", { name: text("admin.aiSettings.back") }),
      ).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(dialog).not.toBeVisible();
      await expect(save).toBeFocused();
      expect(writes).toEqual([]);
      let releaseIdentity = () => {};
      const identityHeld = new Promise<void>((resolve) => {
        releaseIdentity = resolve;
      });
      await page.route("**/api/v1/identity", async (route) => {
        await identityHeld;
        await route.continue();
      });
      await save.click();
      await dialog.getByRole("button", { name: text("admin.aiSettings.disable") }).click();
      await expect(page.getByText(text("admin.aiSettings.saved"), { exact: true })).toBeVisible();
      releaseIdentity();
      expect(writes).toEqual([{ ...original, enabled: false, seen: original }]);
      await expect(save).toBeFocused();
      expect(
        await page.locator("body").evaluate((body) => body.scrollWidth <= window.innerWidth),
      ).toBe(true);
      await page.setViewportSize({ width: 390, height: 844 });
      // The panels stack after the resize: measured once, they may not have settled
      // yet (the key 16 px off the configuration column). Each poll measures the
      // four panels together until the stacked layout holds.
      await expect
        .poll(async () => {
          const [narrowConfig, narrowKey, narrowNotice, narrowRetention] = await Promise.all([
            box(configuration),
            box(key),
            box(notice),
            box(retention),
          ]);
          return {
            keyInConfigurationColumn: Math.abs(narrowConfig.x - narrowKey.x) < 1,
            keyBelowConfiguration: narrowKey.y >= narrowConfig.y + narrowConfig.height,
            retentionBelowNotice: narrowRetention.y >= narrowNotice.y + narrowNotice.height,
            noSidewaysScroll: await page
              .locator("body")
              .evaluate((body) => body.scrollWidth <= window.innerWidth),
          };
        })
        .toEqual({
          keyInConfigurationColumn: true,
          keyBelowConfiguration: true,
          retentionBelowNotice: true,
          noSidewaysScroll: true,
        });
      await info.attach(`settings-${locale}-${colorScheme}-narrow`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: "image/png",
      });
    });
  }
}
