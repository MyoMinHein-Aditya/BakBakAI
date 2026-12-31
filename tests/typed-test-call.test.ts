import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  event: { findFirst: vi.fn() },
  campaign: { count: vi.fn() },
  guest: { upsert: vi.fn() },
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));

import { resolveTypedTestGuest } from "@/modules/calls/test-call";

const host = { userId: "U1", role: "HOST" } as never;

describe("test call to a typed number", () => {
  beforeEach(() => {
    db.event.findFirst.mockResolvedValue({ userId: "U1", user: { name: "Asha" } });
    db.campaign.count.mockResolvedValue(0);
    db.guest.upsert.mockReset().mockResolvedValue({ id: "G1" });
  });

  it("stores the number as a hidden guest in E.164 form", async () => {
    await expect(resolveTypedTestGuest(host, "E1", "98765 43210")).resolves.toBe("G1");
    const args = db.guest.upsert.mock.calls[0]![0];
    expect(args.create.phoneE164).toBe("+919876543210");
    expect(args.create.deletedAt).toBeInstanceOf(Date);
    expect(args.update).toEqual({});
  });

  it("refuses a bad number, another host's event and a second call within a minute", async () => {
    await expect(resolveTypedTestGuest(host, "E1", "abc")).rejects.toThrow();
    db.event.findFirst.mockResolvedValueOnce({ userId: "U2", user: { name: "x" } });
    await expect(resolveTypedTestGuest(host, "E1", "+919876543210")).rejects.toThrow("access");
    db.campaign.count.mockResolvedValueOnce(1);
    await expect(resolveTypedTestGuest(host, "E1", "+919876543210")).rejects.toThrow("wait a minute");
    expect(db.guest.upsert).not.toHaveBeenCalled();
  });
});
