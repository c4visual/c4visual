// Real OIDC identity, built SPA/CSP and keyboard/layout. DTO interception is explicit;
// server tests separately prove real worker/Git XOR evidence, authority and retention.
import type { ProposalDetail } from "@c4visual/api-contract";
import { interviewReviewFixture } from "./support/interview-review";
import { signIn } from "./support/oidc";
import { expect, test } from "./support/test";
import { t, tEn } from "./support/texts";

test.use({ storageState: { cookies: [], origins: [] } });
const ID = "00000000-0000-4000-8000-000000000010";
const PREFIX = `/api/v1/interviews/${ID}/proposal`;
for (const locale of ["de", "en"] as const)
  for (const theme of ["light", "dark"] as const)
    for (const narrow of [false, true]) {
      test(`interview review is scoped and read only (${locale},${theme},${narrow ? "narrow" : "desktop"})`, async ({
        page,
      }, info) => {
        const text = locale === "de" ? t : tEn;
        await page.addInitScript(
          ({ locale, theme }) => {
            localStorage.setItem("c4v.locale", locale);
            localStorage.setItem("c4v.theme", theme);
          },
          { locale, theme },
        );
        await page.emulateMedia({ colorScheme: theme });
        await page.setViewportSize({ width: narrow ? 390 : 1440, height: 900 });
        let denied = false;
        const calls: string[] = [];
        page.on("request", (request) => {
          const path = new URL(request.url()).pathname;
          if (path.startsWith("/api/v1/")) calls.push(path);
        });
        const proposal: ProposalDetail = {
          number: 10,
          ref: "proposal/10",
          title: "Interview Vertrieb",
          description: "Vorgeschlagener Ablauf aus dem Interview",
          status: "open",
          origin: "interview",
          target: "main",
          departments: ["org:vertrieb"],
          touchesCatalog: false,
          createdBy: { id: ID, displayName: "Anna Interview" },
          createdAt: "2026-11-09T00:00:00.000Z",
          updatedAt: "2026-11-09T00:00:00.000Z",
          head: "a".repeat(40),
          base: "b".repeat(40),
          stale: false,
          commentCount: 0,
          reviewState: "changes_requested",
          events: [],
        };
        await page.route("**/api/v1/proposals/10/interview", (route) =>
          denied
            ? route.fulfill({ status: 403, json: { code: "forbidden", message: "unavailable" } })
            : route.fulfill({ json: interviewReviewFixture() }),
        );
        await page.route(`**${PREFIX}**`, (route) =>
          denied
            ? route.fulfill({ status: 403, json: { code: "forbidden", message: "unavailable" } })
            : route.fulfill({
                json: new URL(route.request().url()).pathname.endsWith("/comments")
                  ? { comments: [] }
                  : proposal,
              }),
        );
        await signIn(page, "invitee", `/interviews/${ID}/proposal`);
        const review = page.getByRole("region", {
          name: text("proposals.interview.title"),
          exact: true,
        });
        await expect(review.getByText("Bestellung prüfen", { exact: true })).toBeVisible();
        await expect(
          review.getByText(text("interview.evidence.approximate"), { exact: true }),
        ).toBeVisible();
        await expect(
          review.getByText(text("interview.evidence.noApproximation"), { exact: true }),
        ).toHaveCount(0);
        await expect(review.getByText(/Nach Freigabe wiederholen <unverändert>/)).toBeVisible();
        expect(await review.textContent()).not.toContain("Choose");
        expect(await review.textContent()).not.toContain("review_refused");
        const freeText = review
          .locator("summary")
          .filter({ hasText: text("proposals.interview.freeText") });
        await freeText.focus();
        await page.keyboard.press("Enter");
        await expect(
          review.getByText("// Expliziter Freitext <script>never run</script>", { exact: true }),
        ).toBeVisible();
        expect(await review.locator("script").count()).toBe(0);
        const transcript = review
          .locator("summary")
          .filter({ hasText: text("proposals.interview.transcript") });
        await transcript.focus();
        await page.keyboard.press("Enter");
        await expect(review.getByText("Private Interview-Antwort", { exact: true })).toBeVisible();
        await expect(
          review.getByText(text("proposals.interview.incomplete"), { exact: true }),
        ).toBeVisible();
        await expect(
          page.getByRole("button", {
            name: text("proposals.review.files.openEditor"),
            exact: true,
          }),
        ).toHaveCount(0);
        await expect(page.getByRole("navigation")).toHaveCount(0);
        const geometry = await page.evaluate(() => ({
          overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
          dark: document.documentElement.classList.contains("dark"),
        }));
        expect(geometry.overflow).toBe(false);
        expect(geometry.dark).toBe(theme === "dark");
        await page.screenshot({
          path: info.outputPath(
            `interview-review-${locale}-${theme}-${narrow ? "narrow" : "desktop"}.png`,
          ),
          fullPage: true,
        });
        expect(
          calls.some(
            (path) =>
              path.startsWith("/api/v1/refs") ||
              path === "/api/v1/proposals/10" ||
              path === "/api/v1/proposals/10/review",
          ),
        ).toBe(false);
        denied = true;
        await page.reload();
        await expect(
          page.getByText(text("interview.participant.proposalUnavailable"), { exact: true }),
        ).toBeVisible();
        await expect(page.getByText("Private Interview-Antwort", { exact: true })).toHaveCount(0);
        await expect(page.getByRole("textbox")).toHaveCount(0);
      });
    }
