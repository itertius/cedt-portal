import "server-only";
import { redirect } from "next/navigation";
import { getProfile } from "./access";
import { currentViewer } from "./http";

/** Every /community page: logged in, and joined (name + rules), or off to the welcome page. */
export async function requireMember() {
  const viewer = await currentViewer();
  if (!viewer) redirect("/login");
  const profile = await getProfile(viewer.userId);
  if (!profile) redirect("/community/welcome");
  return { viewer, profile };
}
