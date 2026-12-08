import ExcelJS from "exceljs";

const ink = "FF241939";
const purple = "FF452481";
const accent = "FF6741A5";
const fill = (argb) => ({ type: "pattern", pattern: "solid", fgColor: { argb } });
const metadataLabels = new Set(["report", "period", "timezone"]);
const totalHeader = /^total (working|break) hours/i;

function styleSheet(sheet) {
  const rows = [];
  let hasFormatting = false;
  sheet.eachRow((row) => {
    rows.push(row);
    if (row.height) hasFormatting = true;
    row.eachCell((cell) => {
      // Hyperlink fonts and number formats can be present even in a plain report.
      if (cell.font?.bold || cell.fill?.pattern === "solid"
        || Object.values(cell.border ?? {}).some((side) => side?.style) || cell.isMerged) {
        hasFormatting = true;
      }
    });
  });
  if (!rows.length || hasFormatting || sheet.columnCount === 0) return false;

  const first = rows[0];
  const metadata = rows.slice(1, 4).filter((row) =>
    row.cellCount === 2 && metadataLabels.has(row.getCell(1).text.trim().toLowerCase()));
  const hasTitle = first.actualCellCount === 1 && first.getCell(1).type === ExcelJS.ValueType.String
    && (metadata.length > 0 || rows[1]?.actualCellCount > 1);
  const header = hasTitle ? rows[metadata.length + 1] : first;
  const columnCount = sheet.columnCount;
  const widths = Array(columnCount).fill(10);
  const totalColumns = new Set();
  header?.eachCell((cell, col) => {
    if (totalHeader.test(cell.text)) totalColumns.add(col);
  });

  let dataRow = 0;
  for (const row of rows) {
    const isTitle = hasTitle && row === first;
    const isMetadata = metadata.includes(row);
    const isHeader = row === header;
    let isTotal = totalColumns.size > 0 && !isTitle && !isMetadata && !isHeader;
    if (isTotal) row.eachCell((cell, col) => {
      if (cell.text && !totalColumns.has(col)) isTotal = false;
    });
    const background = isTitle ? purple : isHeader ? accent : isTotal ? "FFEDE4FA"
      : isMetadata ? "FFF3EDF9" : dataRow++ % 2 ? "FFF7F4FC" : "FFFFFFFF";
    row.height = isTitle ? 29 : isHeader ? 33 : 21;
    for (let col = 1; col <= columnCount; col += 1) {
      const cell = row.getCell(col);
      if (!isTitle && !isMetadata) {
        for (const line of cell.text.split(/\r?\n/)) {
          widths[col - 1] = Math.max(widths[col - 1], Math.min(42, line.length + 3));
        }
      }
      cell.fill = fill(background);
      cell.font = {
        name: "Calibri", size: isTitle ? 16 : 11,
        bold: isTitle || isHeader || isTotal || (isMetadata && col === 1),
        color: { argb: isTitle || isHeader ? "FFFFFFFF" : cell.hyperlink ? "FF2459A5" : ink },
        underline: Boolean(cell.hyperlink),
      };
      cell.alignment = { ...cell.alignment, vertical: "middle", wrapText: !isTitle && !isMetadata };
    }
  }

  widths.forEach((width, index) => { sheet.getColumn(index + 1).width = width; });
  for (const row of rows) {
    if ((row === first && hasTitle) || metadata.includes(row)) continue;
    row.eachCell((cell, col) => {
      const available = Math.floor(widths[col - 1] * 0.85);
      const lines = cell.text.split(/\r?\n/).reduce((count, line) =>
        count + Math.max(1, Math.ceil(line.length / available)), 0);
      row.height = Math.max(row.height, Math.min(409, lines * 15 + 6));
    });
  }
  if (hasTitle && columnCount > 1) sheet.mergeCells(first.number, 1, first.number, columnCount);
  if (columnCount > 2) {
    for (const row of metadata) sheet.mergeCells(row.number, 2, row.number, columnCount);
  }
  if (!sheet.views?.length || sheet.views[0].state === "normal") {
    sheet.views = header
      ? [{ ...sheet.views?.[0], state: "frozen", ySplit: header.number, showGridLines: false }]
      : [{ ...sheet.views?.[0], state: "normal", showGridLines: false }];
  }
  return true;
}

export async function formatAgentReportWorkbook(bytes) {
  try {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(bytes);
    let styled = false;
    for (const sheet of workbook.worksheets) {
      if (styleSheet(sheet)) styled = true;
    }
    return styled ? Buffer.from(await workbook.xlsx.writeBuffer()) : bytes;
  } catch {
    // A formatting failure must never block the original report download.
    return bytes;
  }
}
