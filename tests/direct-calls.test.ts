import { NextRequest } from "next/server";
import { afterEach, describe, expect, it } from "vitest";
import { resetAuthProvider, setAuthProvider } from "@/modules/auth";
import {
  extractRsvpFromTranscript,
  mapRsvpToCustomerResult,
} from "@/modules/calls/direct-call.service";
import { POST as directCallRoute, GET as listDirectCallsRoute } from "@/app/api/v1/calls/direct/route";
import { POST as syncCallRoute } from "@/app/api/v1/calls/[callId]/sync/route";

import { GET as responsesRoute } from "@/app/api/v1/events/[eventId]/responses/route";

describe("Direct individual calling & RSVP extraction", () => {
  afterEach(() => {
    resetAuthProvider();
  });

  it("extracts Hindi and English RSVPs conservatively without guessing", () => {
    expect(extractRsvpFromTranscript("Guest: हाँ जी, मैं आ रहा हूँ।")).toBe("CONFIRMED");
    expect(extractRsvpFromTranscript("Guest: हाँ, आ सकते हैं")).toBe("CONFIRMED");
    expect(extractRsvpFromTranscript("Guest: Yes, I will come!")).toBe("CONFIRMED");
    expect(extractRsvpFromTranscript("Guest: सॉरी, मैं नहीं आ पाऊँगा।")).toBe("DECLINED");
    expect(extractRsvpFromTranscript("Guest: Sorry, cannot make it.")).toBe("DECLINED");
    expect(extractRsvpFromTranscript("Guest: बाद में बताऊँगा")).toBe("MAYBE");
    expect(extractRsvpFromTranscript("Guest: Maybe I will check later.")).toBe("MAYBE");
    expect(extractRsvpFromTranscript("Guest: अभी व्यस्त हूँ, बाद में कॉल करना।")).toBe("CALLBACK_REQUESTED");
    expect(extractRsvpFromTranscript("Guest: हेलो कौन बोल रहा है?")).toBe("UNCLEAR");
    expect(extractRsvpFromTranscript(null)).toBeNull();
    expect(extractRsvpFromTranscript("   ")).toBeNull();
    expect(extractRsvpFromTranscript(null, { rsvp: "maybe" })).toBe("MAYBE");
    expect(extractRsvpFromTranscript(null, { rsvp: "callback_requested" })).toBe("CALLBACK_REQUESTED");
    expect(extractRsvpFromTranscript(null, { attending: "yes" })).toBe("CONFIRMED");
    expect(mapRsvpToCustomerResult("CONFIRMED")).toBe("ATTENDING");
    expect(mapRsvpToCustomerResult("DECLINED")).toBe("NOT_ATTENDING");
    expect(mapRsvpToCustomerResult("PENDING")).toBe("PENDING");
    expect(mapRsvpToCustomerResult("MAYBE")).toBe("PENDING");
    expect(mapRsvpToCustomerResult("CALLBACK_REQUESTED")).toBe("PENDING");
    expect(mapRsvpToCustomerResult("UNCLEAR")).toBe("UNCLEAR");
    expect(mapRsvpToCustomerResult(null)).toBeNull();
  });

  it("rejects unauthenticated access to direct call, sync, and guest responses endpoints", async () => {
    setAuthProvider({ name: "test", authenticateRequest: async () => null });

    const respRes = await responsesRoute(
      new NextRequest("http://localhost:3000/api/v1/events/evt_1/responses"),
      { params: Promise.resolve({ eventId: "evt_1" }) }
    );
    expect(respRes.status).toBe(401);

    const getRes = await listDirectCallsRoute(
      new NextRequest("http://localhost:3000/api/v1/calls/direct?eventId=evt_1"),
      { params: Promise.resolve({}) }
    );
    expect(getRes.status).toBe(401);

    const postRes = await directCallRoute(
      new NextRequest("http://localhost:3000/api/v1/calls/direct", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ eventId: "evt_1", guestId: "g_1" }),
      }),
      { params: Promise.resolve({}) }
    );
    expect(postRes.status).toBe(401);

    const syncRes = await syncCallRoute(
      new NextRequest("http://localhost:3000/api/v1/calls/cj_1/sync", { method: "POST" }),
      { params: Promise.resolve({ callId: "cj_1" }) }
    );
    expect(syncRes.status).toBe(401);
  });
});
