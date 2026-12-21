import { appDataService } from "@/lib/services/app-data.service";
import { setSessionCookie } from "@/lib/auth/session";
import { jsonError, jsonOk, parseJsonBody } from "@/lib/api/response";
import { AppError } from "@/lib/errors/app-error";
import {
  assertLoginAllowed,
  clientIp,
  recordLoginFailure,
  recordLoginSuccess,
} from "@/lib/auth/login-rate-limit";
import { prisma } from "@/lib/prisma";

export async function POST(request: Request) {
  try {
    const body = await parseJsonBody<{ username: string; password: string }>(request);
    if (!body.username || !body.password) {
      return jsonError(new Error("שם משתמש וסיסמה נדרשים"));
    }
    const ip = clientIp(request.headers);
    const account = await prisma.user.findFirst({
      where: { username: body.username, isActive: true },
      select: { id: true },
    });
    await assertLoginAllowed(ip, account?.id ?? null);

    let user;
    try {
      user = await appDataService.login(body.username, body.password);
    } catch (error) {
      if (error instanceof AppError && error.status === 401) {
        await recordLoginFailure(ip, account?.id ?? null);
      }
      throw error;
    }
    await recordLoginSuccess(ip, user.id);
    await setSessionCookie(user.id);
    return jsonOk({ user });
  } catch (error) {
    return jsonError(error);
  }
}
