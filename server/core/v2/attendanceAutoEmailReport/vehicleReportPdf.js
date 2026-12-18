import PDFDocument from "pdfkit";
import { isNwTech, nwTechLogo } from "../../../utils/branding.js";
import { allWaveLogo, fillWaveIqPdfHeader, isAllWave, readReportLogo, reportBrandName } from "../../../utils/reportBranding.js";

const MARGIN = 28;
const INK = "#263345";
const HEADER = "#465fc2";
const RULE = "#dce4f0";
const LINK = "#255aca";
const A4_COLUMN_LIMIT = 10;

const CHECK_IN_SNAPSHOT = "Check-In Snapshot";

export const isSnapshotColumn = (header) => header === CHECK_IN_SNAPSHOT || header === "Check-Out Snapshot";

function reportLogo() {
  try {
    if (isNwTech()) return nwTechLogo(true);
    if (isAllWave()) return allWaveLogo(true);
    return readReportLogo("videoraiq-logo-white.png");
  } catch {
    return null;
  }
}

function renderPdf(doc, details, headers, [title, period, timezone]) {
  const width = doc.page.width - MARGIN * 2;
  const bottom = doc.page.height - MARGIN - 22;
  let page = 0;
  let y = 0;

  const newPage = () => {
    if (page) doc.addPage();
    page += 1;
    y = MARGIN;
    doc.fillColor("#5a6880").font("Helvetica").fontSize(8)
      .text("Page " + page, MARGIN, bottom + 7, { width, align: "right", lineBreak: false });
  };

  const sectionTitle = (label) => {
    doc.fillColor(INK).font("Helvetica-Bold").fontSize(12).text(label, MARGIN, y, { width });
    y += 20;
  };

  function table(headers, weights, label, summary = false) {
    const sum = weights.reduce((total, weight) => total + weight, 0);
    const widths = weights.map((weight) => width * weight / sum);

    const prepareRow = (cells, kind) => {
      const isHeader = kind === "header";
      const font = isHeader ? "Helvetica-Bold" : "Helvetica";
      const size = summary ? (isHeader ? 9 : 10) : kind === "crossing" ? 7 : 7.5;
      const values = cells.map((value, index) => {
        const link = kind !== "header" && isSnapshotColumn(headers[index]) && value ? value : undefined;
        const formattedValue = summary && typeof value === "number" ? value.toLocaleString("en-US") : value;
        return { link, text: String(link ? "View Image" : formattedValue === "" || formattedValue == null ? "--" : formattedValue) };
      });
      doc.font(font).fontSize(size);
      const height = Math.min(140, Math.max(summary ? 22 : 17, ...values.map(({ text }, index) =>
        doc.heightOfString(text, { width: widths[index] - 10 }) + 8)));
      return { height, draw() {
        let x = MARGIN;
        values.forEach(({ link, text }, index) => {
          const custody = kind === "visit" && headers[index] === "Status";
          const fill = isHeader ? HEADER : kind === "crossing" || summary ? "#f4f7fb" : "#ebeff6";
          doc.rect(x, y, widths[index], height).fillAndStroke(fill, RULE);
          doc.fillColor(kind === "header" ? "white" : link ? LINK
            : custody ? (text === "In custody" ? "#a85e0c" : "#1f7354") : INK)
            .font(custody ? "Helvetica-Bold" : font).fontSize(size)
            .text(text, x + 5, y + 4, {
              width: widths[index] - 10, height: height - 6, ellipsis: true,
              ...(link ? { link } : {}),
            });
          x += widths[index];
        });
        y += height;
      } };
    };

    const header = prepareRow(headers.map((column) => isSnapshotColumn(column)
      ? column.replace(" Snapshot", "\nSnapshot") : column), "header");
    const begin = (continuation = false) => {
      sectionTitle(continuation ? label + " (continued)" : label);
      header.draw();
    };
    const ensureSpace = (height) => {
      if (y + height <= bottom) return false;
      newPage();
      begin(true);
      return true;
    };
    return { prepareRow, begin, ensureSpace };
  }

  newPage();
  const bannerHeight = 83;
  if (!fillWaveIqPdfHeader(doc, MARGIN, y, width, bannerHeight, 6)) {
    const purple = isNwTech() ? "#081a35" : "#29065b";
    doc.roundedRect(MARGIN, y, width, bannerHeight, 6).fill(purple);
  }
  const logo = reportLogo();
  if (logo) {
    doc.image(logo, MARGIN + 22, y + 22, { fit: [143, 40], align: "center", valign: "center" });
  } else {
    doc.fillColor("white").font("Helvetica-Bold").fontSize(17)
      .text(reportBrandName(), MARGIN + 22, y + 32, { width: 143 });
  }
  const dividerX = MARGIN + 182;
  doc.lineWidth(0.5).strokeColor("#798ddd").moveTo(dividerX, y + 18).lineTo(dividerX, y + 66).stroke();
  doc.fillColor("white").font("Helvetica-Bold").fontSize(17)
    .text(title, dividerX + 22, y + 24, { width: width - 214 });
  doc.fillColor("#e0e8ff").font("Helvetica").fontSize(9)
    .text([period, timezone, details.rowCount + " vehicle visits"].join("  |  "),
      dividerX + 22, y + 49, { width: width - 214 });
  y += bannerHeight + 18;
  if (details.locationNames?.length) {
    doc.fillColor(INK).font("Helvetica-Bold").fontSize(10)
      .text("Locations: " + details.locationNames.join(", "), MARGIN, y, { width });
    y = doc.y;
  }

  for (const { title: label, headers: columns, rows } of details.summary) {
    if (y + 92 > bottom) newPage();
    else y += 18;
    const { prepareRow, begin, ensureSpace } = table(columns, columns.map((_, index) => index === 0 ? 2 : 1), label, true);
    begin();
    for (const cells of rows) {
      const row = prepareRow(cells, "visit");
      ensureSpace(row.height);
      row.draw();
    }
  }

  if (y + 100 > bottom) newPage();
  else y += 18;

  const columns = ["S.No", ...headers];
  const weights = [0.42, ...headers.map((column) =>
    column === "Status" || column === "Carried Forward" ? 0.72
      : column.endsWith(" Time") ? 1.2
      : isSnapshotColumn(column) ? 0.85
      : /Camera|Location/.test(column) ? 1.35 : 1)];
  const { prepareRow, begin, ensureSpace } = table(columns, weights, "Vehicle logs");
  begin();
  if (!details.vehicleVisits.length) {
    doc.fillColor(INK).font("Helvetica").fontSize(9).text("No vehicle records in this period.", MARGIN, y + 8);
  }
  details.vehicleVisits.forEach(({ cells, crossings }, index) => {
    const parent = prepareRow([index + 1, ...cells], "visit");
    const children = crossings.map((crossing) => prepareRow(["", ...crossing], "crossing"));
    ensureSpace(parent.height + (children[0]?.height || 0));
    parent.draw();
    for (const child of children) {
      if (ensureSpace(child.height)) parent.draw();
      child.draw();
    }
  });
}

export function vehicleReportPdf(details, heading) {
  const { headers } = details.sections.find((section) => section.title === "Vehicle visits");
  return new Promise((resolve, reject) => {
    const size = headers.length > A4_COLUMN_LIMIT ? "A3" : "A4";
    const doc = new PDFDocument({ size, layout: "landscape", margin: MARGIN });
    const chunks = [];
    doc.on("data", (chunk) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    renderPdf(doc, details, headers, heading);
    doc.end();
  });
}
