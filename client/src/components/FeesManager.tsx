import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";

const PAGE_SIZE = 20;
const COLS = "grid grid-cols-[220px_80px_130px_130px_130px_130px_70px_110px] items-center gap-3";
type Draft = { total: string; discount: string; monthly: string; session: string; currency: "USD" | "INR" };

// adds up one money field across the subjects in a line, "" when none is filled
const sumText = (values: (number | null)[]) =>
  values.some(v => v !== null)
    ? String(Number(values.reduce<number>((a, v) => a + (v ?? 0), 0).toFixed(2)))
    : "";

export function FeesManager() {
  const { data, isLoading, refetch } = trpc.admin.getFeesList.useQuery();
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [showInactive, setShowInactive] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const feeMutation = trpc.admin.saveStudentFee.useMutation({
    onError: (err) => toast.error(err.message || "Failed to save"),
  });
  const statusMutation = trpc.admin.setCourseStatus.useMutation({
    onError: (err) => toast.error(err.message || "Failed to change status"),
  });

  // one block per student. Math and English of one SAT/ACT course share a line,
  // every other enrollment gets its own line so old and new ones stay separate
  type Row = NonNullable<typeof data>[number];
  type Line = { label: string; isExam: boolean; active: boolean; rows: Row[] };
  const students = new Map<string, { name: string; parent: string; lines: Map<string, Line> }>();
  const seen = new Map<string, number>();
  const sorted = [...(data ?? [])].sort((a, b) => b.subscriptionId - a.subscriptionId);

  for (const r of sorted) {
    const active = r.status === "active";
    if (!active && !showInactive) continue;

    const key = `${r.parentEmail}|${r.studentName.replace(/\s+/g, " ").trim()}`.toLowerCase();
    if (!students.has(key)) {
      students.set(key, { name: r.studentName, parent: `${r.parentName} · ${r.parentEmail}`, lines: new Map() });
    }

    const isExam = /\b(SAT|ACT)\b/.test(r.courseTitle) && /math|english/i.test(r.courseTitle) && !/accel/i.test(r.courseTitle);
    let label = r.courseTitle;
    let lineKey = `sub-${r.subscriptionId}`;
    if (isExam) {
      label = r.courseTitle.replace(/\b(mathematics|math|english)\b/i, "").replace(/\s+/g, " ").trim();
      const subject = /math/i.test(r.courseTitle) ? "math" : "english";
      const countKey = `${key}|${label}|${active}|${subject}`;
      const n = seen.get(countKey) ?? 0;
      seen.set(countKey, n + 1);
      lineKey = `${label}|${active}|${n}`;
    }

    const lines = students.get(key)!.lines;
    const line = lines.get(lineKey) ?? { label, isExam, active, rows: [] };
    line.rows.push(r);
    lines.set(lineKey, line);
  }

  const q = search.trim().toLowerCase();
  const filtered = Array.from(students.entries()).filter(([, s]) =>
    [s.name, s.parent, ...Array.from(s.lines.values()).flatMap(l => l.rows.map(r => r.courseTitle))]
      .some(v => v.toLowerCase().includes(q)));
  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount - 1);

  if (isLoading) return <p>Loading...</p>;

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-4">
        <CardTitle>Student Fees</CardTitle>
        <div className="flex items-center gap-4">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={showInactive}
              onChange={e => { setShowInactive(e.target.checked); setPage(0); }} />
            Show inactive
          </label>
          <Input className="w-72" placeholder="Search student, parent or course" value={search}
            onChange={e => { setSearch(e.target.value); setPage(0); }} />
        </div>
      </CardHeader>
      <CardContent className="overflow-x-auto">
        <div className="min-w-[1332px]">
          <div className="flex gap-3 border-b pb-2 text-xs font-medium text-muted-foreground">
            <span className="flex-1">Student</span>
            <div className={COLS}>
              <span>Course</span><span>Currency</span><span>Total course fee</span><span>Discount</span>
              <span>Monthly fee</span><span>Per session</span><span /><span />
            </div>
          </div>

          {filtered.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE).map(([studentKey, s]) => (
            <div key={studentKey} className="flex items-center gap-3 border-b py-2">
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold truncate">{s.name}</p>
                <p className="text-xs text-muted-foreground truncate" title={s.parent}>{s.parent}</p>
              </div>
              <div className="space-y-2">
                {Array.from(s.lines.entries()).map(([lineKey, { label, isExam, active, rows }]) => {
                  const key = `${studentKey}|${lineKey}`;
                  const ids = rows.map(r => r.subscriptionId);
                  const saved = rows.filter(r => r.feeAmount !== null);
                  const monthlySum = sumText(saved.filter(r => r.feeType === "monthly").map(r => r.feeAmount));
                  const rate = saved.find(r => r.feeType === "hourly")?.feeAmount;
                  const initial: Draft = {
                    total: sumText(rows.map(r => r.totalFee)),
                    discount: sumText(rows.map(r => r.discount)),
                    monthly: monthlySum,
                    session: rate != null ? String(rate) : "",
                    currency: rows[0].feeCurrency,
                  };
                  const d = drafts[key] ?? initial;
                  const set = (change: Partial<Draft>) => setDrafts(prev => ({ ...prev, [key]: { ...d, ...change } }));
                  const clearDraft = () => setDrafts(prev => { const next = { ...prev }; delete next[key]; return next; });
                  const dirty = JSON.stringify(d) !== JSON.stringify(initial);
                  const invalid = [d.total, d.discount, d.monthly, d.session].some(v => v !== "" && !(Number(v) >= 0));
                  const value = d.session || d.monthly;
                  const symbol = d.currency === "INR" ? "₹" : "$";
                  const cents = Math.round(Number(d.monthly) * 100);
                  const split = d.monthly && isExam
                    ? rows.map((r, i) => `${/math/i.test(r.courseTitle) ? "Math" : "English"} ${symbol}${((Math.floor(cents / rows.length) + (i < cents % rows.length ? 1 : 0)) / 100).toFixed(2)}`).join(" · ")
                    : "";
                  const started = rows[0].feeEnrolledAt;

                  const save = async () => {
                    await feeMutation.mutateAsync({
                      feeType: d.session ? "hourly" : "monthly",
                      amount: value === "" ? null : Number(value),
                      totalFee: d.total === "" ? null : Number(d.total),
                      discount: d.discount === "" ? null : Number(d.discount),
                      selectedIds: ids,
                      unselectedIds: [],
                      currency: d.currency,
                    });
                    await refetch();
                    clearDraft();
                    toast.success("Saved");
                  };

                  const toggle = async () => {
                    const message = active
                      ? `Make "${label}" inactive for ${s.name}? The parent will see it as inactive. This does not cancel any Stripe billing.`
                      : `Make "${label}" active again for ${s.name}?`;
                    if (!window.confirm(message)) return;
                    await statusMutation.mutateAsync({ subscriptionIds: ids, active: !active });
                    await refetch();
                    clearDraft();
                    toast.success(active ? "Course is now inactive" : "Course is now active");
                  };

                  return (
                    <div key={lineKey}>
                      <div className={COLS}>
                        <div className={active ? "" : "text-muted-foreground"}>
                          <p className="text-sm font-medium break-words">{label}</p>
                          <p className="text-xs text-muted-foreground">
                            {started ? `Since ${new Date(started).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}` : ""}
                          </p>
                          {!active && <Badge variant="outline">Inactive</Badge>}
                        </div>
                        <select aria-label="Currency" className="h-8 rounded-md border bg-background px-2 text-sm" value={d.currency}
                          onChange={e => set({ currency: e.target.value as Draft["currency"] })}>
                          <option value="USD">USD $</option>
                          <option value="INR">INR ₹</option>
                        </select>
                        <Input type="number" min="0" step="0.01" className="h-8" value={d.total}
                          onChange={e => set({ total: e.target.value })} />
                        <Input type="number" min="0" step="0.01" className="h-8" value={d.discount}
                          onChange={e => set({ discount: e.target.value })} />
                        <Input type="number" min="0" step="0.01" className="h-8" value={d.monthly}
                          onChange={e => set({ monthly: e.target.value, session: "" })} />
                        <Input type="number" min="0" step="0.01" className="h-8" value={d.session}
                          onChange={e => set({ monthly: "", session: e.target.value })} />
                        <Button size="sm" onClick={save} disabled={!dirty || invalid || feeMutation.isPending}>
                          Save
                        </Button>
                        <Button size="sm" variant="outline" onClick={toggle} disabled={statusMutation.isPending}>
                          {active ? "Inactive" : "Make active"}
                        </Button>
                      </div>
                      <div className={COLS + " mt-1 text-xs text-muted-foreground"}>
                        <span />
                        <span />
                        <span />
                        <span>{Number(d.total) > 0 && d.discount ? `${((Number(d.discount) / Number(d.total)) * 100).toFixed(1)}% discount` : ""}</span>
                        <span>{split}</span>
                        <span>{d.session ? `${symbol}${d.session} per session` : ""}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>

        <div className="flex items-center justify-end gap-2 mt-4 text-sm">
          <span>{filtered.length} students</span>
          <Button size="sm" variant="outline" disabled={safePage === 0} onClick={() => setPage(safePage - 1)}>Previous</Button>
          <span>Page {safePage + 1} of {pageCount}</span>
          <Button size="sm" variant="outline" disabled={safePage >= pageCount - 1} onClick={() => setPage(safePage + 1)}>Next</Button>
        </div>
      </CardContent>
    </Card>
  );
}
