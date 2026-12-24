import { timingSafeEqual } from "node:crypto";
import { getServerEnv } from "@/config/env";
import { sweepOverdueCalls } from "@/voice-bridge/runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Hangs up calls past their stored deadline. Call it every minute (Vercel Cron or any pinger). */
export async function GET(request: Request): Promise<Response> {
  const secret = getServerEnv().EXOTEL_WEBHOOK_SECRET;
  const url = new URL(request.url);
  const provided =
    url.searchParams.get("token") ??
    request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ??
    "";
  const a = Buffer.from(secret ?? "");
  const b = Buffer.from(provided);
  if (!secret || a.length !== b.length || !timingSafeEqual(a, b)) {
    return new Response("Unauthorized", { status: 401 });
  }
  const handled = await sweepOverdueCalls();
  return Response.json({ ok: true, hungUp: handled });
}
