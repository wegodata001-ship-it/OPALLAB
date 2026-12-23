/**
 * Doctor order approval flow. Local Postgres on port 55432 only.
 * Creates its own users and orders and does not change unrelated rows.
 */
import { prisma } from "@/lib/prisma";
import { appDataService } from "@/lib/services/app-data.service";
import { mapUser } from "@/lib/mappers/prisma-to-app";
import { buildOrderWhereForUser, filterSnapshotForUser } from "@/lib/access-control";
import { canCompleteStage } from "@/lib/workflow-permissions";
import { canReviewDoctorOrders } from "@/lib/orders/order-approval";
import { AppError } from "@/lib/errors/app-error";

const url = process.env.DATABASE_URL ?? "";
if (!/@(127\.0\.0\.1|localhost):55432\//.test(url)) {
  console.error("Refusing to run outside the local test container.");
  process.exit(1);
}

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(`FAIL: ${msg}`);
  console.log(`  ok - ${msg}`);
}

async function expectFail(fn: () => Promise<unknown>, msg: string) {
  try {
    await fn();
    throw new Error(`FAIL: ${msg}`);
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("FAIL:")) throw error;
    assert(error instanceof AppError, msg);
  }
}

async function main() {
  const tag = Date.now().toString(36);
  const adminRow = await prisma.user.create({ data: { username: `appr-admin-${tag}`, password: "x", email: `appr-admin-${tag}@test.local`, name: "admin", role: "ADMIN", roles: ["ADMIN"] } });
  const secretaryRow = await prisma.user.create({ data: { username: `appr-sec-${tag}`, password: "x", email: `appr-sec-${tag}@test.local`, name: "sec", role: "SECRETARY", roles: ["SECRETARY"] } });
  const designerRow = await prisma.user.create({ data: { username: `appr-des-${tag}`, password: "x", email: `appr-des-${tag}@test.local`, name: "des", role: "DESIGNER", roles: ["DESIGNER"] } });
  const doctorUser = await prisma.user.create({ data: { username: `appr-doc-${tag}`, password: "x", email: `appr-doc-${tag}@test.local`, name: "doc", role: "DOCTOR", roles: ["DOCTOR"] } });
  const otherUser = await prisma.user.create({ data: { username: `appr-doc2-${tag}`, password: "x", email: `appr-doc2-${tag}@test.local`, name: "doc2", role: "DOCTOR", roles: ["DOCTOR"] } });
  const doctor = await prisma.doctor.create({ data: { name: `Approval ${tag}`, userId: doctorUser.id } });
  const otherDoctor = await prisma.doctor.create({ data: { name: `Other ${tag}`, userId: otherUser.id } });
  const admin = mapUser(adminRow);
  const secretary = mapUser(secretaryRow);
  const designer = mapUser(designerRow);
  const doctorAccount = mapUser(doctorUser);

  const historical = await appDataService.createOrder({ doctorId: doctor.id, patientName: "History", materials: [], workTypes: [] }, admin.id);
  assert(historical.status === "RECEIVED", "admin-created order stays on the normal received status");

  const submitted = await appDataService.createOrder({ doctorId: doctor.id, patientName: "Pending", shade: "A2", materials: [], workTypes: [], selectedTeeth: [11], description: "note" }, doctorUser.id);
  assert(submitted.status === "PENDING_APPROVAL", "doctor submission waits for manager approval");

  const draft = await appDataService.createDraftOrder(doctorUser.id, { doctorId: doctor.id });
  const finalized = await appDataService.finalizeDraftOrder({ orderId: draft.id, doctorId: doctor.id, patientName: "Portal", materials: [], workTypes: [] }, doctorUser.id);
  assert(finalized.status === "PENDING_APPROVAL", "portal draft submit waits for manager approval");
  const adminDraft = await appDataService.createDraftOrder(admin.id, { doctorId: doctor.id });
  const adminFinal = await appDataService.finalizeDraftOrder({ orderId: adminDraft.id, doctorId: doctor.id, patientName: "Staff", materials: [], workTypes: [] }, admin.id);
  assert(adminFinal.status === "RECEIVED", "staff draft submit keeps the normal flow");
  await appDataService.approveDoctorOrder(finalized.id, admin.id);

  const designerWhere = buildOrderWhereForUser(designer, [{ id: doctor.id, userId: doctorUser.id }, { id: otherDoctor.id, userId: otherUser.id }]);
  const designerVisible = await prisma.order.count({ where: { AND: [{ id: submitted.id }, designerWhere ?? {}] } });
  assert(designerVisible === 0, "production staff cannot see a pending doctor order");
  assert(!canCompleteStage(designer, "DESIGN", "PENDING_APPROVAL", {}), "production stage cannot start before approval");
  await expectFail(() => appDataService.completeStage({ orderId: submitted.id, stage: "DESIGN" }, designer), "stage API rejects a pending order");
  await expectFail(() => appDataService.approveDoctorOrder(submitted.id, secretary.id), "secretary cannot approve");
  assert(!canReviewDoctorOrders(secretary), "secretary is not an approval reviewer");

  const approved = await appDataService.approveDoctorOrder(submitted.id, admin.id);
  assert(approved.status === "RECEIVED" || approved.status === "DESIGN", "approved order enters the existing production status");
  await expectFail(() => appDataService.approveDoctorOrder(submitted.id, admin.id), "duplicate approval is rejected");
  const history = await prisma.orderStatusHistory.findMany({ where: { orderId: submitted.id } });
  assert(history.some((row) => row.changedBy === admin.id && row.notes?.includes("אושרה על ידי המעבדה")), "approval is stored in history with the manager");

  const second = await appDataService.createOrder({ doctorId: doctor.id, patientName: "Return me", materials: [], workTypes: [] }, doctorUser.id);
  await expectFail(() => appDataService.returnDoctorOrder(second.id, admin.id, "   "), "return requires a reason");
  const returned = await appDataService.returnDoctorOrder(second.id, admin.id, "חסרה סריקה");
  assert(returned.status === "RETURNED", "returned order leaves the approval queue");
  const returnedVisible = await prisma.order.count({ where: { AND: [{ id: second.id }, designerWhere ?? {}] } });
  assert(returnedVisible === 0, "returned order stays out of production");
  await expectFail(
    () => appDataService.resubmitReturnedOrder({ orderId: second.id, patientName: "Hijack", materials: [], workTypes: [] }, otherUser.id),
    "another doctor cannot resubmit someone else's order",
  );
  const resubmitted = await appDataService.resubmitReturnedOrder({ orderId: second.id, patientName: "Fixed", shade: "A3", materials: [], workTypes: [], description: "fixed" }, doctorUser.id);
  assert(resubmitted.status === "PENDING_APPROVAL", "doctor resubmission returns the order to approval");
  const approvedAgain = await appDataService.approveDoctorOrder(second.id, admin.id);
  assert(approvedAgain.status === "RECEIVED" || approvedAgain.status === "DESIGN", "resubmitted order can be approved");

  const unchanged = await prisma.order.findUnique({ where: { id: historical.id } });
  assert(unchanged?.status === "RECEIVED", "existing admin order status is unchanged");

  const snapshot = await appDataService.getSnapshotForUser(doctorUser.id);
  assert(snapshot.orders.every((order) => order.doctorId === doctor.id), "doctor snapshot stays isolated");
  const designerSnapshot = filterSnapshotForUser(await appDataService.getSnapshotForUser(designer.id), designer);
  assert(!designerSnapshot.orders.some((order) => order.status === "PENDING_APPROVAL" || order.status === "RETURNED"), "production snapshot hides unapproved orders");

  const pendingCount = await prisma.order.count({ where: { status: "PENDING_APPROVAL", doctorId: doctor.id } });
  assert(pendingCount === 0, "approved test orders are no longer pending");
  void doctorAccount;
  console.log("doctor order approval tests passed");
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
