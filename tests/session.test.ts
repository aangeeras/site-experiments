import { beforeEach, describe, expect, it } from "vitest";
import { checkPassword, createSession, readSession, safeEqual } from "@/lib/session";

describe("shared-password session (Cloudflare D1 sign-in)", () => {
  beforeEach(() => {
    process.env.APP_PASSWORD = "correct horse";
    process.env.SESSION_SECRET = "s".repeat(64);
  });

  it("checks the password", () => {
    expect(checkPassword("correct horse")).toBe(true);
    expect(checkPassword("correct hors")).toBe(false);
    expect(checkPassword("")).toBe(false);
  });

  it("accepts its own token and rejects tampered, foreign or expired ones", async () => {
    const t = await createSession();
    expect(await readSession(t)).toBe(true);
    const [v, exp, sig] = t.split(".");
    expect(await readSession(`${v}.${Number(exp) + 1}.${sig}`)).toBe(false);
    expect(await readSession(`${v}.${exp}.${sig.slice(0, -1)}x`)).toBe(false);
    expect(await readSession(undefined)).toBe(false);
    expect(await readSession(t, Number(exp) + 1)).toBe(false);
    process.env.SESSION_SECRET = "t".repeat(64);
    expect(await readSession(t)).toBe(false);
  });

  it("refuses to sign in when no password is configured", () => {
    delete process.env.APP_PASSWORD;
    expect(checkPassword("anything")).toBe(false);
  });

  it("compares strings of different lengths safely", () => {
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abcd")).toBe(false);
  });
});
