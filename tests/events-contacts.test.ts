import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetAuthProvider, setAuthProvider, type AuthActor } from "@/modules/auth";
import { normalizePhoneE164 } from "@/modules/guests";
import type { ApiResponse } from "@/shared/types/common";

interface MockEventRow {
  id: string;
  userId: string;
  title: string;
  eventType: string | null;
  description: string | null;
  venue: string | null;
  venueAddress: string | null;
  startsAt: Date;
  endsAt: Date | null;
  timezone: string;
  languageCode: string | null;
  scriptTemplate: string | null;
  status: "DRAFT" | "ACTIVE" | "COMPLETED" | "ARCHIVED";
  defaultVoiceProfileId: string | null;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

interface MockGuestRow {
  id: string;
  userId: string;
  eventId: string;
  name: string | null;
  phoneE164: string;
  preferredLanguage: string | null;
  isEligible: boolean;
  metadata: unknown;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

interface MockVoiceProfileRow {
  id: string;
  userId: string | null;
  isPreset: boolean;
  isActive: boolean;
}

const store = {
  events: new Map<string, MockEventRow>(),
  guests: new Map<string, MockGuestRow>(),
  voiceProfiles: new Map<string, MockVoiceProfileRow>(),
  seq: 0,
};

function matchesContains(haystack: string | null | undefined, needle: string, insensitive = false): boolean {
  if (!haystack) return false;
  if (insensitive) {
    return haystack.toLowerCase().includes(needle.toLowerCase());
  }
  return haystack.includes(needle);
}

const mockPrisma = {
  event: {
    create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
      const id = `evt_${++store.seq}`;
      const now = new Date();
      const row: MockEventRow = {
        id,
        userId: data.userId as string,
        title: data.title as string,
        eventType: (data.eventType as string | null) ?? null,
        description: (data.description as string | null) ?? null,
        venue: (data.venue as string | null) ?? null,
        venueAddress: (data.venueAddress as string | null) ?? null,
        startsAt: data.startsAt as Date,
        endsAt: (data.endsAt as Date | null) ?? null,
        timezone: (data.timezone as string) ?? "Asia/Kolkata",
        languageCode: (data.languageCode as string | null) ?? null,
        scriptTemplate: (data.scriptTemplate as string | null) ?? null,
        status: (data.status as MockEventRow["status"]) ?? "DRAFT",
        defaultVoiceProfileId: (data.defaultVoiceProfileId as string | null) ?? null,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      };
      store.events.set(id, row);
      return { ...row };
    }),
    findFirst: vi.fn(async ({ where, include }: { where: Record<string, unknown>; include?: unknown }) => {
      for (const row of store.events.values()) {
        if (where.id && row.id !== where.id) continue;
        if (where.deletedAt === null && row.deletedAt !== null) continue;
        if (include) {
          let guestCount = 0;
          for (const g of store.guests.values()) {
            if (g.eventId === row.id && g.deletedAt === null) guestCount++;
          }
          return { ...row, _count: { guests: guestCount, campaigns: 0 } };
        }
        return { ...row };
      }
      return null;
    }),
    count: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
      return filterEvents(where).length;
    }),
    findMany: vi.fn(
      async ({
        where,
        skip = 0,
        take = 20,
      }: {
        where: Record<string, unknown>;
        skip?: number;
        take?: number;
      }) => {
        return filterEvents(where).slice(skip, skip + take).map((e) => ({ ...e }));
      }
    ),
    update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
      const existing = store.events.get(where.id);
      if (!existing) throw new Error("Event not found");
      const updated: MockEventRow = {
        ...existing,
        ...data,
        updatedAt: new Date(),
      } as MockEventRow;
      store.events.set(where.id, updated);
      return { ...updated };
    }),
  },
  voiceProfile: {
    findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
      const id = where.id as string;
      const vp = store.voiceProfiles.get(id);
      if (!vp || !vp.isActive) return null;
      if (Array.isArray(where.OR)) {
        const allowed = where.OR.some(
          (cond: Record<string, unknown>) =>
            (cond.isPreset === true && vp.isPreset) ||
            (typeof cond.userId === "string" && vp.userId === cond.userId)
        );
        if (!allowed) return null;
      }
      return { id: vp.id };
    }),
  },
  guest: {
    create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
      const id = `gst_${++store.seq}`;
      const now = new Date();
      const row: MockGuestRow = {
        id,
        userId: data.userId as string,
        eventId: data.eventId as string,
        name: (data.name as string | null) ?? null,
        phoneE164: data.phoneE164 as string,
        preferredLanguage: (data.preferredLanguage as string | null) ?? null,
        isEligible: (data.isEligible as boolean) ?? true,
        metadata: data.metadata ?? null,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      };
      store.guests.set(id, row);
      return { ...row };
    }),
    createMany: vi.fn(async ({ data }: { data: Array<Record<string, unknown>> }) => {
      let count = 0;
      for (const item of data) {
        const exists = Array.from(store.guests.values()).some(
          (g) => g.eventId === item.eventId && g.phoneE164 === item.phoneE164
        );
        if (exists) continue;
        const id = `gst_${++store.seq}`;
        const now = new Date();
        store.guests.set(id, {
          id,
          userId: item.userId as string,
          eventId: item.eventId as string,
          name: (item.name as string | null) ?? null,
          phoneE164: item.phoneE164 as string,
          preferredLanguage: (item.preferredLanguage as string | null) ?? null,
          isEligible: (item.isEligible as boolean) ?? true,
          metadata: item.metadata ?? null,
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        });
        count++;
      }
      return { count };
    }),
    findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
      for (const row of store.guests.values()) {
        if (where.id && row.id !== where.id) continue;
        if (where.eventId && row.eventId !== where.eventId) continue;
        if (where.phoneE164 && row.phoneE164 !== where.phoneE164) continue;
        if (where.deletedAt === null && row.deletedAt !== null) continue;
        return { ...row };
      }
      return null;
    }),
    findMany: vi.fn(
      async ({
        where,
        skip = 0,
        take = 100,
      }: {
        where: Record<string, unknown>;
        skip?: number;
        take?: number;
      }) => {
        return filterGuests(where).slice(skip, skip + take).map((g) => ({ ...g }));
      }
    ),
    count: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
      return filterGuests(where).length;
    }),
    update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
      const existing = store.guests.get(where.id);
      if (!existing) throw new Error("Guest not found");
      const updated: MockGuestRow = {
        ...existing,
        ...data,
        updatedAt: new Date(),
      } as MockGuestRow;
      store.guests.set(where.id, updated);
      return { ...updated };
    }),
  },
  eventAgent: {
    findUnique: vi.fn(async () => null),
    upsert: vi.fn(async ({ create }: { create: Record<string, unknown> }) => ({
      id: `ea_${++store.seq}`,
      ...create,
      providerAgentId: null,
      provisionedAt: null,
      lastError: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    })),
    update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
      id: "ea_mock",
      eventId: "evt_mock",
      userId: "user_a",
      provider: "demo",
      providerAgentId: "demo-agent",
      agentName: "Mock Agent",
      voicePack: "adult_female",
      languageCode: "hi-IN",
      promptSnapshot: null,
      status: "PROVISIONED",
      lastError: null,
      provisionedAt: new Date(),
      ...data,
      createdAt: new Date(),
      updatedAt: new Date(),
    })),
  },
};

function filterEvents(where: Record<string, unknown>): MockEventRow[] {
  return Array.from(store.events.values()).filter((row) => {
    if (where.userId && row.userId !== where.userId) return false;
    if (where.deletedAt === null && row.deletedAt !== null) return false;
    if (where.status && row.status !== where.status) return false;
    if (Array.isArray(where.OR)) {
      const matched = where.OR.some((clause: Record<string, { contains: string }>) => {
        if (clause.title) return matchesContains(row.title, clause.title.contains, true);
        if (clause.description) return matchesContains(row.description, clause.description.contains, true);
        if (clause.venue) return matchesContains(row.venue, clause.venue.contains, true);
        return false;
      });
      if (!matched) return false;
    }
    return true;
  });
}

function filterGuests(where: Record<string, unknown>): MockGuestRow[] {
  return Array.from(store.guests.values()).filter((row) => {
    if (where.userId && row.userId !== where.userId) return false;
    if (where.eventId && row.eventId !== where.eventId) return false;
    if (where.deletedAt === null && row.deletedAt !== null) return false;
    if (typeof where.isEligible === "boolean" && row.isEligible !== where.isEligible) return false;
    const phoneFilter = where.phoneE164 as { in?: string[] } | string | undefined;
    if (typeof phoneFilter === "string" && row.phoneE164 !== phoneFilter) return false;
    if (phoneFilter && typeof phoneFilter === "object" && Array.isArray(phoneFilter.in)) {
      if (!phoneFilter.in.includes(row.phoneE164)) return false;
    }
    if (Array.isArray(where.OR)) {
      const matched = where.OR.some((clause: Record<string, { contains: string }>) => {
        if (clause.name) return matchesContains(row.name, clause.name.contains, true);
        if (clause.phoneE164) return matchesContains(row.phoneE164, clause.phoneE164.contains, false);
        return false;
      });
      if (!matched) return false;
    }
    return true;
  });
}

vi.mock("@/infrastructure/database/prisma", () => ({
  prisma: mockPrisma,
}));

import {
  DELETE as deleteContactRoute,
  GET as getContactRoute,
  PATCH as patchContactRoute,
} from "@/app/api/v1/contacts/[contactId]/route";
import { POST as importContactsRoute } from "@/app/api/v1/contacts/import/route";
import {
  GET as listContactsRoute,
  POST as createContactRoute,
} from "@/app/api/v1/contacts/route";
import {
  DELETE as deleteEventRoute,
  GET as getEventRoute,
  PATCH as patchEventRoute,
} from "@/app/api/v1/events/[eventId]/route";
import {
  GET as listEventsRoute,
  POST as createEventRoute,
} from "@/app/api/v1/events/route";

function setActor(actor: AuthActor | null): void {
  setAuthProvider({
    name: "test-auth",
    authenticateRequest: async () => actor,
  });
}

function jsonRequest(url: string, method: string, body?: unknown): NextRequest {
  return new NextRequest(url, {
    method,
    headers: { "content-type": "application/json" },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

describe("Events & Contacts APIs", () => {
  const hostA: AuthActor = { userId: "user_a", role: "host" };
  const hostB: AuthActor = { userId: "user_b", role: "host" };

  beforeEach(() => {
    store.events.clear();
    store.guests.clear();
    store.voiceProfiles.clear();
    store.seq = 0;
    store.voiceProfiles.set("vp_preset_1", {
      id: "vp_preset_1",
      userId: null,
      isPreset: true,
      isActive: true,
    });
    setActor(hostA);
  });

  afterEach(() => {
    resetAuthProvider();
    vi.clearAllMocks();
  });

  describe("Authentication enforcement (401)", () => {
    it("rejects unauthenticated requests across events and contacts endpoints", async () => {
      setActor(null);

      const res1 = await listEventsRoute(
        new NextRequest("http://localhost:3000/api/v1/events"),
        { params: Promise.resolve({}) }
      );
      expect(res1.status).toBe(401);

      const res2 = await createEventRoute(
        jsonRequest("http://localhost:3000/api/v1/events", "POST", {
          title: "Sangeet",
          startsAt: "2026-12-25T18:00:00.000Z",
        }),
        { params: Promise.resolve({}) }
      );
      expect(res2.status).toBe(401);

      const res3 = await listContactsRoute(
        new NextRequest("http://localhost:3000/api/v1/contacts"),
        { params: Promise.resolve({}) }
      );
      expect(res3.status).toBe(401);

      const res4 = await importContactsRoute(
        jsonRequest("http://localhost:3000/api/v1/contacts/import", "POST", {
          eventId: "evt_1",
          csvText: "name,phone\nAarav,+919876543210",
        }),
        { params: Promise.resolve({}) }
      );
      expect(res4.status).toBe(401);
    });
  });

  describe("Events CRUD & ownership isolation", () => {
    it("creates, lists, fetches with counts, updates, and soft-deletes events", async () => {
      const createRes = await createEventRoute(
        jsonRequest("http://localhost:3000/api/v1/events", "POST", {
          title: "Mehendi Ceremony",
          eventType: "WEDDING",
          venueName: "Taj Palace",
          venueAddress: "New Delhi",
          startsAt: "2026-12-25T14:00:00.000Z",
          endsAt: "2026-12-25T20:00:00.000Z",
          languageCode: "hi-IN",
          scriptTemplate: "Namaste {guest_name}, you are invited!",
          voiceProfileId: "vp_preset_1",
        }),
        { params: Promise.resolve({}) }
      );
      expect(createRes.status).toBe(201);
      const createdBody = (await createRes.json()) as ApiResponse<{ id: string; venue: string }>;
      expect(createdBody.ok).toBe(true);
      if (!createdBody.ok) throw new Error("Expected ok");
      expect(createdBody.data.venue).toBe("Taj Palace");
      const eventId = createdBody.data.id;

      // List with search & pagination
      const listRes = await listEventsRoute(
        new NextRequest("http://localhost:3000/api/v1/events?search=Mehendi&page=1&limit=10"),
        { params: Promise.resolve({}) }
      );
      expect(listRes.status).toBe(200);
      const listBody = (await listRes.json()) as ApiResponse<Array<{ id: string }>>;
      expect(listBody.ok).toBe(true);
      if (!listBody.ok) throw new Error("Expected ok");
      expect(listBody.data).toHaveLength(1);
      expect(listBody.meta).toEqual({ page: 1, limit: 10, total: 1, totalPages: 1 });

      // Get by id with counts
      const getRes = await getEventRoute(
        new NextRequest(`http://localhost:3000/api/v1/events/${eventId}`),
        { params: Promise.resolve({ eventId }) }
      );
      expect(getRes.status).toBe(200);
      const getBody = (await getRes.json()) as ApiResponse<{ _count: { guests: number; campaigns: number } }>;
      expect(getBody.ok).toBe(true);
      if (!getBody.ok) throw new Error("Expected ok");
      expect(getBody.data._count).toEqual({ guests: 0, campaigns: 0 });

      // Cross-user access returns 403
      setActor(hostB);
      const forbiddenRes = await getEventRoute(
        new NextRequest(`http://localhost:3000/api/v1/events/${eventId}`),
        { params: Promise.resolve({ eventId }) }
      );
      expect(forbiddenRes.status).toBe(403);

      // Owner updates & soft-deletes
      setActor(hostA);
      const patchRes = await patchEventRoute(
        jsonRequest(`http://localhost:3000/api/v1/events/${eventId}`, "PATCH", {
          status: "ACTIVE",
          title: "Grand Mehendi Ceremony",
        }),
        { params: Promise.resolve({ eventId }) }
      );
      expect(patchRes.status).toBe(200);

      const deleteRes = await deleteEventRoute(
        new NextRequest(`http://localhost:3000/api/v1/events/${eventId}`, { method: "DELETE" }),
        { params: Promise.resolve({ eventId }) }
      );
      expect(deleteRes.status).toBe(200);
      const deleteBody = (await deleteRes.json()) as ApiResponse<{ status: string; deletedAt: string }>;
      expect(deleteBody.ok).toBe(true);
      if (!deleteBody.ok) throw new Error("Expected ok");
      expect(deleteBody.data.status).toBe("ARCHIVED");
      expect(deleteBody.data.deletedAt).toBeTruthy();

      // Fetching soft-deleted event returns 404
      const afterDeleteRes = await getEventRoute(
        new NextRequest(`http://localhost:3000/api/v1/events/${eventId}`),
        { params: Promise.resolve({ eventId }) }
      );
      expect(afterDeleteRes.status).toBe(404);
    });
  });

  describe("E.164 phone normalization", () => {
    it("normalizes Indian local and international phone formats and rejects invalid numbers", () => {
      expect(normalizePhoneE164("+919876543210")).toBe("+919876543210");
      expect(normalizePhoneE164("9876543210")).toBe("+919876543210");
      expect(normalizePhoneE164("09876543210")).toBe("+919876543210");
      expect(normalizePhoneE164("(987) 654-3210")).toBe("+919876543210");
      expect(normalizePhoneE164("0014155552671")).toBe("+14155552671");

      expect(() => normalizePhoneE164("12345")).toThrow();
      expect(() => normalizePhoneE164("not-a-phone")).toThrow();
      expect(() => normalizePhoneE164("+0123456789")).toThrow();
    });
  });

  describe("Contacts CRUD, duplicates & CSV import", () => {
    async function createSampleEvent(actor: AuthActor): Promise<string> {
      setActor(actor);
      const res = await createEventRoute(
        jsonRequest("http://localhost:3000/api/v1/events", "POST", {
          title: "Reception",
          startsAt: "2026-12-26T19:00:00.000Z",
        }),
        { params: Promise.resolve({}) }
      );
      const body = (await res.json()) as ApiResponse<{ id: string }>;
      if (!body.ok) throw new Error("Failed to create sample event");
      return body.data.id;
    }

    it("enforces CRUD, E.164 dedup (409), and cross-user isolation (403)", async () => {
      const eventId = await createSampleEvent(hostA);

      const createRes = await createContactRoute(
        jsonRequest("http://localhost:3000/api/v1/contacts", "POST", {
          eventId,
          name: "Aarav Sharma",
          phone: "9876543210",
          preferredLanguage: "hi-IN",
        }),
        { params: Promise.resolve({}) }
      );
      expect(createRes.status).toBe(201);
      const created = (await createRes.json()) as ApiResponse<{ id: string; phoneE164: string }>;
      expect(created.ok).toBe(true);
      if (!created.ok) throw new Error("Expected ok");
      expect(created.data.phoneE164).toBe("+919876543210");
      const contactId = created.data.id;

      // Duplicate phone in same event -> 409
      const dupRes = await createContactRoute(
        jsonRequest("http://localhost:3000/api/v1/contacts", "POST", {
          eventId,
          name: "Aarav Duplicate",
          phone: "+919876543210",
        }),
        { params: Promise.resolve({}) }
      );
      expect(dupRes.status).toBe(409);

      // Cross-user access -> 403
      setActor(hostB);
      const crossGet = await getContactRoute(
        new NextRequest(`http://localhost:3000/api/v1/contacts/${contactId}`),
        { params: Promise.resolve({ contactId }) }
      );
      expect(crossGet.status).toBe(403);

      const crossCreate = await createContactRoute(
        jsonRequest("http://localhost:3000/api/v1/contacts", "POST", {
          eventId,
          name: "Intruder",
          phone: "9876500000",
        }),
        { params: Promise.resolve({}) }
      );
      expect(crossCreate.status).toBe(403);

      // Owner update & soft-delete
      setActor(hostA);
      const patchRes = await patchContactRoute(
        jsonRequest(`http://localhost:3000/api/v1/contacts/${contactId}`, "PATCH", {
          name: "Aarav S.",
          isEligible: false,
        }),
        { params: Promise.resolve({ contactId }) }
      );
      expect(patchRes.status).toBe(200);

      const delRes = await deleteContactRoute(
        new NextRequest(`http://localhost:3000/api/v1/contacts/${contactId}`, { method: "DELETE" }),
        { params: Promise.resolve({ contactId }) }
      );
      expect(delRes.status).toBe(200);

      const afterDel = await getContactRoute(
        new NextRequest(`http://localhost:3000/api/v1/contacts/${contactId}`),
        { params: Promise.resolve({ contactId }) }
      );
      expect(afterDel.status).toBe(404);
    });

    it("imports valid CSV rows, detects intra-CSV & existing duplicates, and reports invalid rows", async () => {
      const eventId = await createSampleEvent(hostA);

      // Pre-existing contact
      await createContactRoute(
        jsonRequest("http://localhost:3000/api/v1/contacts", "POST", {
          eventId,
          name: "Existing Guest",
          phone: "+919811111111",
        }),
        { params: Promise.resolve({}) }
      );

      const csvText = [
        "name,phone,preferredLanguage",
        "Priya Patel,9822222222,gu-IN",
        "Rohan Verma,+919833333333,hi-IN",
        "Priya Intra-Dup,+919822222222,gu-IN",
        "Existing Dup,9811111111,hi-IN",
        ",9844444444,hi-IN",
        "Bad Phone,12345,hi-IN",
      ].join("\n");

      const importRes = await importContactsRoute(
        jsonRequest("http://localhost:3000/api/v1/contacts/import", "POST", {
          eventId,
          csvText,
        }),
        { params: Promise.resolve({}) }
      );
      expect(importRes.status).toBe(200);
      const body = (await importRes.json()) as ApiResponse<{
        importedCount: number;
        duplicateCount: number;
        errorCount: number;
        errors: Array<{ row: number; phone?: string; reason: string }>;
        duplicates: Array<{ row: number; phone?: string; reason: string }>;
      }>;
      expect(body.ok).toBe(true);
      if (!body.ok) throw new Error("Expected ok");

      expect(body.data.importedCount).toBe(2);
      expect(body.data.duplicateCount).toBe(2);
      expect(body.data.errorCount).toBe(2);
      expect(body.data.errors).toHaveLength(2);
      expect(body.data.duplicates).toHaveLength(2);
    });

    it("rejects CSV missing required headers or exceeding 1000 rows", async () => {
      const eventId = await createSampleEvent(hostA);

      const badHeadersRes = await importContactsRoute(
        jsonRequest("http://localhost:3000/api/v1/contacts/import", "POST", {
          eventId,
          csvText: "fullName,mobile\nAarav,+919876543210",
        }),
        { params: Promise.resolve({}) }
      );
      expect(badHeadersRes.status).toBe(400);

      const tooManyRows = ["name,phone"];
      for (let i = 0; i < 1001; i++) {
        tooManyRows.push(`Guest ${i},+91980000${String(i).padStart(4, "0")}`);
      }
      const tooManyRes = await importContactsRoute(
        jsonRequest("http://localhost:3000/api/v1/contacts/import", "POST", {
          eventId,
          csvText: tooManyRows.join("\n"),
        }),
        { params: Promise.resolve({}) }
      );
      expect(tooManyRes.status).toBe(400);
    });
  });
});
