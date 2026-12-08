import { expect, test } from "@playwright/test";
import { addMember, fitsWidth, freshDatabase, signInAs, testUrl } from "../helpers/e2e";

/** AT-22 on a phone: the Chairman opens a vote, three members vote, the Chairman sees who voted what. */

test.skip(!testUrl, "needs TEST_DATABASE_URL");

test("open a vote, members vote once, counts stay hidden until it ends", async ({ page }) => {
  await freshDatabase();
  const chairman = await addMember("Olive Chairman", "chairman");
  const asha = await addMember("Asha Verma");
  const ben = await addMember("Ben Dsouza");
  await addMember("Cara Shah");
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);

  await signInAs(page, asha);
  await page.goto("/votes");
  await expect(page.getByTestId("vote-new")).toHaveCount(0);

  await signInAs(page, chairman);
  await page.goto("/votes");
  await page.getByTestId("vote-new").click();
  await page.getByLabel("What is being decided?").fill("Buy a hall");
  await page.getByLabel("Details").fill("Should the group buy a hall?");
  await page.getByLabel("Last day to vote").fill(tomorrow);
  await page.getByRole("button", { name: "Open the vote" }).click();
  await expect(page.getByTestId("proposal")).toContainText("Buy a hall");
  expect(await fitsWidth(page)).toBe(true);

  await signInAs(page, asha);
  await page.goto("/votes");
  await page.getByTestId("proposal").click();
  await expect(page.getByTestId("turnout")).toContainText("0 of 4 have voted");
  await page.getByTestId("vote-yes").click();
  await expect(page.getByTestId("my-vote")).toContainText("You voted: Yes");
  await expect(page.getByTestId("vote-yes")).toHaveCount(0);
  await expect(page.getByTestId("counts")).toHaveCount(0);
  await expect(page.getByTestId("voters")).toHaveCount(0);
  expect(await fitsWidth(page)).toBe(true);

  await signInAs(page, ben);
  await page.goto("/votes");
  await page.getByTestId("proposal").click();
  await page.getByTestId("vote-no").click();
  await expect(page.getByTestId("my-vote")).toContainText("You voted: No");

  await signInAs(page, chairman);
  await page.goto("/votes");
  await page.getByTestId("proposal").click();
  await expect(page.getByTestId("turnout")).toContainText("2 of 4 have voted");
  await expect(page.getByTestId("counts")).toContainText("Yes: 1 · No: 1");
  await expect(page.getByTestId("voters")).toContainText("Asha Verma");
  expect(await fitsWidth(page)).toBe(true);
});
