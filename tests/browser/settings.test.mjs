import assert from "node:assert/strict";
import test from "node:test";
import { useBrowser } from "./fixture.mjs";

const openPage = useBrowser();

test("discarding settings clears the error from the abandoned draft", async (t) => {
  const page = await openPage(t);
  await page.getByRole("navigation").getByRole("button", { name: "Impostazioni", exact: true }).click();
  const field = page.getByLabel("Codice colore bande Lato finestre");
  const original = await field.inputValue();
  await field.fill("#wrong");
  await page.getByRole("button", { name: "Salva impostazioni", exact: true }).click();
  const formError = page.locator(".settings-card form").getByRole("alert");
  await formError.waitFor();

  await page.getByRole("button", { name: "Scarta impostazioni", exact: true }).click();

  assert.equal(await field.inputValue(), original);
  await formError.waitFor({ state: "hidden" });
});
