/** Spreadsheet helpers for the inventory fill table. Safe to import from the browser. */

export function parseFillPaste(text: string): string[][] {
  const lines = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return lines.map((line) => line.split("\t").map((cell) => cell.trim()));
}

export function nextFillCell(
  row: number,
  column: number,
  rows: number,
  columns: number,
  key: string,
): { row: number; column: number } | null {
  const delta = key === "ArrowUp" ? [-1, 0]
    : key === "ArrowDown" || key === "Enter" ? [1, 0]
    : key === "ArrowLeft" ? [0, 1]
    : key === "ArrowRight" ? [0, -1]
    : null;
  if (!delta) return null;
  const nextRow = row + delta[0]!;
  const nextColumn = column + delta[1]!;
  if (nextRow < 0 || nextColumn < 0 || nextRow >= rows || nextColumn >= columns) return null;
  return { row: nextRow, column: nextColumn };
}
