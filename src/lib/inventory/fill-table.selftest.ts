import { FILL_TABLES, cellKey, findFillTable, parseFillQuantity, tablesForModule } from "./fill-table-templates";

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

assert(FILL_TABLES.length === 8, "eight source tables");
assert(tablesForModule("IMPLANTS").map((table) => table.id).join(",") === "SURCAM,MIS", "implants offer SURCAM and MIS");
assert(tablesForModule("TITANIUM").map((table) => table.id).join(",") === "TI-BLANK,TIT", "titanium offers TI BLANK and TIT");
assert(tablesForModule("BMMA").map((table) => table.id).join(",") === "EMAX,PMMA", "BMMA offers EMAX and PMMA");
assert(tablesForModule("DRILLS").length === 0, "drills use the generic table");
assert(findFillTable("ZIRCONIA", "ZIR")?.columns.join(",") === "12,14,16,18,20,22,25", "ZIR heights");
assert(findFillTable("BMMA", "EMAX")?.columns.join(",") === "L12,C14,C16,B32,B40", "EMAX heights");
assert(findFillTable("BMMA", "PMMA")?.rows.join(",") === "B1,A1,A2,BL1,BL2,CLEAR", "PMMA colors in file order");
assert(findFillTable("IMPLANTS", "SURCAM")?.rows.join("|") === "3.75|8.0|4.2 S-TYPE|4.2 U-TYPE", "SURCAM rows");
assert(findFillTable("DOCTOR_PARTS", "PARTS")?.rows.length === 39, "parts codes");
assert(findFillTable("DOCTOR_PARTS", "PARTS")?.rows.includes("CMU-10006"), "parts keep the file code");
assert(findFillTable("TITANIUM", "TI-BLANK")?.rows.join(",") === "4988,4989", "TI BLANK codes");
assert(!JSON.stringify(FILL_TABLES).includes("\"3\""), "SURCAM sample quantities are not stored");
assert(cellKey("A1", "12") !== cellKey("A1", "14"), "cell keys differ by column");

const empty = parseFillQuantity("");
const blank = parseFillQuantity("  ");
const zero = parseFillQuantity("0");
const twelve = parseFillQuantity("12");
assert(empty.ok && empty.quantity === null, "empty cell does not change stock");
assert(blank.ok && blank.quantity === null, "blank cell does not change stock");
assert(zero.ok && zero.quantity === 0, "typed zero sets the balance to zero");
assert(twelve.ok && twelve.quantity === 12, "typed number is the final balance");
assert(!parseFillQuantity("-1").ok, "negative quantity is rejected");
assert(!parseFillQuantity("1.5").ok, "fraction is rejected");
assert(!parseFillQuantity("abc").ok, "text is rejected");

console.log("fill-table selftest: ok");
