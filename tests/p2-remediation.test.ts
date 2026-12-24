import { describe, expect, it, vi } from "vitest";
import { UnauthorizedError } from "@/shared/errors/errors";
import { verifyExotelWebhookSecret } from "@/modules/webhooks";
import {
  createComplianceService,
  type ComplianceRepository,
} from "@/modules/compliance";

describe("P2-1: Exotel Webhook Secret Fail-Closed Verification", () => {
  it("1. rejects missing secret in production", () => {
    const headers = new Headers();
    expect(() => verifyExotelWebhookSecret(headers, undefined, "production")).toThrow(
      UnauthorizedError
    );
    expect(() => verifyExotelWebhookSecret(headers, "   ", "production")).toThrow(
      UnauthorizedError
    );
  });

  it("2. rejects invalid or missing signature in production when secret is configured", () => {
    const secret = "prod-webhook-secret-value";
    expect(() =>
      verifyExotelWebhookSecret(new Headers(), secret, "production")
    ).toThrow(UnauthorizedError);

    const badHeaders = new Headers({ "x-exotel-webhook-secret": "wrong-secret" });
    expect(() =>
      verifyExotelWebhookSecret(badHeaders, secret, "production")
    ).toThrow(UnauthorizedError);
  });

  it("3. accepts valid signature in production via x-exotel-webhook-secret or Bearer", () => {
    const secret = "prod-webhook-secret-value";
    const validHeader = new Headers({ "x-exotel-webhook-secret": secret });
    expect(() =>
      verifyExotelWebhookSecret(validHeader, secret, "production")
    ).not.toThrow();

    const validBearer = new Headers({ authorization: `Bearer ${secret}` });
    expect(() =>
      verifyExotelWebhookSecret(validBearer, secret, "production")
    ).not.toThrow();
  });

  it("4. preserves development/test behavior when secret is unset, but still enforces if set", () => {
    expect(() =>
      verifyExotelWebhookSecret(new Headers(), undefined, "development")
    ).not.toThrow();
    expect(() =>
      verifyExotelWebhookSecret(new Headers(), undefined, "test")
    ).not.toThrow();

    const badDevHeaders = new Headers({ "x-exotel-webhook-secret": "wrong" });
    expect(() =>
      verifyExotelWebhookSecret(badDevHeaders, "dev-secret", "development")
    ).toThrow(UnauthorizedError);
  });
});

describe("P2-2: Pre-Dial Opt-Out Compliance Filtering", () => {
  const sampleGuests = [
    { id: "g1", phoneE164: "+919876543210" },
    { id: "g2", phoneE164: "+919876543211" },
    { id: "g3", phoneE164: "+919876543212" },
  ];

  it("1. includes eligible guest without opt-out", async () => {
    const repo: ComplianceRepository = {
      findActiveOptOuts: vi.fn().mockResolvedValue([]),
    };
    const compliance = createComplianceService(repo);
    const filtered = await compliance.filterOutOptedOut("user-1", sampleGuests);
    expect(filtered.map((g) => g.id)).toEqual(["g1", "g2", "g3"]);
  });

  it("2. excludes guest with active GLOBAL or HOST opt-out", async () => {
    const repo: ComplianceRepository = {
      findActiveOptOuts: vi.fn().mockResolvedValue([
        { phoneE164: "+919876543210", scope: "GLOBAL", userId: null },
        { phoneE164: "+919876543212", scope: "HOST", userId: "user-1" },
      ]),
    };
    const compliance = createComplianceService(repo);
    const filtered = await compliance.filterOutOptedOut("user-1", sampleGuests);
    expect(filtered.map((g) => g.id)).toEqual(["g2"]);
  });

  it("3. follows documented policy when opt-out is absent/revoked (not returned by active query)", async () => {
    const repo: ComplianceRepository = {
      findActiveOptOuts: vi.fn().mockResolvedValue([]),
    };
    const compliance = createComplianceService(repo);
    const filtered = await compliance.filterOutOptedOut("user-1", [
      { id: "g1", phoneE164: "+919876543210" },
    ]);
    expect(filtered).toHaveLength(1);
  });

  it("4. enforces cross-user/tenant opt-out isolation (HOST opt-out for user-2 does not exclude user-1)", async () => {
    const repo: ComplianceRepository = {
      findActiveOptOuts: vi.fn().mockResolvedValue([
        { phoneE164: "+919876543211", scope: "HOST", userId: "user-2" },
      ]),
    };
    const compliance = createComplianceService(repo);
    const filtered = await compliance.filterOutOptedOut("user-1", sampleGuests);
    expect(filtered.map((g) => g.id)).toEqual(["g1", "g2", "g3"]);
  });

  it("5. fails safely when compliance data cannot be evaluated or userId is invalid", async () => {
    const failingRepo: ComplianceRepository = {
      findActiveOptOuts: vi.fn().mockRejectedValue(new Error("DB connection lost")),
    };
    const compliance = createComplianceService(failingRepo);
    await expect(
      compliance.filterOutOptedOut("user-1", sampleGuests)
    ).rejects.toThrow("DB connection lost");

    const invalidRepo: ComplianceRepository = {
      findActiveOptOuts: vi.fn().mockResolvedValue(null as unknown as []),
    };
    const invalidCompliance = createComplianceService(invalidRepo);
    await expect(
      invalidCompliance.filterOutOptedOut("user-1", sampleGuests)
    ).rejects.toThrow("Invalid compliance opt-out response");

    await expect(compliance.filterOutOptedOut("", sampleGuests)).rejects.toThrow(
      "Compliance check requires a valid userId"
    );
  });
});
