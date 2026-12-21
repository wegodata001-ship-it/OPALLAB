import { prisma } from "@/lib/prisma";
import { writeAuditLog } from "@/lib/audit-log";
import { AppError } from "@/lib/errors/app-error";

const WINDOW_MS = 15 * 60 * 1000;
const MAX_ACCOUNT_FAILURES = 5;
const MAX_IP_FAILURES = 20;

const LOCKED_MESSAGE = "יותר מדי ניסיונות התחברות שגויים. נסו שוב בעוד 15 דקות.";

/** Per-instance only — the per-account limit below is the durable one (AuditLog). */
const ipFailures = new Map<string, number[]>();

function recentIpFailures(ip: string, now: number): number[] {
  const kept = (ipFailures.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  if (kept.length) ipFailures.set(ip, kept);
  else ipFailures.delete(ip);
  return kept;
}

export function clientIp(headers: Headers): string {
  return (
    headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    headers.get("x-real-ip") ||
    "unknown"
  );
}

async function accountFailureCount(userId: string, now: Date): Promise<number> {
  const windowStart = new Date(now.getTime() - WINDOW_MS);
  const lastSuccess = await prisma.auditLog.findFirst({
    where: { userId, action: "LOGIN_SUCCESS", createdAt: { gte: windowStart } },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true },
  });
  return prisma.auditLog.count({
    where: {
      userId,
      action: "LOGIN_FAILED",
      createdAt: { gt: lastSuccess?.createdAt ?? windowStart },
    },
  });
}

export async function assertLoginAllowed(ip: string, userId: string | null): Promise<void> {
  const now = Date.now();
  if (recentIpFailures(ip, now).length >= MAX_IP_FAILURES) {
    throw new AppError("RATE_LIMITED", LOCKED_MESSAGE, 429);
  }
  if (userId && (await accountFailureCount(userId, new Date(now))) >= MAX_ACCOUNT_FAILURES) {
    throw new AppError("RATE_LIMITED", LOCKED_MESSAGE, 429);
  }
}

export async function recordLoginFailure(ip: string, userId: string | null): Promise<void> {
  const now = Date.now();
  ipFailures.set(ip, [...recentIpFailures(ip, now), now]);
  if (!userId) return;
  try {
    await writeAuditLog({ userId, action: "LOGIN_FAILED", entityType: "auth", entityId: userId, details: { ip } });
  } catch {
    /* never block the 401 on audit failure */
  }
}

export async function recordLoginSuccess(ip: string, userId: string): Promise<void> {
  try {
    await writeAuditLog({ userId, action: "LOGIN_SUCCESS", entityType: "auth", entityId: userId, details: { ip } });
  } catch {
    /* login must not fail on audit failure */
  }
}
