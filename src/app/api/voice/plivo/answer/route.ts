import { getServerEnv } from "@/config/env";
import { buildPlivoAnswerXml, PLIVO_MEDIA_PATH, plivoStreamToken } from "@/modules/telephony/plivo.adapter";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const REQUEST_UUID_PATTERN = /^[A-Za-z0-9-]{8,80}$/;

/** Plivo posts the RequestUUID of the call it placed (form body on POST, query on GET). */
async function requestUuidFrom(request: Request): Promise<string | null> {
  const url = new URL(request.url);
  if (request.method === "POST") {
    const form = new URLSearchParams(await request.text());
    return form.get("RequestUUID") ?? url.searchParams.get("RequestUUID");
  }
  return url.searchParams.get("RequestUUID");
}

/**
 * Plivo fetches this once the guest picks up. It returns XML that opens the audio stream to our
 * media route. The URL carries the call's RequestUUID and an HMAC of it, so the media route can
 * reject sockets that did not come from this answer.
 */
async function answer(request: Request): Promise<Response> {
  const env = getServerEnv();
  const xml = (body: string, status = 200) =>
    new Response(body, { status, headers: { "Content-Type": "application/xml; charset=utf-8" } });

  if (!env.PLIVO_AUTH_TOKEN) return xml("<Response><Hangup/></Response>", 503);
  const requestUuid = await requestUuidFrom(request);
  if (!requestUuid || !REQUEST_UUID_PATTERN.test(requestUuid)) {
    return xml("<Response><Hangup/></Response>", 400);
  }

  const wsUrl = new URL(env.NEXT_PUBLIC_APP_URL);
  wsUrl.protocol = wsUrl.protocol === "http:" ? "ws:" : "wss:";
  wsUrl.pathname = PLIVO_MEDIA_PATH;
  wsUrl.search = "";
  wsUrl.searchParams.set("request_uuid", requestUuid);
  wsUrl.searchParams.set("sig", plivoStreamToken(env.PLIVO_AUTH_TOKEN, requestUuid));
  return xml(buildPlivoAnswerXml(wsUrl.toString()));
}

export function POST(request: Request): Promise<Response> {
  return answer(request);
}

export function GET(request: Request): Promise<Response> {
  return answer(request);
}
