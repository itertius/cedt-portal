import { schema } from "@cedt-hub/db";
import { eq, inArray } from "@cedt-hub/db/orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { getDb } from "../db";
import { confirmAction, dismissAction, proposeAction } from "./actions";
import { briefingUserIds, generateBriefing } from "./briefing";
import { buildTools } from "./tools";
import { overCap } from "./usage";

const run = process.env.DATABASE_URL ? describe : describe.skip;

run("assistant actions and usage (database)", () => {
  const me = `ai-me-${Date.now()}`;
  const other = `ai-other-${Date.now()}`;
  const turn = "00000000-0000-4000-8000-000000000001";
  const db = () => getDb();

  beforeAll(async () => {
    await db()
      .insert(schema.user)
      .values([
        // Verified, like a Google or CUNET login: AI gates match only verified emails.
        { id: me, name: "Me", email: `${me}@example.com`, emailVerified: true },
        { id: other, name: "Other", email: `${other}@mcv.invalid` },
      ]);
  });
  afterAll(async () => {
    await db()
      .delete(schema.user)
      .where(inArray(schema.user.id, [me, other]));
  });

  it("only the owner can confirm, and only once", async () => {
    const id = await proposeAction(me, turn, "event", {
      title: "HW3 study",
      date: "2026-12-14",
      start: "19:00",
      end: "21:00",
    });
    expect(await confirmAction(other, id)).toEqual({ ok: false });
    expect(await dismissAction(other, id)).toBe(false);

    const first = await confirmAction(me, id);
    expect(first).toMatchObject({ ok: true, kind: "event" });
    expect(await confirmAction(me, id)).toEqual({ ok: false });
    expect(await dismissAction(me, id)).toBe(false);

    const events = await db().select().from(schema.event).where(eq(schema.event.userId, me));
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ title: "HW3 study", source: "hub" });
    const [action] = await db().select().from(schema.aiAction).where(eq(schema.aiAction.id, id));
    expect(action).toMatchObject({ status: "done", resultId: events[0]?.id });
  });

  it("parallel confirms create one event", async () => {
    const id = await proposeAction(me, turn, "event", {
      title: "Race",
      date: "2026-12-15",
      allDay: true,
    });
    const results = await Promise.all([confirmAction(me, id), confirmAction(me, id)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    const races = await db().select().from(schema.event).where(eq(schema.event.title, "Race"));
    expect(races).toHaveLength(1);
  });

  it("a confirmed task is a hub task; a dismissed action creates nothing", async () => {
    const t = await proposeAction(me, turn, "task", { title: "Read ch.4", dueDate: "2026-12-16" });
    expect(await confirmAction(me, t)).toMatchObject({ ok: true, kind: "task" });
    const [task] = await db().select().from(schema.task).where(eq(schema.task.userId, me));
    expect(task).toMatchObject({ title: "Read ch.4", source: "hub" });

    const d = await proposeAction(me, turn, "task", { title: "Nope", dueDate: "2026-12-16" });
    expect(await dismissAction(me, d)).toBe(true);
    expect(await confirmAction(me, d)).toEqual({ ok: false });
    const tasks = await db().select().from(schema.task).where(eq(schema.task.userId, me));
    expect(tasks).toHaveLength(1);
  });

  it("tools read only the closure user's data", async () => {
    await db()
      .insert(schema.note)
      .values([
        { userId: me, title: "แคลคูลัส", body: "การอินทิเกรตแบบแยกส่วน" },
        { userId: other, title: "secret", body: "การอินทิเกรต other" },
      ]);
    const search = buildTools(me, turn, []).find((t) => t.name === "search_notes");
    const out = String(await search?.run({ query: "อินทิเกรต" } as never));
    expect(out).toContain("การอินทิเกรตแบบแยกส่วน");
    expect(out).not.toContain("other");
  });

  it("list_tasks ignores a userId the model injects", async () => {
    await db()
      .insert(schema.task)
      .values([
        {
          userId: me,
          source: "hub",
          sourceId: `${me}-t`,
          title: "mine HW",
          dueAt: new Date(Date.now() + 86_400_000),
        },
        {
          userId: other,
          source: "hub",
          sourceId: `${other}-t`,
          title: "theirs HW",
          dueAt: new Date(Date.now() + 86_400_000),
        },
      ]);
    const list = buildTools(me, turn, []).find((t) => t.name === "list_tasks");
    const out = String(await list?.run({ userId: other } as never));
    expect(out).toContain("mine HW");
    expect(out).not.toContain("theirs HW");
  });

  it("a second turn while one is in flight is refused, not interleaved", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "test");
    vi.stubEnv("AI_ALLOWED_EMAILS", `${me}@example.com`);
    vi.resetModules();
    try {
      const { runChat } = await import("./chat");
      // Another tab holds the lock; runChat must return before any API call or history read.
      await db()
        .insert(schema.appState)
        .values({ key: `ai-turn:${me}`, value: "1" });
      expect(await runChat(me, "hi")).toEqual({ status: "busy" });
    } finally {
      await db()
        .delete(schema.appState)
        .where(eq(schema.appState.key, `ai-turn:${me}`));
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });

  it("AI_ALLOWED_EMAILS fails closed: empty or unverified means no AI and no model call", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "test");
    vi.resetModules();
    const { anthropic } = await import("./client");
    const create = vi.spyOn(anthropic().beta.messages, "create");
    const toolRunner = vi.spyOn(anthropic().beta.messages, "toolRunner");
    try {
      const { runChat } = await import("./chat");
      await db()
        .insert(schema.aiMessage)
        .values({ userId: me, role: "user", content: [{ type: "text", text: "hi" }] });
      for (const allowed of ["", `${other}@mcv.invalid, @example.org`]) {
        vi.stubEnv("AI_ALLOWED_EMAILS", allowed);
        expect(await runChat(me, "hi")).toEqual({ status: "disabled" });
        expect(await runChat(other, "hi")).toEqual({ status: "disabled" });
        expect(await briefingUserIds()).not.toContain(me);
      }
      // `other` is listed but its (MCV) email is unverified: still refused.
      vi.stubEnv("AI_ALLOWED_EMAILS", `${other}@mcv.invalid`);
      expect(await runChat(other, "hi")).toEqual({ status: "disabled" });
      vi.stubEnv("AI_ALLOWED_EMAILS", `${me}@example.com`);
      expect(await briefingUserIds()).toContain(me);
      expect(create).not.toHaveBeenCalled();
      expect(toolRunner).not.toHaveBeenCalled();
    } finally {
      await db().delete(schema.aiMessage).where(eq(schema.aiMessage.userId, me));
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });

  it("over the cap: overCap is true and the briefing skips before any API call", async () => {
    await db()
      .insert(schema.aiUsage)
      .values({ userId: other, kind: "chat", model: "claude-opus-5-5", costMicros: 999_000_000 });
    expect(await overCap(other)).toBe(true);
    expect(await overCap(me)).toBe(false);
    expect(await generateBriefing(other)).toBe("skipped");
  });
});
