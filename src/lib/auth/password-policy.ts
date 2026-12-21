import { AppError } from "@/lib/errors/app-error";

export const MIN_PASSWORD_LENGTH = 8;

const WEAK_PASSWORDS = new Set(["1234", "12345", "123456", "1234567", "12345678", "123456789", "password", "11111111"]);

/** Applied to new and changed passwords only — existing hashes are never touched. */
export function assertPasswordPolicy(password: string): void {
  const value = password.trim();
  if (value.length < MIN_PASSWORD_LENGTH) {
    throw new AppError("VALIDATION_ERROR", `הסיסמה חייבת להכיל לפחות ${MIN_PASSWORD_LENGTH} תווים`, 400);
  }
  if (WEAK_PASSWORDS.has(value.toLowerCase())) {
    throw new AppError("VALIDATION_ERROR", "הסיסמה חלשה מדי — יש לבחור סיסמה אחרת", 400);
  }
}
