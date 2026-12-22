import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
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
      workTypes: ["כתר זירקוניה", "גשר"],
      remarks:
        "לשים לב לגוון A2 ולצבע הבסיס של העבודה כולה לפני המשלוח למרפאה, ולבדוק את ההתאמה בפה (שן 21) לפני ההדבקה הסופית אצל הרופא",
    },
    courierLabel: "שליח בדיקה (0500000000)",
    signature: { imageDataUrl: PNG, signedAt: new Date("2026-12-22T08:30:00Z"), signerName: "מקבל בדיקה" },
    issuedAt: new Date("2026-12-22T08:00:00Z"),
  });
  assert(full.subarray(0, 5).toString() === "%PDF-", "valid PDF header");
  assert(full.byteLength > 5_000, "PDF has embedded font/content");

  const minimal = await createDeliveryNotePdf({
    note: "DN-100000",
    order: { serialNumber: "OP26-0001", doctorName: null, clinic: null, patientName: "", selectedTeeth: [], workTypes: [], remarks: null },
  });
  assert(minimal.subarray(0, 5).toString() === "%PDF-", "minimal PDF valid");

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
