import assert from "node:assert/strict";
import test from "node:test";
import { restaurantConfig } from "../../src/restaurant.config.ts";
import { useBrowser } from "./fixture.mjs";

const openPage = useBrowser();

test("a worker failure is reported and the operator can retry the proposal", async (t) => {
  const page = await openPage(t, {
    initScript: () => {
      let failNext = true;
      window.Worker = class extends Worker {
        postMessage(...args) {
          if (failNext) {
            failNext = false;
            queueMicrotask(() => this.dispatchEvent(new Event("error")));
          } else {
            super.postMessage(...args);
          }
        }
      };
    },
  });
  const optimize = page.getByRole("button", { name: "Ottimizza sala" });
  const archive = () => page.evaluate((key) => localStorage.getItem(key), restaurantConfig.storageKey);
  const before = await archive();
  assert.ok(before);
  await optimize.click();
  await page.getByText("Calcolo interrotto.", { exact: false }).waitFor();
  assert.equal(await archive(), before);
  await optimize.click();
  await page.locator(".proposal-panel").waitFor();
});

// The audited labels have opaque foregrounds and solid backgrounds.
async function checkContrast(page, selector) {
  const label = page.locator(selector).first();
  await label.waitFor();
  const { foreground, background } = await label.evaluate((element) => {
    for (let parent = element; parent; parent = parent.parentElement) {
      const background = getComputedStyle(parent).backgroundColor;
      if (background.startsWith("rgb("))
        return { foreground: getComputedStyle(element).color, background };
    }
    return { foreground: getComputedStyle(element).color, background: "rgb(255, 255, 255)" };
  });
  const luminance = (color) => {
    const channels = color.match(/\d+/g).map((n) => Number(n) / 255);
    const linear = channels.map((c) => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
  };
  const fg = luminance(foreground);
  const bg = luminance(background);
  const ratio = (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
  assert.ok(ratio >= 4.5, `${selector}: ${foreground} on ${background}, ${ratio.toFixed(2)}:1`);
}

test("the audited labels and actions meet 4.5:1 at mobile width", async (t) => {
  const page = await openPage(t, { viewport: { width: 390, height: 844 } });
  await checkContrast(page, ".time-title strong span");
  await checkContrast(page, ".plan-subhead .text-button");
  for (const [section, selector] of [
    ["Prenotazioni", ".time-track > span"],
    ["Squadra e zone", ".team-editor-row label > span"],
    ["Storico", ".archive-filters label > span"],
    ["Statistiche", ".archive-filters label > span"],
    ["Impostazioni", ".backup-card > p"],
  ]) {
    await page.getByRole("navigation").getByRole("button", { name: section, exact: true }).click();
    await checkContrast(page, selector);
  }
});
