import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isProxiedPath, proxyToApp } from "@/voice-bridge/app-proxy";

let app: Server;
let proxy: Server;
let appOrigin: string;
let proxyOrigin: string;

beforeAll(async () => {
  // Stands in for the Next app: echoes what it received so the test can check forwarding.
  app = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      response.writeHead(200, { "Content-Type": "application/xml" });
      response.end(JSON.stringify({ method: request.method, url: request.url, body }));
    });
  });
  await new Promise<void>((resolve) => app.listen(0, "127.0.0.1", resolve));
  appOrigin = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;

  proxy = createServer((request, response) => {
    const pathname = new URL(request.url ?? "/", "http://localhost").pathname;
    if (!proxyToApp(appOrigin, request, response, pathname)) response.writeHead(404).end();
  });
  await new Promise<void>((resolve) => proxy.listen(0, "127.0.0.1", resolve));
  proxyOrigin = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise((resolve) => proxy.close(resolve));
  await new Promise((resolve) => app.close(resolve));
});

describe("voice bridge app proxy", () => {
  it("forwards only Plivo's answer and webhook paths", () => {
    expect(isProxiedPath("/api/voice/plivo/answer")).toBe(true);
    expect(isProxiedPath("/api/v1/webhooks/plivo/hangup")).toBe(true);
    expect(isProxiedPath("/api/v1/auth/me")).toBe(false);
    expect(isProxiedPath("/api/voice/sweep")).toBe(false);
    expect(isProxiedPath("/")).toBe(false);
  });

  it("passes a POST form body and query through to the app", async () => {
    const response = await fetch(`${proxyOrigin}/api/voice/plivo/answer?request_uuid=abc12345&sig=x`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: "RequestUUID=abc12345",
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/xml");
    const echoed = (await response.json()) as { method: string; url: string; body: string };
    expect(echoed.method).toBe("POST");
    expect(echoed.url).toBe("/api/voice/plivo/answer?request_uuid=abc12345&sig=x");
    expect(echoed.body).toBe("RequestUUID=abc12345");
  });

  it("refuses paths outside the Plivo allowlist", async () => {
    const response = await fetch(`${proxyOrigin}/api/v1/auth/me`);
    expect(response.status).toBe(404);
  });
});
