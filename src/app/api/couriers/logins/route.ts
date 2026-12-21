import { jsonError, jsonOk, parseJsonBody } from "@/lib/api/response";
import { assertCanManagePeople, requireSessionUser } from "@/lib/rbac";
import { AppError } from "@/lib/errors/app-error";
import { getCourierLogins, setCourierLogin } from "@/lib/services/courier.service";

export async function GET() {
  try {
    const user = await requireSessionUser();
    await assertCanManagePeople(user);
    return jsonOk({ logins: await getCourierLogins() });
  } catch (error) {
    return jsonError(error);
  }
}

/** Create / update a courier's personal-area login. Admin / owner / secretary. */
export async function POST(request: Request) {
  try {
    const user = await requireSessionUser();
    await assertCanManagePeople(user);
    const body = await parseJsonBody<{ courierId?: string; username?: string; password?: string; isActive?: boolean }>(request);
    if (!body.courierId) throw new AppError("VALIDATION_ERROR", "חסר מזהה שליח", 400);
    const login = await setCourierLogin(
      body.courierId,
      { username: body.username, password: body.password, isActive: body.isActive },
      user.id,
    );
    return jsonOk({ login });
  } catch (error) {
    return jsonError(error);
  }
}
