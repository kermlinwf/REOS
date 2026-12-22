import * as React from "react";
import { format, parseISO } from "date-fns";
import { Plus, Upload } from "lucide-react";
import { Link } from "react-router-dom";
import { useAuth } from "@/contexts/auth-context";
import {
  createTransaction,
  deleteTransaction,
  updateTransaction,
  uploadReceipt,
  useProperties,
  useTransactions,
  useUnits,
} from "@/hooks/use-data";
import {
  OPEX_CATEGORIES,
  REVENUE_CATEGORIES,
  CAPEX_CATEGORIES,
  DEBT_CATEGORIES,
  DEPOSIT_CATEGORIES,
} from "@/lib/finance";
import {
  buildAccountantLedgerCsv,
  downloadTextFile,
  toAccountantProperties,
  toLedgerExportLines,
} from "@/lib/ledger-export";
import { useOpsLists } from "@/hooks/use-ops";
import { formatCents, parseDollarsInput } from "@/lib/money";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { confirmDelete, RowActions } from "@/components/row-actions";
import {
  TRANSACTION_CATEGORY_LABELS,
  type Transaction,
  type TransactionType,
  type TransactionWithProperty,
} from "@/types/database";

const ALL_CATEGORIES = [
  ...REVENUE_CATEGORIES,
  ...DEPOSIT_CATEGORIES,
  ...OPEX_CATEGORIES,
  ...CAPEX_CATEGORIES,
  ...DEBT_CATEGORIES,
] as const;

type UnitFilter = "all" | "property" | string;

export function TransactionsPage() {
  const { user } = useAuth();
  const properties = useProperties();
  const units = useUnits();
  const { mortgages } = useOpsLists();
  const { data, loading, error, reload } = useTransactions();
  const { toast } = useToast();
  const [open, setOpen] = React.useState(false);
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [file, setFile] = React.useState<File | null>(null);
  const [typeFilter, setTypeFilter] = React.useState<"all" | TransactionType>(
    "all",
  );
  const [propertyFilter, setPropertyFilter] = React.useState("all");
  const [unitFilter, setUnitFilter] = React.useState<UnitFilter>("all");
  const [form, setForm] = React.useState({
    property_id: "",
    unit_id: "",
    type: "income" as TransactionType,
    category: "rent",
    amount: "",
    occurred_on: new Date().toISOString().slice(0, 10),
    description: "",
  });

  const formUnits = units.data.filter((u) => u.property_id === form.property_id);
  const filterUnits =
    propertyFilter === "all"
      ? units.data
      : units.data.filter((u) => u.property_id === propertyFilter);

  function unitLabel(unitId: string | null | undefined) {
    if (!unitId) return "Property-level";
    return units.data.find((u) => u.id === unitId)?.label ?? "Unit";
  }

  function startEdit(t: Transaction) {
    setEditingId(t.id);
    setOpen(true);
    setFile(null);
    setForm({
      property_id: t.property_id,
      unit_id: t.unit_id ?? "",
      type: t.type,
      category: t.category,
      amount: String(t.amount_cents / 100),
      occurred_on: t.occurred_on,
      description: t.description ?? "",
    });
  }

  function resetForm() {
    setOpen(false);
    setEditingId(null);
    setFile(null);
    setForm({
      property_id: "",
      unit_id: "",
      type: "income",
      category: "rent",
      amount: "",
      occurred_on: new Date().toISOString().slice(0, 10),
      description: "",
    });
  }

  const rows = React.useMemo(() => {
    let list = [...data];
    if (typeFilter !== "all") {
      list = list.filter((t) => t.type === typeFilter);
    }
    if (propertyFilter !== "all") {
      list = list.filter((t) => t.property_id === propertyFilter);
    }
    if (unitFilter === "property") {
      list = list.filter((t) => !t.unit_id);
    } else if (unitFilter !== "all") {
      list = list.filter((t) => t.unit_id === unitFilter);
    }
    list.sort((a, b) => b.occurred_on.localeCompare(a.occurred_on));
    return list;
  }, [data, typeFilter, propertyFilter, unitFilter]);

  const summary = React.useMemo(() => {
    let incomeCents = 0;
    let expenseCents = 0;
    for (const t of rows) {
      if (t.type === "income") incomeCents += t.amount_cents;
      else expenseCents += t.amount_cents;
    }
    return {
      incomeCents,
      expenseCents,
      netCents: incomeCents - expenseCents,
    };
  }, [rows]);

  const rowsByMonth = React.useMemo(() => {
    const map = new Map<string, TransactionWithProperty[]>();
    for (const t of rows) {
      const monthKey = t.occurred_on.slice(0, 7);
      const bucket = map.get(monthKey) ?? [];
      bucket.push(t);
      map.set(monthKey, bucket);
    }
    return [...map.entries()].sort(([a], [b]) => b.localeCompare(a));
  }, [rows]);

  const unitFilterHidesPropertyBills =
    unitFilter !== "all" && unitFilter !== "property";

  async function onCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!user) return;
    const amount = parseDollarsInput(form.amount);
    if (amount === null) {
      toast({ title: "Enter a valid amount", variant: "destructive" });
      return;
    }
    const unit_id = form.unit_id || null;
    setSaving(true);
    try {
      let receipt_path: string | null = null;
      if (file) {
        receipt_path = await uploadReceipt(user.id, file);
      }
      if (editingId) {
        await updateTransaction(editingId, {
          property_id: form.property_id,
          unit_id,
          type: form.type,
          category: form.category,
          amount_cents: amount,
          occurred_on: form.occurred_on,
          description: form.description || null,
          ...(receipt_path ? { receipt_path } : {}),
        });
        toast({ title: "Transaction updated", variant: "success" });
      } else {
        await createTransaction(
          {
            property_id: form.property_id,
            unit_id,
            lease_id: null,
            type: form.type,
            category: form.category,
            amount_cents: amount,
            occurred_on: form.occurred_on,
            description: form.description || null,
            receipt_path,
          },
          user.id,
        );
        toast({ title: "Transaction recorded", variant: "success" });
      }
      resetForm();
      reload();
    } catch (err) {
      toast({
        title: "Could not save",
        description: err instanceof Error ? err.message : "Unknown error",
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  }

  async function onDelete(id: string) {
    if (!confirmDelete("ledger entry")) return;
    try {
      await deleteTransaction(id);
      toast({ title: "Transaction deleted", variant: "success" });
      if (editingId === id) resetForm();
      reload();
    } catch (err) {
      toast({
        title: "Could not delete",
        description: err instanceof Error ? err.message : "Unknown error",
        variant: "destructive",
      });
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1
            className="text-2xl font-semibold"
            style={{ fontFamily: "var(--font-display)" }}
          >
            Ledger
          </h1>
          <p className="text-sm text-[var(--color-muted-foreground)]">
            Newest first, grouped by month. Green is money in; everything else
            is money out.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              const csv = buildAccountantLedgerCsv(
                toLedgerExportLines(data),
                toAccountantProperties(properties.data),
                units.data.map((u) => ({
                  id: u.id,
                  label: u.label,
                  property_id: u.property_id,
                })),
                {
                  title: "REOS accountant ledger — full ledger",
                  mortgages: mortgages.map((m) => ({
                    property_id: m.property_id,
                    lender: m.lender,
                    payment_cents: m.payment_cents,
                  })),
                },
              );
              const day = new Date().toISOString().slice(0, 10);
              downloadTextFile(`reos-accountant-ledger-${day}.csv`, csv);
              toast({
                title: "Accountant ledger downloaded",
                description:
                  "Properties separated · income and expenses in clear columns.",
                variant: "success",
              });
            }}
            disabled={data.length === 0}
          >
            Export for accountant
          </Button>
          <Button asChild size="sm" variant="outline">
            <Link to="/ledger-import">Import CSV</Link>
          </Button>
          <Button
            onClick={() => {
              resetForm();
              setOpen((v) => !v);
            }}
            size="sm"
          >
            <Plus className="h-4 w-4" />
            Add
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {(["all", "income", "expense"] as const).map((t) => (
          <Button
            key={t}
            size="sm"
            variant={typeFilter === t ? "default" : "outline"}
            onClick={() => setTypeFilter(t)}
          >
            {t === "all" ? "All" : t === "income" ? "Income" : "Expense"}
          </Button>
        ))}
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="filter-property">Property</Label>
          <select
            id="filter-property"
            className="flex h-11 w-full rounded-md border border-[var(--color-border)] bg-white px-3 text-sm"
            value={propertyFilter}
            onChange={(e) => {
              setPropertyFilter(e.target.value);
              setUnitFilter("all");
            }}
          >
            <option value="all">All properties</option>
            {properties.data.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="filter-unit">Unit</Label>
          <select
            id="filter-unit"
            className="flex h-11 w-full rounded-md border border-[var(--color-border)] bg-white px-3 text-sm"
            value={unitFilter}
            onChange={(e) => setUnitFilter(e.target.value)}
          >
            <option value="all">All units</option>
            <option value="property">Property-level only</option>
            {filterUnits.map((u) => (
              <option key={u.id} value={u.id}>
                {propertyFilter === "all"
                  ? `${properties.data.find((p) => p.id === u.property_id)?.name ?? "Property"} · ${u.label}`
                  : u.label}
              </option>
            ))}
          </select>
          {unitFilterHidesPropertyBills ? (
            <p className="text-xs text-amber-800">
              This unit filter hides building-wide bills (insurance, mortgage,
              recurring). Choose “All units” or “Property-level only” to see
              those.
            </p>
          ) : null}
        </div>
      </div>

      {rows.length > 0 ? (
        <Card>
          <CardContent className="grid grid-cols-3 gap-2 p-4 text-center text-sm">
            <div>
              <p className="text-xs text-[var(--color-muted-foreground)]">
                Income
              </p>
              <p className="font-semibold tabular-nums text-[var(--color-success)]">
                {formatCents(summary.incomeCents)}
              </p>
            </div>
            <div>
              <p className="text-xs text-[var(--color-muted-foreground)]">
                Expenses
              </p>
              <p className="font-semibold tabular-nums">
                {formatCents(summary.expenseCents)}
              </p>
            </div>
            <div>
              <p className="text-xs text-[var(--color-muted-foreground)]">
                Net
              </p>
              <p
                className={`font-semibold tabular-nums ${
                  summary.netCents >= 0
                    ? "text-[var(--color-success)]"
                    : "text-red-700"
                }`}
              >
                {formatCents(summary.netCents)}
              </p>
            </div>
          </CardContent>
        </Card>
      ) : null}

      {open ? (
        <Card>
          <CardHeader>
            <CardTitle>
              {editingId ? "Edit transaction" : "New transaction"}
            </CardTitle>
            <CardDescription>
              Assign a unit for unit-specific costs (repairs, rent). Leave blank
              for whole-property items (insurance, mortgage).
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form
              className="grid gap-3 sm:grid-cols-2"
              onSubmit={(e) => void onCreate(e)}
            >
              <div className="space-y-1.5">
                <Label htmlFor="property_id">Property</Label>
                <select
                  id="property_id"
                  required
                  className="flex h-11 w-full rounded-md border border-[var(--color-border)] bg-white px-3 text-sm"
                  value={form.property_id}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      property_id: e.target.value,
                      unit_id: "",
                    })
                  }
                >
                  <option value="">Select…</option>
                  {properties.data.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="unit_id">Unit (optional)</Label>
                <select
                  id="unit_id"
                  className="flex h-11 w-full rounded-md border border-[var(--color-border)] bg-white px-3 text-sm"
                  value={form.unit_id}
                  onChange={(e) =>
                    setForm({ ...form, unit_id: e.target.value })
                  }
                  disabled={!form.property_id}
                >
                  <option value="">Property-level</option>
                  {formUnits.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="type">Type</Label>
                <select
                  id="type"
                  className="flex h-11 w-full rounded-md border border-[var(--color-border)] bg-white px-3 text-sm"
                  value={form.type}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      type: e.target.value as TransactionType,
                    })
                  }
                >
                  <option value="income">Income</option>
                  <option value="expense">Expense</option>
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="category">Category</Label>
                <select
                  id="category"
                  className="flex h-11 w-full rounded-md border border-[var(--color-border)] bg-white px-3 text-sm"
                  value={form.category}
                  onChange={(e) =>
                    setForm({ ...form, category: e.target.value })
                  }
                >
                  {ALL_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {TRANSACTION_CATEGORY_LABELS[c] ?? c}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="amount">Amount ($)</Label>
                <Input
                  id="amount"
                  required
                  inputMode="decimal"
                  value={form.amount}
                  onChange={(e) => setForm({ ...form, amount: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="occurred_on">Date</Label>
                <Input
                  id="occurred_on"
                  type="date"
                  required
                  value={form.occurred_on}
                  onChange={(e) =>
                    setForm({ ...form, occurred_on: e.target.value })
                  }
                />
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="description">Description</Label>
                <Input
                  id="description"
                  value={form.description}
                  onChange={(e) =>
                    setForm({ ...form, description: e.target.value })
                  }
                />
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="receipt">Receipt (optional)</Label>
                <label className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md border border-dashed border-[var(--color-border)] px-3 text-sm text-[var(--color-muted-foreground)]">
                  <Upload className="h-4 w-4" />
                  {file ? file.name : "Photo or PDF"}
                  <input
                    id="receipt"
                    type="file"
                    accept="image/*,application/pdf"
                    className="sr-only"
                    onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                  />
                </label>
              </div>
              <div className="flex gap-2 sm:col-span-2">
                <Button type="submit" disabled={saving}>
                  {saving
                    ? "Saving…"
                    : editingId
                      ? "Save changes"
                      : "Save transaction"}
                </Button>
                <Button type="button" variant="ghost" onClick={resetForm}>
                  Cancel
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      ) : null}

      {error ? <p className="text-sm text-red-700">{error}</p> : null}

      {loading ? (
        <Skeleton className="h-40 w-full" />
      ) : rows.length === 0 ? (
        <EmptyState
          title={data.length === 0 ? "Ledger is empty" : "No matching entries"}
          description={
            data.length === 0
              ? "Record rent, fees, OpEx, CapEx, and debt service."
              : "Try another property or unit filter."
          }
          action={
            data.length === 0 ? (
              <Button size="sm" onClick={() => setOpen(true)}>
                Add transaction
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="space-y-6">
          {rowsByMonth.map(([monthKey, monthRows]) => {
            let monthIncome = 0;
            let monthExpense = 0;
            for (const t of monthRows) {
              if (t.type === "income") monthIncome += t.amount_cents;
              else monthExpense += t.amount_cents;
            }
            const monthLabel = format(
              parseISO(`${monthKey}-01`),
              "MMMM yyyy",
            );
            return (
              <section key={monthKey} className="space-y-2">
                <div className="flex flex-wrap items-baseline justify-between gap-2 px-1">
                  <h2
                    className="text-sm font-semibold"
                    style={{ fontFamily: "var(--font-display)" }}
                  >
                    {monthLabel}
                  </h2>
                  <p className="text-xs tabular-nums text-[var(--color-muted-foreground)]">
                    In {formatCents(monthIncome)} · Out{" "}
                    {formatCents(monthExpense)}
                  </p>
                </div>
                <ul className="divide-y overflow-hidden rounded-lg border bg-white">
                  {monthRows.map((t) => (
                    <LedgerRow
                      key={t.id}
                      t={t}
                      unitLabel={unitLabel(t.unit_id)}
                      onEdit={() => startEdit(t)}
                      onDelete={() => void onDelete(t.id)}
                    />
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}

function formatLedgerDate(iso: string): string {
  try {
    return format(parseISO(iso), "MMM d, yyyy");
  } catch {
    return iso;
  }
}

function LedgerRow({
  t,
  unitLabel,
  onEdit,
  onDelete,
}: {
  t: TransactionWithProperty;
  unitLabel: string;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const categoryLabel =
    TRANSACTION_CATEGORY_LABELS[t.category] ?? t.category;
  const isIncome = t.type === "income";

  return (
    <li className="flex flex-col gap-2 p-4 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="font-medium">{categoryLabel}</p>
          {isIncome ? (
            <Badge variant="success">Income</Badge>
          ) : (
            <Badge variant="muted">Expense</Badge>
          )}
          {t.receipt_path ? <Badge variant="default">Receipt</Badge> : null}
        </div>
        <p className="text-sm text-[var(--color-muted-foreground)]">
          {t.property?.name ?? "Property"} · {unitLabel}
        </p>
        {t.description ? (
          <p className="text-sm text-[var(--color-muted-foreground)]">
            {t.description}
          </p>
        ) : null}
        <p className="text-xs text-[var(--color-muted-foreground)]">
          {formatLedgerDate(t.occurred_on)}
        </p>
      </div>
      <div className="flex shrink-0 items-center justify-between gap-3 sm:flex-col sm:items-end">
        <p
          className={`text-lg font-semibold tabular-nums ${
            isIncome ? "text-[var(--color-success)]" : "text-[var(--color-foreground)]"
          }`}
        >
          {isIncome ? "+" : "−"}
          {formatCents(t.amount_cents)}
        </p>
        <RowActions onEdit={onEdit} onDelete={onDelete} />
      </div>
    </li>
  );
}
