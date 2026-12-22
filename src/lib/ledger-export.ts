import {
  CAPEX_CATEGORIES,
  DEBT_CATEGORIES,
  DEPOSIT_CATEGORIES,
  OPEX_CATEGORIES,
  REVENUE_CATEGORIES,
} from "@/lib/finance";
import { TRANSACTION_CATEGORY_LABELS } from "@/types/database";
import type { Property, Transaction, Unit } from "@/types/database";

export interface LedgerExportLine {
  occurred_on: string;
  property_id: string;
  unit_id: string | null;
  type: "income" | "expense";
  category: string;
  amount_cents: number;
  description: string | null;
}

export interface AccountantProperty {
  id: string;
  name: string;
  address_line1?: string;
  address_line2?: string | null;
  city?: string;
  state?: string;
  postal_code?: string;
}

export interface AccountantMortgageNote {
  property_id: string;
  lender: string;
  payment_cents: number;
}

export interface AccountantExportOptions {
  year?: string | null;
  title?: string;
  mortgages?: AccountantMortgageNote[];
}

type TaxBucket =
  | "rental_income"
  | "operating_expense"
  | "capital_improvement"
  | "debt_service"
  | "security_deposit"
  | "other";

interface PropertyTotals {
  rentalIncome: number;
  operatingExpense: number;
  capitalImprovement: number;
  debtService: number;
  securityDeposit: number;
  otherIncome: number;
  otherExpense: number;
  lineCount: number;
}

const BUCKET_LABELS: Record<TaxBucket, string> = {
  rental_income: "Rental income",
  operating_expense: "Operating expense",
  capital_improvement: "Capital improvement (CapEx)",
  debt_service: "Mortgage / debt service",
  security_deposit: "Security deposit (not rental income)",
  other: "Other",
};

function csvCell(value: string): string {
  if (/[",\n\r]/.test(value)) {
    return `"${value.replaceAll('"', '""')}"`;
  }
  return value;
}

function dollars(cents: number): string {
  return (cents / 100).toFixed(2);
}

function money(cents: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(cents / 100);
}

function categoryLabel(category: string): string {
  return TRANSACTION_CATEGORY_LABELS[category] ?? category;
}

function unitLabel(
  unitId: string | null,
  units: Pick<Unit, "id" | "label">[],
): string {
  if (!unitId) return "Whole property";
  return units.find((u) => u.id === unitId)?.label ?? "Unit";
}

function formatDate(iso: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  const [y, m, d] = iso.split("-");
  return `${m}/${d}/${y}`;
}

function htmlEscape(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function propertyAddress(p: AccountantProperty): string {
  const street = [p.address_line1, p.address_line2].filter(Boolean).join(", ");
  const cityLine = [p.city, p.state, p.postal_code].filter(Boolean).join(" ");
  return [street, cityLine].filter(Boolean).join(", ");
}

function taxBucket(line: LedgerExportLine): TaxBucket {
  if ((DEPOSIT_CATEGORIES as readonly string[]).includes(line.category)) {
    return "security_deposit";
  }
  if ((REVENUE_CATEGORIES as readonly string[]).includes(line.category)) {
    return "rental_income";
  }
  if ((OPEX_CATEGORIES as readonly string[]).includes(line.category)) {
    return "operating_expense";
  }
  if ((CAPEX_CATEGORIES as readonly string[]).includes(line.category)) {
    return "capital_improvement";
  }
  if ((DEBT_CATEGORIES as readonly string[]).includes(line.category)) {
    return "debt_service";
  }
  return "other";
}

function emptyTotals(): PropertyTotals {
  return {
    rentalIncome: 0,
    operatingExpense: 0,
    capitalImprovement: 0,
    debtService: 0,
    securityDeposit: 0,
    otherIncome: 0,
    otherExpense: 0,
    lineCount: 0,
  };
}

function addToTotals(totals: PropertyTotals, line: LedgerExportLine) {
  totals.lineCount += 1;
  const bucket = taxBucket(line);
  if (bucket === "rental_income") totals.rentalIncome += line.amount_cents;
  else if (bucket === "operating_expense") {
    totals.operatingExpense += line.amount_cents;
  } else if (bucket === "capital_improvement") {
    totals.capitalImprovement += line.amount_cents;
  } else if (bucket === "debt_service") totals.debtService += line.amount_cents;
  else if (bucket === "security_deposit") {
    totals.securityDeposit += line.amount_cents;
  } else if (line.type === "income") totals.otherIncome += line.amount_cents;
  else totals.otherExpense += line.amount_cents;
}

function cashIn(t: PropertyTotals): number {
  return t.rentalIncome + t.otherIncome;
}

function cashOut(t: PropertyTotals): number {
  return (
    t.operatingExpense +
    t.capitalImprovement +
    t.debtService +
    t.otherExpense
  );
}

function filterLines(
  lines: LedgerExportLine[],
  year?: string | null,
): LedgerExportLine[] {
  return year ? lines.filter((t) => t.occurred_on.startsWith(year)) : [...lines];
}

function orderedProperties(
  properties: AccountantProperty[],
  lines: LedgerExportLine[],
): AccountantProperty[] {
  const known = [...properties].sort((a, b) => a.name.localeCompare(b.name));
  const knownIds = new Set(known.map((p) => p.id));
  const orphans = [
    ...new Set(
      lines.map((t) => t.property_id).filter((id) => !knownIds.has(id)),
    ),
  ].map((id) => ({ id, name: "Unknown property" }));
  return [...known, ...orphans];
}

function sectionLines(
  lines: LedgerExportLine[],
  propertyId: string,
): LedgerExportLine[] {
  return lines
    .filter((t) => t.property_id === propertyId)
    .sort((a, b) => {
      const byDate = a.occurred_on.localeCompare(b.occurred_on);
      if (byDate !== 0) return byDate;
      if (a.type !== b.type) return a.type === "income" ? -1 : 1;
      return a.category.localeCompare(b.category);
    });
}

function categoryRows(lines: LedgerExportLine[]) {
  const map = new Map<
    string,
    { category: string; bucket: TaxBucket; income: number; expense: number; deposit: number }
  >();
  for (const line of lines) {
    const key = `${line.category}|${line.type}`;
    const row = map.get(key) ?? {
      category: line.category,
      bucket: taxBucket(line),
      income: 0,
      expense: 0,
      deposit: 0,
    };
    if (taxBucket(line) === "security_deposit") row.deposit += line.amount_cents;
    else if (line.type === "income") row.income += line.amount_cents;
    else row.expense += line.amount_cents;
    map.set(key, row);
  }
  return [...map.values()].sort((a, b) =>
    categoryLabel(a.category).localeCompare(categoryLabel(b.category)),
  );
}

function mortgageNoteFor(
  propertyId: string,
  lines: LedgerExportLine[],
  mortgages: AccountantMortgageNote[] | undefined,
): string | null {
  const loans = (mortgages ?? []).filter((m) => m.property_id === propertyId);
  if (loans.length === 0) return null;
  const hasLedgerDebt = lines.some(
    (t) =>
      t.property_id === propertyId &&
      (DEBT_CATEGORIES as readonly string[]).includes(t.category),
  );
  if (hasLedgerDebt) return null;
  const monthly = loans.reduce((acc, m) => acc + m.payment_cents, 0);
  const lenders = loans.map((m) => m.lender).join(", ");
  return `Mortgage on file (${lenders}) — monthly payment ${money(monthly)}. These payments are not in the ledger unless they were posted as Mortgage / Debt Service.`;
}

/** Clear accountant CSV: summary first, then one labeled section per property. */
export function buildAccountantLedgerCsv(
  lines: LedgerExportLine[],
  properties: AccountantProperty[],
  units: Pick<Unit, "id" | "label" | "property_id">[],
  options: AccountantExportOptions = {},
): string {
  const year = options.year ?? null;
  const filtered = filterLines(lines, year);
  const sections = orderedProperties(properties, filtered);
  const out: string[] = [];
  const exportedOn = new Date().toLocaleDateString("en-US");
  const scope = year ? `Tax year ${year}` : "All dates in the ledger";

  out.push(csvCell(options.title ?? "REOS accountant ledger"));
  out.push(`Prepared for,Accountant`);
  out.push(`Exported on,${csvCell(exportedOn)}`);
  out.push(`Period,${csvCell(scope)}`);
  out.push(
    `How to read this file,${csvCell(
      "Each property is in its own section. Income and expenses are in separate columns. Security deposits are listed separately and are not counted as rental income. Amounts are US dollars.",
    )}`,
  );
  out.push("");

  out.push("PORTFOLIO SUMMARY — one row per property");
  out.push(
    [
      "Property",
      "Address",
      "Rental income ($)",
      "Operating expenses ($)",
      "Capital improvements ($)",
      "Mortgage / debt ($)",
      "Security deposits ($)",
      "Other income ($)",
      "Other expense ($)",
      "Net cash ($)",
      "Ledger lines",
    ].join(","),
  );

  const grand = emptyTotals();
  for (const property of sections) {
    const rows = sectionLines(filtered, property.id);
    const totals = emptyTotals();
    for (const line of rows) addToTotals(totals, line);
    addTotals(grand, totals);
    out.push(
      [
        csvCell(property.name),
        csvCell(propertyAddress(property)),
        dollars(totals.rentalIncome),
        dollars(totals.operatingExpense),
        dollars(totals.capitalImprovement),
        dollars(totals.debtService),
        dollars(totals.securityDeposit),
        dollars(totals.otherIncome),
        dollars(totals.otherExpense),
        dollars(cashIn(totals) - cashOut(totals)),
        String(totals.lineCount),
      ].join(","),
    );
  }
  out.push(
    [
      "ALL PROPERTIES",
      "",
      dollars(grand.rentalIncome),
      dollars(grand.operatingExpense),
      dollars(grand.capitalImprovement),
      dollars(grand.debtService),
      dollars(grand.securityDeposit),
      dollars(grand.otherIncome),
      dollars(grand.otherExpense),
      dollars(cashIn(grand) - cashOut(grand)),
      String(grand.lineCount),
    ].join(","),
  );
  out.push("");

  const detailHeader = [
    "Date",
    "Property",
    "Address",
    "Unit",
    "Income or Expense",
    "Category",
    "Tax treatment",
    "Income ($)",
    "Expense ($)",
    "Security deposit ($)",
    "Description",
  ].join(",");

  for (const property of sections) {
    const rows = sectionLines(filtered, property.id);
    const totals = emptyTotals();
    for (const line of rows) addToTotals(totals, line);
    const address = propertyAddress(property);

    out.push(`PROPERTY,${csvCell(property.name)}`);
    if (address) out.push(`Address,${csvCell(address)}`);
    const note = mortgageNoteFor(property.id, filtered, options.mortgages);
    if (note) out.push(`Note,${csvCell(note)}`);
    out.push("");

    out.push("CATEGORY TOTALS FOR THIS PROPERTY");
    out.push(
      [
        "Category",
        "Tax treatment",
        "Income ($)",
        "Expense ($)",
        "Security deposit ($)",
      ].join(","),
    );
    if (rows.length === 0) {
      out.push("No ledger lines for this property in this period.");
    } else {
      for (const row of categoryRows(rows)) {
        out.push(
          [
            csvCell(categoryLabel(row.category)),
            csvCell(BUCKET_LABELS[row.bucket]),
            row.income ? dollars(row.income) : "",
            row.expense ? dollars(row.expense) : "",
            row.deposit ? dollars(row.deposit) : "",
          ].join(","),
        );
      }
    }
    out.push("");

    out.push("LINE-BY-LINE LEDGER FOR THIS PROPERTY");
    out.push(detailHeader);
    for (const t of rows) {
      const bucket = taxBucket(t);
      const isDeposit = bucket === "security_deposit";
      out.push(
        [
          formatDate(t.occurred_on),
          csvCell(property.name),
          csvCell(address),
          csvCell(unitLabel(t.unit_id, units)),
          isDeposit
            ? "Security deposit"
            : t.type === "income"
              ? "Income"
              : "Expense",
          csvCell(categoryLabel(t.category)),
          csvCell(BUCKET_LABELS[bucket]),
          !isDeposit && t.type === "income" ? dollars(t.amount_cents) : "",
          !isDeposit && t.type === "expense" ? dollars(t.amount_cents) : "",
          isDeposit ? dollars(t.amount_cents) : "",
          csvCell(t.description ?? ""),
        ].join(","),
      );
    }
    out.push(
      [
        "",
        csvCell(`${property.name} TOTALS`),
        "",
        "",
        "",
        "",
        "",
        dollars(cashIn(totals)),
        dollars(cashOut(totals)),
        dollars(totals.securityDeposit),
        csvCell(
          `Rental income ${dollars(totals.rentalIncome)} · Net cash ${dollars(cashIn(totals) - cashOut(totals))} · ${totals.lineCount} lines`,
        ),
      ].join(","),
    );
    out.push("");
    out.push("");
  }

  if (filtered.length === 0) {
    out.push("No ledger lines found for this export.");
  }

  return `${out.join("\n")}\n`;
}

function addTotals(target: PropertyTotals, add: PropertyTotals) {
  target.rentalIncome += add.rentalIncome;
  target.operatingExpense += add.operatingExpense;
  target.capitalImprovement += add.capitalImprovement;
  target.debtService += add.debtService;
  target.securityDeposit += add.securityDeposit;
  target.otherIncome += add.otherIncome;
  target.otherExpense += add.otherExpense;
  target.lineCount += add.lineCount;
}

/** Printable report an accountant can read or save as PDF. */
export function buildAccountantLedgerHtml(
  lines: LedgerExportLine[],
  properties: AccountantProperty[],
  units: Pick<Unit, "id" | "label" | "property_id">[],
  options: AccountantExportOptions = {},
): string {
  const year = options.year ?? null;
  const filtered = filterLines(lines, year);
  const sections = orderedProperties(properties, filtered);
  const exportedOn = new Date().toLocaleDateString("en-US");
  const scope = year ? `Tax year ${year}` : "All dates in the ledger";
  const grand = emptyTotals();

  const summaryRows = sections
    .map((property) => {
      const rows = sectionLines(filtered, property.id);
      const totals = emptyTotals();
      for (const line of rows) addToTotals(totals, line);
      addTotals(grand, totals);
      return `<tr>
        <td>${htmlEscape(property.name)}</td>
        <td>${htmlEscape(propertyAddress(property) || "—")}</td>
        <td class="num">${money(totals.rentalIncome)}</td>
        <td class="num">${money(totals.operatingExpense)}</td>
        <td class="num">${money(totals.capitalImprovement)}</td>
        <td class="num">${money(totals.debtService)}</td>
        <td class="num">${money(totals.securityDeposit)}</td>
        <td class="num">${money(cashIn(totals) - cashOut(totals))}</td>
      </tr>`;
    })
    .join("");

  const propertyBlocks = sections
    .map((property) => {
      const rows = sectionLines(filtered, property.id);
      const totals = emptyTotals();
      for (const line of rows) addToTotals(totals, line);
      const address = propertyAddress(property);
      const note = mortgageNoteFor(property.id, filtered, options.mortgages);
      const cats = categoryRows(rows)
        .map(
          (row) => `<tr>
            <td>${htmlEscape(categoryLabel(row.category))}</td>
            <td>${htmlEscape(BUCKET_LABELS[row.bucket])}</td>
            <td class="num">${row.income ? money(row.income) : "—"}</td>
            <td class="num">${row.expense ? money(row.expense) : "—"}</td>
            <td class="num">${row.deposit ? money(row.deposit) : "—"}</td>
          </tr>`,
        )
        .join("");
      const detail = rows
        .map((t) => {
          const bucket = taxBucket(t);
          const isDeposit = bucket === "security_deposit";
          const kind = isDeposit
            ? "Security deposit"
            : t.type === "income"
              ? "Income"
              : "Expense";
          return `<tr>
            <td>${htmlEscape(formatDate(t.occurred_on))}</td>
            <td>${htmlEscape(unitLabel(t.unit_id, units))}</td>
            <td>${htmlEscape(kind)}</td>
            <td>${htmlEscape(categoryLabel(t.category))}</td>
            <td class="num">${!isDeposit && t.type === "income" ? money(t.amount_cents) : "—"}</td>
            <td class="num">${!isDeposit && t.type === "expense" ? money(t.amount_cents) : "—"}</td>
            <td class="num">${isDeposit ? money(t.amount_cents) : "—"}</td>
            <td>${htmlEscape(t.description ?? "")}</td>
          </tr>`;
        })
        .join("");

      return `<section class="property">
        <h2>${htmlEscape(property.name)}</h2>
        <p class="muted">${htmlEscape(address || "No address on file")}</p>
        ${note ? `<p class="note">${htmlEscape(note)}</p>` : ""}
        <h3>Category totals</h3>
        <table>
          <thead><tr><th>Category</th><th>Tax treatment</th><th>Income</th><th>Expense</th><th>Deposit</th></tr></thead>
          <tbody>${cats || `<tr><td colspan="5">No ledger lines for this property in this period.</td></tr>`}</tbody>
        </table>
        <h3>Line-by-line ledger</h3>
        <table>
          <thead><tr><th>Date</th><th>Unit</th><th>Income or Expense</th><th>Category</th><th>Income</th><th>Expense</th><th>Deposit</th><th>Description</th></tr></thead>
          <tbody>${detail || `<tr><td colspan="8">No ledger lines for this property in this period.</td></tr>`}</tbody>
          <tfoot><tr>
            <td colspan="4"><strong>${htmlEscape(property.name)} totals</strong></td>
            <td class="num"><strong>${money(cashIn(totals))}</strong></td>
            <td class="num"><strong>${money(cashOut(totals))}</strong></td>
            <td class="num"><strong>${money(totals.securityDeposit)}</strong></td>
            <td>Net cash ${money(cashIn(totals) - cashOut(totals))}</td>
          </tr></tfoot>
        </table>
      </section>`;
    })
    .join("");

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${htmlEscape(options.title ?? "REOS accountant ledger")}</title>
  <style>
    body { font-family: Georgia, "Times New Roman", serif; color: #111; margin: 24px; }
    h1 { font-size: 22px; margin: 0 0 8px; }
    h2 { font-size: 18px; margin: 0 0 4px; }
    h3 { font-size: 14px; margin: 16px 0 6px; }
    p { margin: 0 0 8px; }
    .muted { color: #444; }
    .note { background: #fff7d6; padding: 8px; border: 1px solid #e6d38a; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 12px; font-size: 12px; }
    th, td { border: 1px solid #ccc; padding: 6px 8px; text-align: left; vertical-align: top; }
    th { background: #f3f4f6; }
    .num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
    .property { page-break-before: always; }
    .cover { page-break-after: always; }
    @media print { body { margin: 12px; } }
  </style>
</head>
<body>
  <div class="cover">
    <h1>${htmlEscape(options.title ?? "REOS accountant ledger")}</h1>
    <p>Prepared for the accountant · Exported ${htmlEscape(exportedOn)}</p>
    <p><strong>Period:</strong> ${htmlEscape(scope)}</p>
    <p>Each property is listed separately. Income and expenses are in separate columns. Security deposits are not counted as rental income.</p>
    <h2>Portfolio summary</h2>
    <table>
      <thead>
        <tr>
          <th>Property</th><th>Address</th><th>Rental income</th><th>Operating expenses</th>
          <th>CapEx</th><th>Mortgage / debt</th><th>Deposits</th><th>Net cash</th>
        </tr>
      </thead>
      <tbody>
        ${summaryRows}
        <tr>
          <td><strong>All properties</strong></td>
          <td></td>
          <td class="num"><strong>${money(grand.rentalIncome)}</strong></td>
          <td class="num"><strong>${money(grand.operatingExpense)}</strong></td>
          <td class="num"><strong>${money(grand.capitalImprovement)}</strong></td>
          <td class="num"><strong>${money(grand.debtService)}</strong></td>
          <td class="num"><strong>${money(grand.securityDeposit)}</strong></td>
          <td class="num"><strong>${money(cashIn(grand) - cashOut(grand))}</strong></td>
        </tr>
      </tbody>
    </table>
  </div>
  ${propertyBlocks}
</body>
</html>`;
}

export function downloadTextFile(filename: string, contents: string) {
  const blob = new Blob(["\uFEFF", contents], {
    type: "text/csv;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function openPrintableReport(html: string) {
  const win = window.open("", "_blank");
  if (!win) return false;
  win.document.open();
  win.document.write(html);
  win.document.close();
  win.focus();
  win.print();
  return true;
}

export function toLedgerExportLines(
  transactions: Transaction[],
): LedgerExportLine[] {
  return transactions.map((t) => ({
    occurred_on: t.occurred_on,
    property_id: t.property_id,
    unit_id: t.unit_id,
    type: t.type,
    category: t.category,
    amount_cents: t.amount_cents,
    description: t.description,
  }));
}

export function toAccountantProperties(
  properties: Property[],
): AccountantProperty[] {
  return properties.map((p) => ({
    id: p.id,
    name: p.name,
    address_line1: p.address_line1,
    address_line2: p.address_line2,
    city: p.city,
    state: p.state,
    postal_code: p.postal_code,
  }));
}
