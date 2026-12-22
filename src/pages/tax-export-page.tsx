import * as React from "react";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { useOpsLists } from "@/hooks/use-ops";
import {
  CAPEX_CATEGORIES,
  DEBT_CATEGORIES,
  DEPOSIT_CATEGORIES,
  OPEX_CATEGORIES,
  REVENUE_CATEGORIES,
} from "@/lib/finance";
import {
  buildAccountantLedgerCsv,
  buildAccountantLedgerHtml,
  downloadTextFile,
  openPrintableReport,
  propertyAddress,
  toAccountantProperties,
  toLedgerExportLines,
} from "@/lib/ledger-export";
import { formatCents } from "@/lib/money";
import { useToast } from "@/components/ui/toast";

function sumCategory(
  lines: { category: string; amount_cents: number; type: string }[],
  categories: readonly string[],
  type?: "income" | "expense",
) {
  return lines
    .filter(
      (t) =>
        categories.includes(t.category) && (type ? t.type === type : true),
    )
    .reduce((acc, t) => acc + t.amount_cents, 0);
}

export function TaxExportPage() {
  const { transactions, properties, mortgages, units } = useOpsLists();
  const { toast } = useToast();
  const year = new Date().getFullYear();
  const [selectedYear, setSelectedYear] = React.useState(String(year));

  const yearOptions = React.useMemo(() => {
    const years = new Set<string>([String(year), String(year - 1), String(year - 2)]);
    for (const t of transactions) {
      if (t.occurred_on.length >= 4) years.add(t.occurred_on.slice(0, 4));
    }
    return [...years].sort((a, b) => b.localeCompare(a));
  }, [transactions, year]);

  const rows = transactions.filter((t) =>
    t.occurred_on.startsWith(selectedYear),
  );

  const exportArgs = {
    lines: toLedgerExportLines(transactions),
    properties: toAccountantProperties(properties),
    units: units.map((u) => ({
      id: u.id,
      label: u.label,
      property_id: u.property_id,
    })),
    options: {
      year: selectedYear,
      title: `REOS accountant ledger — ${selectedYear}`,
      mortgages: mortgages.map((m) => ({
        property_id: m.property_id,
        lender: m.lender,
        payment_cents: m.payment_cents,
      })),
    },
  };

  function downloadAccountantCsv() {
    const csv = buildAccountantLedgerCsv(
      exportArgs.lines,
      exportArgs.properties,
      exportArgs.units,
      exportArgs.options,
    );
    downloadTextFile(`reos-accountant-ledger-${selectedYear}.csv`, csv);
    toast({
      title: "Accountant ledger downloaded",
      description:
        "Open in Excel. Each property has its own summary, category totals, and line-by-line list.",
      variant: "success",
    });
  }

  function printAccountantReport() {
    const html = buildAccountantLedgerHtml(
      exportArgs.lines,
      exportArgs.properties,
      exportArgs.units,
      exportArgs.options,
    );
    const opened = openPrintableReport(html);
    if (!opened) {
      toast({
        title: "Pop-up blocked",
        description: "Allow pop-ups, then tap Print report again. You can save it as a PDF.",
        variant: "destructive",
      });
      return;
    }
    toast({
      title: "Printable report opened",
      description: "Use Print, then Save as PDF if your accountant wants a PDF.",
      variant: "success",
    });
  }

  const byProperty = properties
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((p) => {
      const lines = rows.filter((t) => t.property_id === p.id);
      const rentalIncome = sumCategory(lines, REVENUE_CATEGORIES, "income");
      const operating = sumCategory(lines, OPEX_CATEGORIES, "expense");
      const capex = sumCategory(lines, CAPEX_CATEGORIES, "expense");
      const debt = sumCategory(lines, DEBT_CATEGORIES, "expense");
      const deposits = sumCategory(lines, DEPOSIT_CATEGORIES);
      return {
        p,
        count: lines.length,
        rentalIncome,
        operating,
        capex,
        debt,
        deposits,
        net: rentalIncome - operating - capex - debt,
      };
    });

  return (
    <div className="space-y-4">
      <PageHeader
        title="Accountant export"
        description="A clear year-end packet: each property separate, income and expenses labeled with amounts."
        action={
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={printAccountantReport}>
              Print / PDF
            </Button>
            <Button size="sm" onClick={downloadAccountantCsv}>
              Download CSV
            </Button>
          </div>
        }
      />

      <Card>
        <CardContent className="space-y-3 p-4 text-sm">
          <p className="font-medium">What your accountant gets</p>
          <ul className="list-disc space-y-1 pl-5 text-[var(--color-muted-foreground)]">
            <li>A portfolio summary with one row per property and address</li>
            <li>Each property in its own section — nothing mixed together</li>
            <li>Category totals (rent, repairs, insurance, mortgage, and so on)</li>
            <li>
              Every ledger line with date, unit,{" "}
              <span className="font-medium text-[var(--color-foreground)]">
                Income
              </span>{" "}
              or{" "}
              <span className="font-medium text-[var(--color-foreground)]">
                Expense
              </span>
              , category, and amount
            </li>
            <li>Security deposits listed separately so they are not treated as rent</li>
          </ul>
          <p className="text-xs text-[var(--color-muted-foreground)]">
            Download the CSV for Excel, or Print / PDF for a readable packet.
          </p>
        </CardContent>
      </Card>

      <label className="flex items-center gap-2 text-sm">
        Tax year
        <select
          className="h-11 rounded-md border bg-white px-3"
          value={selectedYear}
          onChange={(e) => setSelectedYear(e.target.value)}
        >
          {yearOptions.map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
        </select>
      </label>

      <ul className="space-y-3">
        {byProperty.map(
          ({ p, count, rentalIncome, operating, capex, debt, deposits, net }) => (
            <li key={p.id}>
              <Card>
                <CardContent className="space-y-1 p-4 text-sm">
                  <p className="font-semibold">{p.name}</p>
                  <p className="text-[var(--color-muted-foreground)]">
                    {propertyAddress(p) || "No address on file"} · {count}{" "}
                    ledger lines in {selectedYear}
                  </p>
                  <p>Rental income {formatCents(rentalIncome)}</p>
                  <p>Operating expenses {formatCents(operating)}</p>
                  <p>Capital improvements {formatCents(capex)}</p>
                  <p>Mortgage / debt {formatCents(debt)}</p>
                  {deposits > 0 ? (
                    <p>Security deposits {formatCents(deposits)} (not income)</p>
                  ) : null}
                  <p className="font-medium">Net cash {formatCents(net)}</p>
                </CardContent>
              </Card>
            </li>
          ),
        )}
      </ul>
    </div>
  );
}
