import { test as setup } from "@playwright/test";
import { E2E } from "../support/env";
import { dbQuery, loginWithMcv } from "../support/helpers";

setup("log in as the mock MCV student", async ({ page }) => {
  await loginWithMcv(page);
  // AI_ALLOWED_EMAILS matches only verified emails (a Google or CUNET login). MCV emails never are,
  // so mark this student as if it had one: the AI specs run as this student.
  await dbQuery(`update "user" set email_verified = true where email = $1`, [E2E.aiStudentEmail]);
  await page.context().storageState({ path: E2E.storageState });
});
