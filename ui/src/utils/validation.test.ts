import { describe, expect, it } from "vitest";
import {
  isSafeRedirect,
  isValidEmail,
  isValidSecretKey,
  isValidSlug,
  validatePasswordLength,
} from "./validation";

describe("shared validation", () => {
  it("accepts the same slugs as the server", () => {
    expect(isValidSlug("deploy-prod")).toBe(true);
    expect(isValidSlug("ci2")).toBe(true);
    expect(isValidSlug("a".repeat(63))).toBe(true);
    expect(isValidSlug("a".repeat(64))).toBe(false);
    expect(isValidSlug("deploy prod")).toBe(false);
    expect(isValidSlug("Deploy")).toBe(false);
    expect(isValidSlug("2-deploy")).toBe(false);
    expect(isValidSlug("deploy--prod")).toBe(false);
    expect(isValidSlug("deploy-")).toBe(false);
    expect(isValidSlug("deploy_prod")).toBe(false);
  });

  it("accepts bounded email addresses and trims input", () => {
    expect(isValidEmail(" admin@dopbase.com ")).toBe(true);
    expect(isValidEmail("admin@example")).toBe(false);
  });

  it("accepts only same-origin paths as redirect targets", () => {
    expect(isSafeRedirect("/projects")).toBe(true);
    expect(isSafeRedirect("/projects/default/acme/staging")).toBe(true);
    expect(isSafeRedirect("https://evil.example.test/phish")).toBe(false);
    expect(isSafeRedirect("//evil.example.test/phish")).toBe(false);
    expect(isSafeRedirect("javascript:alert(1)")).toBe(false);
    expect(isSafeRedirect("workspace")).toBe(false);
    expect(isSafeRedirect("/\\evil.example.test")).toBe(false);
    expect(isSafeRedirect("/\t/evil.example.test")).toBe(false);
    expect(isSafeRedirect("/\n/evil.example.test")).toBe(false);
    expect(isSafeRedirect(`/${"a".repeat(600)}`)).toBe(false);
  });

  it.each([
    ["11 characters", "x".repeat(11), "PASSWORD_TOO_SHORT"],
    ["12 characters", "x".repeat(12), undefined],
    ["128 characters", "x".repeat(128), undefined],
    ["129 characters", "x".repeat(129), "PASSWORD_TOO_LONG"],
    ["11 emoji", "😀".repeat(11), "PASSWORD_TOO_SHORT"],
    ["12 emoji", "😀".repeat(12), undefined],
  ])(
    "counts a password of %s by characters, as the server does",
    (_label, password, code) => {
      expect(validatePasswordLength(password)).toEqual({
        valid: code === undefined,
        code,
      });
    },
  );

  it("matches the backend secret-key grammar", () => {
    expect(isValidSecretKey("DATABASE_URL")).toBe(true);
    expect(isValidSecretKey("DATABASE.URL")).toBe(false);
    expect(isValidSecretKey("1_DATABASE")).toBe(false);
    expect(isValidSecretKey("_DATABASE2")).toBe(true);
  });
});
