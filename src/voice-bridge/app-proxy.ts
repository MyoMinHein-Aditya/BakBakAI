import { request as httpRequest, type IncomingMessage, type ServerResponse } from "node:http";

/**
 * Paths the bridge forwards to the Next app. Only Plivo's own callbacks: the answer XML and the
 * hangup webhook. Everything else stays closed, so a tunnel in front of the bridge does not expose
 * the rest of the app (admin, auth, campaigns).
 */
const PROXIED_PREFIXES = ["/api/voice/plivo/", "/api/v1/webhooks/plivo/"];

export function isProxiedPath(pathname: string): boolean {
  return PROXIED_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

/**
 * Forwards one request to the app origin and streams the response back. Returns false when the
 * path is not one the app should serve, so the caller can answer 404 itself.
 */
export function proxyToApp(
  origin: string,
  request: IncomingMessage,
  response: ServerResponse,
  pathname: string
): boolean {
  if (!isProxiedPath(pathname)) return false;

  const target = new URL(request.url ?? pathname, origin);
  const upstream = httpRequest(
    {
      protocol: target.protocol,
      hostname: target.hostname,
      port: target.port,
      method: request.method,
      path: `${target.pathname}${target.search}`,
      headers: { ...request.headers, host: target.host },
    },
    (upstreamResponse) => {
      response.writeHead(upstreamResponse.statusCode ?? 502, upstreamResponse.headers);
      upstreamResponse.pipe(response);
    }
  );
  upstream.on("error", () => {
    if (!response.headersSent) response.writeHead(502, { "Content-Type": "text/plain" });
    response.end("app unavailable");
  });
  request.pipe(upstream);
  return true;
}
