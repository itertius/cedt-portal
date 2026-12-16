import { schema } from "@cedt-hub/db";
import { eq } from "@cedt-hub/db/orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { getDb } from "../db";
import { clearLoginAttempts, takeLoginAttempt } from "./cunet";

const run = process.env.DATABASE_URL ? describe : describe.skip;
const ID = "6900000000";
const UNINVITED = "6900000001";
const KEY = `cunet-attempts:${ID}`;

run("CUNET per-student-ID attempt limit (database)", () => {
  beforeEach(() => Promise.all([ID, UNINVITED].map(clearLoginAttempts)));
  afterAll(() => Promise.all([ID, UNINVITED].map(clearLoginAttempts)));

  it("allows 5 attempts in the window, then refuses", async () => {
    const results = [];
    for (let i = 0; i < 7; i++) results.push(await takeLoginAttempt(ID));
    expect(results).toEqual([true, true, true, true, true, false, false]);
  });

  it("starts a new window once the old one is over", async () => {
    for (let i = 0; i < 6; i++) await takeLoginAttempt(ID);
    await getDb()
      .update(schema.appState)
      .set({ updatedAt: new Date(Date.now() - 16 * 60_000) })
      .where(eq(schema.appState.key, KEY));
    expect(await takeLoginAttempt(ID)).toBe(true);
  });

  it("a successful login clears the count", async () => {
    for (let i = 0; i < 6; i++) await takeLoginAttempt(ID);
    await clearLoginAttempts(ID);
    expect(await takeLoginAttempt(ID)).toBe(true);
  });

  it("counts any ID, invited or not, so the limit reveals nothing", async () => {
    const results = [];
    for (let i = 0; i < 6; i++) results.push(await takeLoginAttempt(UNINVITED));
    expect(results.at(-1)).toBe(false);
  });
});
