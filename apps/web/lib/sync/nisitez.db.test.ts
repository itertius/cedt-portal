import { schema } from "@cedt-hub/db";
import { and, eq, inArray } from "@cedt-hub/db/orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildTools } from "../ai/tools";
import { getDashboard, markSeen } from "../dashboard";
import { getDb } from "../db";
import { saveTalentRequests } from "../ingest/talent";
import { nisitezData, saveNisitez } from "./nisitez";

const run = process.env.DATABASE_URL ? describe : describe.skip;

run("nisitez (database)", () => {
  const me = `nz-me-${Date.now()}`;
  const other = `nz-other-${Date.now()}`;
  const db = () => getDb();
  const form = (uuid: string, title: string, answered = false) => ({
    uuid,
    title,
    type: "แบบสอบถาม",
    sentAt: "4 พ.ย. 2569",
    answered,
  });
  const tasks = (userId: string) =>
    db()
      .select({
        sourceId: schema.task.sourceId,
        url: schema.task.url,
        dueAt: schema.task.dueAt,
        completedAt: schema.task.completedAt,
      })
      .from(schema.task)
      .where(and(eq(schema.task.userId, userId), eq(schema.task.source, "nisitez")))
      .orderBy(schema.task.sourceId);

  beforeAll(async () => {
    await db()
      .insert(schema.user)
      .values([
        { id: me, name: "Me", email: `${me}@mcv.invalid` },
        { id: other, name: "Other", email: `${other}@mcv.invalid` },
      ]);
  });
  afterAll(async () => {
    await db()
      .delete(schema.user)
      .where(inArray(schema.user.id, [me, other]));
    await db()
      .delete(schema.appState)
      .where(
        inArray(schema.appState.key, [
          `nisitez.links:${me}`,
          `seen:nisitez:${me}`,
          `talent.term:${me}`,
          `talent.term:${other}`,
        ]),
      );
  });

  it("the schema refuses extra fields (a regcode) and bad uuids", () => {
    const ok = { forms: [form("a-1", "T")] };
    expect(nisitezData.safeParse(ok).success).toBe(true);
    expect(
      nisitezData.safeParse({ forms: [{ ...form("a-1", "T"), regcode: "RC-1" }] }).success,
    ).toBe(false);
    expect(nisitezData.safeParse({ forms: [form("../portal", "T")] }).success).toBe(false);
    expect(nisitezData.safeParse({ forms: [], grades: [] }).success).toBe(false);
  });

  it("unanswered forms are open tasks, answered ones done; answering later completes, never deletes", async () => {
    expect(
      await saveNisitez(me, { forms: [form("f-1", "Survey"), form("f-2", "Contact", true)] }),
    ).toBe(2);
    let t = await tasks(me);
    expect(t).toHaveLength(2);
    expect(t[0]).toMatchObject({ sourceId: "f-1", dueAt: null, completedAt: null });
    expect(t[0]?.url).toBe("https://nisitez.siamcodex.com/portal/inbox/f-1");
    expect(t[1]?.completedAt).toBeInstanceOf(Date);
    const [row] = await db()
      .select({ sentOn: schema.nisitezForm.sentOn })
      .from(schema.nisitezForm)
      .where(and(eq(schema.nisitezForm.userId, me), eq(schema.nisitezForm.uuid, "f-1")));
    expect(row?.sentOn).toBe("2026-11-04");

    await saveNisitez(me, { forms: [form("f-1", "Survey", true), form("f-2", "Contact", true)] });
    t = await tasks(me);
    expect(t).toHaveLength(2);
    expect(t[0]?.completedAt).toBeInstanceOf(Date);
  });

  it("a form gone from the inbox is completed; a missing list changes nothing", async () => {
    await saveNisitez(me, { forms: [form("f-3", "New"), form("f-3", "New (dup)")] });
    expect((await tasks(me)).map((t) => t.sourceId)).toEqual(["f-1", "f-2", "f-3"]);
    await saveNisitez(me, { links: [] });
    expect((await tasks(me)).find((t) => t.sourceId === "f-3")?.completedAt).toBeNull();
    await saveNisitez(me, { forms: [] });
    expect((await tasks(me)).every((t) => t.completedAt)).toBe(true);
    // The gone form is kept as answered, so if a later snapshot lists it again it is not "new".
    const seen = () =>
      db()
        .select({ at: schema.nisitezForm.firstSeenAt, answered: schema.nisitezForm.answered })
        .from(schema.nisitezForm)
        .where(and(eq(schema.nisitezForm.userId, me), eq(schema.nisitezForm.uuid, "f-3")));
    const [gone] = await seen();
    expect(gone?.answered).toBe(true);
    await saveNisitez(me, { forms: [form("f-3", "New")] });
    expect((await seen())[0]?.at).toEqual(gone?.at);
    await saveNisitez(me, { forms: [] });
  });

  it("links: http(s) only, re-checked on read; banner shows unanswered forms new since seen", async () => {
    await saveNisitez(me, {
      forms: [form("f-4", "Fresh"), form("f-5", "Fresh answered", true)],
      links: [
        { title: "Reg Chula", url: "https://www.reg.chula.ac.th/", description: "ทะเบียน" },
        { title: "Bad", url: "javascript:alert(1)", description: "" },
      ],
    });
    let d = await getDashboard(me);
    expect(d.nisitez.links.map((l) => l.title)).toEqual(["Reg Chula"]);
    // A stored value that skipped the check is still cleaned on read.
    await db()
      .update(schema.appState)
      .set({ value: JSON.stringify([{ title: "X", url: "javascript:alert(1)", description: "" }]) })
      .where(eq(schema.appState.key, `nisitez.links:${me}`));
    expect((await getDashboard(me)).nisitez.links).toEqual([]);
    expect(d.nisitez.newForms.map((f) => f.uuid)).toEqual(["f-4"]);
    await markSeen(me, "nisitez", new Date(Date.now() + 1000));
    d = await getDashboard(me);
    expect(d.nisitez.newForms).toEqual([]);
    expect((await getDashboard(other)).nisitez).toEqual({ newForms: [], links: [] });
  });

  it("AI tools read only the closure user's data, whatever userId the model sends", async () => {
    await saveNisitez(other, { forms: [form("o-1", "Other user's form")] });
    const tools = buildTools(me, "00000000-0000-4000-8000-000000000001", []);
    const nisitez = tools.find((t) => t.name === "nisitez_forms");
    const out = String(await nisitez?.run({ userId: other } as never));
    expect(out).toContain("Fresh");
    expect(out).toContain("2026-11-04");
    expect(out).not.toContain("Other user's form");
    const talent = tools.find((t) => t.name === "talent_summary");
    expect(String(await talent?.run({ userId: other } as never))).toBe(
      "No Talent Journey data yet.",
    );
    // Talent: this term's done points (step 4) plus review and draft counts, for me only.
    const semester = { id: 77, year: 2026, sequence: 2 };
    const r = (id: number, step: number, score: number) => ({
      id,
      semesterId: 77,
      topic: `T${id}`,
      category: null,
      score,
      step,
      updatedAt: null,
    });
    await saveTalentRequests(me, {
      semester,
      requests: [r(1, 4, 1.1), r(2, 4, 2.2), r(3, 2, 9), r(4, 1, 9), r(5, 0, 50)],
    });
    await saveTalentRequests(other, { semester, requests: [r(1, 4, 999)] });
    expect(JSON.parse(String(await talent?.run({ userId: other } as never)))).toEqual({
      semester,
      points: 3.3,
      review: 1,
      draft: 1,
    });
  });
});
