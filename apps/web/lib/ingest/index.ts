import "server-only";
import type { schema } from "@cedt-hub/db";
import { z } from "zod";
import { verifyExtensionToken } from "../extension/tokens";
import { acquireIngestSlot, freeIngestSlot, getSyncState, releaseLock } from "../sync/lock";
import { countNisitez, listNisitezForms, nisitezData, saveNisitez } from "../sync/nisitez";

type Source = (typeof schema.sourceEnum.enumValues)[number];

/** Per-connector body cap. The extension sends normalized rows, never pages. */
export const INGEST_MAX_BYTES = 256 * 1024;
/** One accepted ingest per user and connector per minute. */
export const INGEST_MIN_GAP_MS = 60_000;
/** sync_state.lastError when the extension reported the user logged out of the platform. */
export const LOGGED_OUT = "logged-out";

export interface Ingester<T = unknown> {
  source: Source;
  /** Strict schema of the platform data. Without one the connector can only report logged out. */
  data?: z.ZodType<T>;
  /** Store the normalized snapshot; returns how many items the user now has from it. */
  save?: (userId: string, data: T) => Promise<number>;
  /** How many items the user has from this platform (popup, logged-out reports). */
  count?: (userId: string) => Promise<number>;
  /** The user's stored data for the assistant's read-only tool (talent_summary, nisitez_forms). */
  summary?: (userId: string) => Promise<unknown>;
}

export const defineIngester = <T>(i: Ingester<T>) => i as Ingester;

/**
 * Platforms the extension reads in the browser. Each one's collector lives in
 * apps/extension/collectors/ and posts `{loggedIn: false}` or `{loggedIn: true, data}` here.
 */
export const INGESTERS: Record<string, Ingester> = {
  talent: defineIngester({ source: "talent" }),
  nisitez: defineIngester({
    source: "nisitez",
    data: nisitezData,
    save: saveNisitez,
    count: countNisitez,
    summary: listNisitezForms,
  }),
};

const json = (body: unknown, status = 200) => Response.json(body, { status });

/** Read at most `max` bytes of the body; null if it is longer (nothing more is buffered). */
async function readCapped(request: Request, max: number): Promise<string | null> {
  const reader = request.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/**
 * POST /api/ingest/:connector from the paired extension. Order matters: token, connector,
 * throttle, then size and schema, so a throttled or oversized body is never parsed.
 */
export async function handleIngest(
  request: Request,
  connector: string,
  ingesters: Record<string, Ingester> = INGESTERS,
) {
  const token = await verifyExtensionToken(request.headers.get("authorization"));
  if (!token) return json({ error: "invalid-token" }, 401);
  const ing = Object.hasOwn(ingesters, connector) ? ingesters[connector] : undefined;
  if (!ing) return json({ error: "unknown-connector" }, 404);
  const { userId } = token;
  if (!(await acquireIngestSlot(userId, ing.source, INGEST_MIN_GAP_MS)))
    return json({ error: "too-many-requests" }, 429);

  const reject = async (error: string, status: number) => {
    await freeIngestSlot(userId, ing.source);
    return json({ error }, status);
  };
  if (Number(request.headers.get("content-length") ?? 0) > INGEST_MAX_BYTES)
    return reject("too-large", 413);
  const text = await readCapped(request, INGEST_MAX_BYTES);
  if (text === null) return reject("too-large", 413);
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return reject("bad-request", 400);
  }
  const envelope = z.union([
    z.strictObject({ loggedIn: z.literal(false) }),
    z.strictObject({ loggedIn: z.literal(true), data: ing.data ?? z.never() }),
  ]);
  const parsed = envelope.safeParse(raw);
  if (!parsed.success) return reject("bad-request", 400);

  try {
    if (!parsed.data.loggedIn || !ing.save) {
      // Logged out: keep every stored row; the popup asks the user to log in.
      await releaseLock(userId, ing.source, LOGGED_OUT);
      return json({ status: "logged-out", items: (await ing.count?.(userId)) ?? 0 });
    }
    const items = await ing.save(userId, parsed.data.data);
    await releaseLock(userId, ing.source, null);
    return json({ status: "ok", items });
  } catch (err) {
    await releaseLock(userId, ing.source, err instanceof Error ? err.message : String(err));
    return json({ error: "ingest-failed" }, 500);
  }
}

/** Per-connector state for the extension popup. */
export async function ingestStatus(userId: string, ingesters = INGESTERS) {
  return Object.fromEntries(
    await Promise.all(
      Object.entries(ingesters).map(async ([id, ing]) => {
        const [state, items] = await Promise.all([
          getSyncState(userId, ing.source),
          ing.count?.(userId) ?? 0,
        ]);
        return [
          id,
          {
            lastSyncedAt: state?.lastSyncedAt ?? null,
            items,
            loggedOut: state?.lastError === LOGGED_OUT,
          },
        ] as const;
      }),
    ),
  );
}
