import {
  createHash,
  randomBytes,
  scrypt as scryptCallback,
  timingSafeEqual,
} from "node:crypto";
import { promisify } from "node:util";

const scrypt = promisify(scryptCallback);

const SCRYPT_OPTIONS = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const PASSWORD_BYTES = 64;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/u;
const shanghaiDay = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function sha256Hex(value) {
  return createHash("sha256").update(value).digest("hex");
}

export function normalizeEmail(value) {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

export function isValidEmail(value) {
  return typeof value === "string" && value.length <= 254 && EMAIL_PATTERN.test(value);
}

async function derivePassword(password, salt, length = PASSWORD_BYTES) {
  return scrypt(password, salt, length, SCRYPT_OPTIONS);
}

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const derived = await derivePassword(password, salt);
  return {
    passwordHash: derived.toString("base64"),
    passwordSalt: salt.toString("base64"),
    passwordScheme: "scrypt-N32768-r8-p1",
  };
}

const DUMMY_USER = {
  passwordHash: Buffer.alloc(PASSWORD_BYTES).toString("base64"),
  passwordSalt: Buffer.alloc(16, 0x5a).toString("base64"),
};

export async function verifyPassword(password, user) {
  // Even for unknown accounts, perform the expensive derivation.
  // This keeps invalid-email and wrong-password responses close in timing.
  const record = user ?? DUMMY_USER;
  const salt = Buffer.from(record.passwordSalt, "base64");
  const expected = Buffer.from(record.passwordHash, "base64");
  if (expected.length !== PASSWORD_BYTES || salt.length < 16) return false;
  const derived = await derivePassword(password, salt, expected.length);
  return Boolean(user) && timingSafeEqual(derived, expected);
}

export function newSessionToken() {
  const token = randomBytes(32).toString("base64url");
  return { token, tokenHash: sha256Hex(token) };
}

export function todayKey(date = new Date()) {
  const parts = shanghaiDay.formatToParts(date);
  const value = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${value.year}-${value.month}-${value.day}`;
}

export function normalizeTaskText(value) {
  if (typeof value !== "string") return "";
  const cleaned = value
    .replace(/[\u0000-\u001f\u007f]+/gu, " ")
    .replace(/\s+/gu, " ")
    .replace(/^[\s\u200b\u2060\ufeff]+|[\s\u200b\u2060\ufeff]+$/gu, "")
    .trim();
  // A string made only of zero-width characters is visually blank too.
  if (cleaned.replace(/[\s\u200b-\u200d\u2060\ufeff]/gu, "") === "") return "";
  return cleaned;
}
