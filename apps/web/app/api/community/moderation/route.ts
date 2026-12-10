import { notFound } from "@/lib/community/access";
import { handle } from "@/lib/community/http";
import { moderate, setBan } from "@/lib/community/moderation";

export const dynamic = "force-dynamic";

/**
 * Moderators only (404 for everyone else):
 * { action: "restore" | "hide" | "delete", targetType, targetId }
 * { action: "ban" | "unban", targetType, targetId } or { action: "unban", name }
 */
export async function POST(request: Request) {
  return handle(request, (viewer, body) => {
    if (!viewer.moderator) return Promise.resolve(notFound());
    if (body.action === "ban" || body.action === "unban") {
      return setBan(viewer, body, body.action === "ban");
    }
    return moderate(viewer, body);
  });
}
