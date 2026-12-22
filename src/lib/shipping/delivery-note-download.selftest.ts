import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { buildDeliveryNoteHtml } from "./delivery-note-html";
import {
  buildDeliveryNotePdfDefinition,
  createDeliveryNotePdf,
  deliveryNoteFilename,
  isDeliveryNoteNumber,
  isSafeSignatureDataUrl,
} from "./delivery-note-download";

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

// 1x1 transparent PNG
const PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

async function main() {
  assert(deliveryNoteFilename("DN-265707") === "DN-265707.pdf", "filename from note number");
  assert(deliveryNoteFilename('DN-1"; rm -rf') === "DN-1rm-rf.pdf", "filename stripped of unsafe characters");
  assert(isDeliveryNoteNumber("DN-265707") && !isDeliveryNoteNumber("DN-<script>") && !isDeliveryNoteNumber(null), "note format");
  assert(isSafeSignatureDataUrl(PNG), "png data url accepted");
  assert(!isSafeSignatureDataUrl("https://evil.example/x.png"), "remote url rejected");
  assert(!isSafeSignatureDataUrl("data:image/svg+xml;base64,PHN2Zz4="), "svg rejected");
  assert(!isSafeSignatureDataUrl(`data:image/png;base64,${"A".repeat(2_100_000)}`), "oversized rejected");

  const full = await createDeliveryNotePdf({
    note: "DN-265707",
    order: {
      serialNumber: "OP26-7695",
      doctorName: "ד״ר ישראל ישראלי",
      clinic: "מרפאת שיניים · סחנין",
      patientName: "משה כהן",
      selectedTeeth: [11, 12, 21],
    },
    courierLabel: "שליח בדיקה (0500000000)",
    signature: { imageDataUrl: PNG, signedAt: new Date("2026-12-22T08:30:00Z"), signerName: "מקבל בדיקה" },
    issuedAt: new Date("2026-12-22T08:00:00Z"),
  });
  assert(full.subarray(0, 5).toString() === "%PDF-", "valid PDF header");
  assert(full.byteLength > 5_000, "PDF has embedded font/content");

  const minimal = await createDeliveryNotePdf({
    note: "DN-100000",
    order: { serialNumber: "OP26-0001", doctorName: null, clinic: null, patientName: "", selectedTeeth: [] },
  });
  assert(minimal.subarray(0, 5).toString() === "%PDF-", "minimal PDF valid");

  const sampleOrder = {
    serialNumber: "OP26-0002",
    doctor: { name: "ד״ר בדיקה", clinic: "מרפאה" },
    patient: { name: "מטופל" },
    selectedTeeth: [11],
    workTypes: ["כתר"],
    description: "תיאור פנימי",
    notes: null,
  } as unknown as Parameters<typeof buildDeliveryNoteHtml>[0]["order"];
  const printHtml = buildDeliveryNoteHtml({ note: "DN-100001", order: sampleOrder });
  const definition = JSON.stringify(
    buildDeliveryNotePdfDefinition({
      note: "DN-100001",
      order: { serialNumber: "OP26-0002", doctorName: "ד״ר בדיקה", clinic: "מרפאה", patientName: "מטופל", selectedTeeth: [11] },
    }),
  );
  for (const removed of ["סוג עבודה", "כמות", "הערות", "תיאור פנימי"]) {
    assert(!printHtml.includes(removed), `print view must not contain "${removed}"`);
  }
  for (const word of ["עבודה", "כמות", "הערות"]) {
    assert(!definition.includes(word), `download PDF must not contain "${word}"`);
  }
  for (const kept of ["מספר תעודה", "מספר הזמנה", "רופא", "מרפאה", "מטופל", "שיניים", "שליח", "חתימת מעבדה"]) {
    assert(printHtml.includes(kept), `print view keeps "${kept}"`);
  }
  assert(definition.includes("מעבדה") && definition.includes("שליח"), "download PDF keeps courier + lab signature");

  if (process.env.DN_SAMPLE_OUT) {
    const out = join(process.env.DN_SAMPLE_OUT || tmpdir(), "DN-265707.pdf");
    writeFileSync(out, full);
    console.log("sample:", out);
  }
  console.log("delivery-note-download.selftest: ALL PASSED");
}

void main().catch((e) => {
  console.error(e);
  process.exit(1);
});
