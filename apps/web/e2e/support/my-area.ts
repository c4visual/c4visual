import { expect, type Page } from "@playwright/test";
import { t } from "./texts";

/**
 * Waits until „Zu erledigen“ on „Mein Bereich“ has its complete answer. It stands above the cards and takes more room with its list than with its loading
 * line, so whoever measures places or takes a picture of the page waits for this first (#880). `tr`: the texts of the language the page is in.
 */
export async function waitingAnswered(page: Page, tr = t) {
  const panel = page.getByRole("region", { name: tr("waiting.title"), exact: true });
  // The number beside the title comes with the answer.
  await expect(panel.getByRole("heading", { level: 2 })).toHaveText(/· \d+$/);
  await expect(panel.getByText(tr("waiting.checking"), { exact: true })).toHaveCount(0);
}
