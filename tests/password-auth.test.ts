import { describe, expect, it } from "vitest";
import {
  generateSessionToken,
  getSessionCookieName,
  hashPassword,
  SESSION_MAX_AGE_SECONDS,
  verifyPassword,
} from "@/modules/auth/password";

describe("password auth helpers", () => {
  it("hashes and verifies a valid password with unique salts", () => {
    const first = hashPassword("StrongPass!123");
    const second = hashPassword("StrongPass!123");

    expect(first.startsWith("scrypt:")).toBe(true);
    expect(first).not.toBe(second);
    expect(verifyPassword("StrongPass!123", first)).toBe(true);
    expect(verifyPassword("StrongPass!123", second)).toBe(true);
  });

  it("rejects wrong passwords and null or malformed hashes", () => {
    const stored = hashPassword("CorrectHorseBatteryStaple");

    expect(verifyPassword("WrongPassword", stored)).toBe(false);
    expect(verifyPassword("CorrectHorseBatteryStaple", null)).toBe(false);
    expect(verifyPassword("CorrectHorseBatteryStaple", undefined)).toBe(false);
    expect(verifyPassword("CorrectHorseBatteryStaple", "")).toBe(false);
    expect(verifyPassword("CorrectHorseBatteryStaple", "bcrypt:abc:def")).toBe(false);
    expect(verifyPassword("CorrectHorseBatteryStaple", "scrypt:onlytwo")).toBe(false);
    expect(verifyPassword("CorrectHorseBatteryStaple", "scrypt::deadbeef")).toBe(false);
    expect(verifyPassword("CorrectHorseBatteryStaple", "scrypt:salt:zz")).toBe(false);
  });

  it("generates distinct 64-char hex session tokens", () => {
    const a = generateSessionToken();
    const b = generateSessionToken();

    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(b).toMatch(/^[0-9a-f]{64}$/);
    expect(a).not.toBe(b);
  });

  it("returns the expected Auth.js session cookie name by environment", () => {
    expect(getSessionCookieName("production")).toBe("__Secure-authjs.session-token");
    expect(getSessionCookieName("development")).toBe("authjs.session-token");
    expect(getSessionCookieName("test")).toBe("authjs.session-token");
    expect(SESSION_MAX_AGE_SECONDS).toBe(30 * 24 * 60 * 60);
  });
});
