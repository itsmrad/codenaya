/** Rows drawn in the table view. Extra rows stay in the raw text. */
export const TABLE_ROW_CAP = 200;

export const parseTable = (
  text: string,
  delimiter: "," | "\t",
  cap = TABLE_ROW_CAP,
): { rows: string[][]; truncated: boolean } => {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  const endCell = () => {
    row.push(cell);
    cell = "";
  };
  const endRow = () => {
    endCell();
    rows.push(row);
    row = [];
  };

  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (inQuotes) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += char;
      }
      continue;
    }
    if (char === '"') {
      inQuotes = true;
      continue;
    }
    if (char === delimiter) {
      endCell();
      continue;
    }
    if (char === "\n") {
      endRow();
      if (rows.length > cap) return { rows: rows.slice(0, cap), truncated: true };
      continue;
    }
    if (char !== "\r") cell += char;
  }

  if (cell.length > 0 || row.length > 0) endRow();
  if (rows.length > cap) return { rows: rows.slice(0, cap), truncated: true };
  return { rows, truncated: false };
};
