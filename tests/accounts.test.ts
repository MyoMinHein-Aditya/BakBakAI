import { describe, expect, it } from "vitest";
import { loginSchema, normalizePhone, registerSchema } from "@/modules/accounts/accounts.schema";
import { hashPassword, verifyPassword } from "@/modules/accounts/password";

describe("password accounts", () => {
  it("verifies only the password that was hashed", async () => {
    const hash = await hashPassword("local-test-pass-1");
    expect(hash).not.toContain("local-test-pass-1");
    expect(await verifyPassword("local-test-pass-1", hash)).toBe(true);
    expect(await verifyPassword("local-test-pass-2", hash)).toBe(false);
    expect(await verifyPassword("local-test-pass-1", "garbage")).toBe(false);
  });

  it("normalizes phone numbers to E.164", () => {
    expect(normalizePhone("98765 43210")).toBe("+919876543210");
    expect(normalizePhone("+91-98765-43210")).toBe("+919876543210");
    expect(normalizePhone("12345")).toBeNull();
  });

  it("validates sign-up and sign-in fields", () => {
    const account = { name: "Test Host", email: " Host@Example.TEST ", phone: "9876543210" };
    expect(registerSchema.parse({ ...account, password: "long-enough" }).email).toBe(
      "host@example.test"
    );
    expect(registerSchema.safeParse({ ...account, password: "short" }).success).toBe(false);
    expect(
      registerSchema.safeParse({ ...account, password: "long-enough", role: "ADMIN" }).success
    ).toBe(false);
    expect(loginSchema.safeParse({ identifier: "", password: "x" }).success).toBe(false);
  });
});
