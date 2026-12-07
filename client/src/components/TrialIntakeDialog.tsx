import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { CheckCircle2 } from "lucide-react";
import { useAuth } from "@/_core/hooks/useAuth";

export type TrialIntakeValues = {
  courseStartDate: string;
  courseCompletionDate: string;
  satTestDate: string;
  satTestDate2: string;
  satTestDate3: string;
  parentNotes1: string;
  tutorNotes1: string;
  parentNotes2: string;
  tutorNotes2: string;
  parentNotes3: string;
  tutorNotes3: string;
  tutorAssessment?: string; // JSON string of TutorAssessment
};

type TextKey = Exclude<keyof TrialIntakeValues, "tutorAssessment">;

export type TutorAssessment = {
  topics: string[];
  ratings: Record<string, number>;
  topWin: string;
  bottleneck: string;
  nextFocus: string;
  summary?: string;
};

export const SAT_TOPICS = [
  {
    section: "SAT Math",
    items: [
      { key: "math_algebra", label: "Algebra", desc: "Linear equations in one or two variables, linear functions, linear inequalities, systems of linear equations and inequalities, and word problems." },
      { key: "math_advanced", label: "Advanced Math", desc: "Nonlinear equations and functions, quadratic equations, polynomials, exponential functions and equations, radicals, rational equations, and absolute value." },
      { key: "math_psda", label: "Problem-Solving and Data Analysis", desc: "Ratios, rates, proportions, percentages, probability, one- and two-variable data, sample statistics, and evaluating statistical claims." },
      { key: "math_geometry", label: "Geometry and Trigonometry", desc: "Area and volume, lines and angles, triangles, right-triangle trigonometry, circle theorems and equations, and radian/degree relationships." },
    ],
  },
  {
    section: "SAT English",
    items: [
      { key: "eng_info", label: "Information and Ideas", desc: "Central ideas and details, command of evidence (textual and quantitative with tables or graphs), and inferences." },
      { key: "eng_craft", label: "Craft and Structure", desc: "Words in context (vocabulary and phrasing), text structure and purpose, and cross-text connections." },
      { key: "eng_conventions", label: "Standard English Conventions", desc: "Sentence boundaries (run-ons, fragments, punctuation) and form, structure, and sense (verb forms, subject-verb agreement, pronouns, modifiers)." },
      { key: "eng_expression", label: "Expression of Ideas", desc: "Transitions between ideas and rhetorical synthesis (combining bulleted notes to meet a specific goal)." },
    ],
  },
];

export const OBSERVATION_AREAS = [
  {
    key: "problemApproach",
    label: "Problem Approach",
    levels: [
      "Jumps in randomly or freezes; relies heavily on tutor prompts to start.",
      "Identifies the topic and starts with a plan, though occasionally picks a clunky method.",
      "Quickly diagnoses question type and selects the fastest, cleanest strategy independently.",
    ],
  },
  {
    key: "errorAwareness",
    label: "Error Awareness",
    levels: [
      "Repeats the same careless or conceptual mistakes without noticing why.",
      "Recognizes mistakes after tutor review and understands the correction.",
      "Catches own misreads or setup errors mid-problem and self-corrects.",
    ],
  },
  {
    key: "pacingStamina",
    label: "Pacing & Stamina",
    levels: [
      "Rushes early or gets bogged down on single questions; accuracy drops sharply late in session.",
      "Manages time well on untimed sets; shows mild hesitation or fatigue under a timer.",
      "Paces consistently under timed conditions; flags tough items and maintains stamina.",
    ],
  },
  {
    key: "digitalTools",
    label: "Digital Tool & Scratch Work",
    levels: [
      "Minimal written work; struggles with Desmos, screen share, or annotation tools.",
      "Writes steps when reminded; uses Desmos or elimination for basic problems.",
      "Organizes scratch work neatly; leverages Desmos and platform tools strategically.",
    ],
  },
  {
    key: "engagement",
    label: "Engagement & Ownership",
    levels: [
      "Passive; gives one-word answers; homework incomplete or unreviewed.",
      "Participates when prompted; completes most practice with general feedback.",
      "Actively verbalizes thought process, asks targeted questions, and owns error-log review.",
    ],
  },
];

export const RATING_LABELS = ["Needs Support", "Developing", "Test-Ready"];

export const parseAssessment = (raw?: string | null): TutorAssessment => {
  const empty: TutorAssessment = { topics: [], ratings: {}, topWin: "", bottleneck: "", nextFocus: "", summary: "" };
  if (!raw) return empty;
  try {
    const o = JSON.parse(raw);
    return {
      topics: Array.isArray(o.topics) ? o.topics : [],
      ratings: o.ratings && typeof o.ratings === "object" ? o.ratings : {},
      topWin: o.topWin || "",
      bottleneck: o.bottleneck || "",
      nextFocus: o.nextFocus || "",
      summary: o.summary || "",
    };
  } catch {
    return empty;
  }
};

interface TrialIntakeDialogProps {
  student: any; // one entry from session.trialIntakeStatus (may be empty)
  studentName: string;
  saving: boolean;
  onSave: (values: TrialIntakeValues) => Promise<boolean>;
  onClose: () => void;
  onGenerateSummary?: () => Promise<string>;
  onSendReport?: (payload: any) => Promise<{ ok: boolean; message: string }>;
  courseTitle?: string;
  sessionAt?: any;
}

export function TrialIntakeDialog({
  student,
  studentName,
  saving,
  onSave,
  onClose,
  courseTitle,
  sessionAt,
  onGenerateSummary,
  onSendReport,
}: TrialIntakeDialogProps) {
  const s = student || {};
  const { user: authUser } = useAuth();
  const tutorName: string = (authUser as any)?.name || "";
  const sessionDateStr = (() => {
    if (!sessionAt) return "";
    const ms = typeof sessionAt === "number" && sessionAt < 1e12 ? sessionAt * 1000 : sessionAt;
    const dt = new Date(ms);
    if (isNaN(dt.getTime())) return "";
    return dt.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) + ", " + dt.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
  })();
  const [values, setValues] = useState<TrialIntakeValues>({
    courseStartDate: s.courseStartDate || "",
    courseCompletionDate: s.courseCompletionDate || "",
    satTestDate: s.satTestDate || "",
    satTestDate2: s.satTestDate2 || "",
    satTestDate3: s.satTestDate3 || "",
    parentNotes1: s.parentNotes1 || "",
    tutorNotes1: s.tutorNotes1 || "",
    parentNotes2: s.parentNotes2 || "",
    tutorNotes2: s.tutorNotes2 || "",
    parentNotes3: s.parentNotes3 || "",
    tutorNotes3: s.tutorNotes3 || "",
  });
  const [assess, setAssess] = useState<TutorAssessment>(parseAssessment(s.tutorAssessment));
  const [genBusy, setGenBusy] = useState(false);
  const generateSummary = async () => {
    if (!onGenerateSummary) return;
    setGenBusy(true);
    try {
      const text = await onGenerateSummary();
      if (text) setAssess((p) => ({ ...p, summary: text }));
    } catch {} finally { setGenBusy(false); }
  };
  const [savedSnapshot, setSavedSnapshot] = useState<string | null>(null);
  const [showReport, setShowReport] = useState(false);
  const [sending, setSending] = useState(false);
  const [initialSnapshot] = useState(() => JSON.stringify({ values, assess }));
  const buildPayload = () => {
    const topics = SAT_TOPICS.map((g) => ({
      section: g.section,
      items: g.items.filter((it) => assess.topics.includes(it.key)).map((it) => it.label),
    })).filter((g) => g.items.length > 0);
    const ratings = OBSERVATION_AREAS.filter((a) => assess.ratings[a.key]).map((a) => {
      const n = assess.ratings[a.key];
      return { label: a.label, score: n, scoreLabel: RATING_LABELS[n - 1], description: a.levels[n - 1] };
    });
    const wrap = [
      { label: "Top win today", text: assess.topWin || "" },
      { label: "Primary bottleneck", text: assess.bottleneck || "" },
      { label: "Next session focus & drill", text: assess.nextFocus || "" },
    ].filter((w) => w.text.trim() !== "");
    const dates = [
      ["Recommended course start date", values.courseStartDate],
      ["Recommended course end date", values.courseCompletionDate],
      ["Test 1", values.satTestDate],
      ["Test 2", values.satTestDate2],
      ["Test 3", values.satTestDate3],
    ].filter(([, v]) => v).map(([label, v]) => ({ label, value: fmt(v) }));
    return {
      parentId: s.parentId,
      acuityId: s.acuityId,
      studentName,
      courseTitle: courseTitle || undefined,
      sessionDate: sessionDateStr || undefined,
      tutorName: tutorName || undefined,
      summary: assess.summary || "",
      topics,
      ratings,
      wrap,
      dates,
    };
  };
  const handleSend = async () => {
    if (!onSendReport) return;
    setSending(true);
    setSendNote("");
    try {
      const res = await onSendReport(buildPayload());
      setSendNote(res.message);
    } finally {
      setSending(false);
    }
  };
  const [sendNote, setSendNote] = useState("");
  const fmt = (d: string) => (d ? new Date(d + "T00:00:00").toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "");

  const set = (key: TextKey, v: string) =>
    setValues((prev) => ({ ...prev, [key]: v }));

  const toggleTopic = (k: string) =>
    setAssess((p) => ({
      ...p,
      topics: p.topics.includes(k) ? p.topics.filter((x) => x !== k) : [...p.topics, k],
    }));

  const setRating = (area: string, n: number) =>
    setAssess((p) => {
      const r = { ...p.ratings };
      if (r[area] === n) delete r[area];
      else r[area] = n;
      return { ...p, ratings: r };
    });

  const setLog = (key: "topWin" | "bottleneck" | "nextFocus", v: string) =>
    setAssess((p) => ({ ...p, [key]: v }));

  const hasAssess =
    (assess.summary || "").trim() !== "" || assess.topics.length > 0 ||
    Object.keys(assess.ratings).length > 0 ||
    assess.topWin.trim() !== "" ||
    assess.bottleneck.trim() !== "" ||
    assess.nextFocus.trim() !== "";

  const hasAnything =
    Object.values(values).some((v) => (v || "").trim() !== "") || hasAssess;
  const snapshot = JSON.stringify({ values, assess });
  const isSaved = savedSnapshot !== null && savedSnapshot === snapshot;

  const handleSave = async () => {
    const ok = await onSave({
      ...values,
      tutorAssessment: hasAssess ? JSON.stringify(assess) : "",
    });
    if (ok) { setSavedSnapshot(snapshot); setSendNote(""); setShowReport(true); }
  };

  const tests = [1, 2, 3].map((n) => ({
    n,
    dateKey: (n === 1 ? "satTestDate" : `satTestDate${n}`) as TextKey,
    parentKey: `parentNotes${n}` as TextKey,
    tutorKey: `tutorNotes${n}` as TextKey,
  }));

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="fixed inset-0 top-0 left-0 translate-x-0 translate-y-0 w-screen h-screen max-w-none sm:max-w-none rounded-none border-0 p-0 flex flex-col gap-0">
        {/* Header */}
        <div className="border-b px-6 py-4 pr-14">
          <DialogTitle className="text-xl">{studentName}</DialogTitle>
        </div>

        {/* Scrollable body */}
        {showReport && (<TrialIntakeReport studentName={studentName} courseTitle={courseTitle} sessionAt={sessionAt} student={s} values={values} assess={assess} />)}
        <div className={showReport ? "hidden" : "flex-1 overflow-y-auto px-6 py-6"}>
          <div className="w-full max-w-none space-y-6">
            {(s.plannedTestMonth || s.targetScoreRange) && (
              <div className="rounded-md bg-blue-50 dark:bg-blue-950/20 border border-blue-200 px-3 py-2 text-sm">
                Student said at signup:
                {s.plannedTestMonth ? ` planned test month: ${s.plannedTestMonth}` : ""}
                {s.plannedTestMonth && s.targetScoreRange ? " \u2022" : ""}
                {s.targetScoreRange ? ` target score: ${s.targetScoreRange}` : ""}
              </div>
            )}

            {/* Transcript summary */}
            <div className="rounded-md border p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div><p className="font-semibold">Session summary (from transcript)</p>{!!s.acuityId && <p className="text-xs text-muted-foreground">Auto-summary is available only when the parent has an account. Please type the summary.</p>}</div>
                {onGenerateSummary && (
                  <Button type="button" size="sm" variant="outline" onClick={generateSummary} disabled={genBusy || !!s.acuityId}>
                    {genBusy ? "Summarising..." : "Summarise the session"}
                  </Button>
                )}
              </div>
              <Textarea rows={6} placeholder={s.acuityId ? "Type your summary of the session" : "Generate from the Zoom transcript, or type your own summary"} value={assess.summary || ""} onChange={(e) => setAssess((p) => ({ ...p, summary: e.target.value }))} />
            </div>

            {/* Observation rubric */}
            <div className="rounded-md border p-4 space-y-4">
              <div>
                <p className="font-semibold">Student observation</p>
                <p className="text-sm text-muted-foreground">Pick 1, 2 or 3 for each area (click again to clear).</p>
              </div>
              {OBSERVATION_AREAS.map((a) => (
                <div key={a.key} className="space-y-2">
                  <p className="text-sm font-medium">{a.label}</p>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                    {a.levels.map((desc, i) => {
                      const n = i + 1;
                      const selected = assess.ratings[a.key] === n;
                      return (
                        <button
                          type="button"
                          key={n}
                          onClick={() => setRating(a.key, n)}
                          className={
                            "text-left rounded-md border p-3 text-xs transition-colors " +
                            (selected ? "border-primary bg-primary/10 ring-1 ring-primary" : "hover:bg-muted/50")
                          }
                        >
                          <span className="block text-sm font-medium mb-1">{n} &ndash; {RATING_LABELS[i]}</span>
                          <span className="text-muted-foreground">{desc}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>

            {/* Topics */}
            <div className="rounded-md border p-4 space-y-4">
              <div>
                <p className="font-semibold">Topics covered</p>
                <p className="text-sm text-muted-foreground">Select one or more.</p>
              </div>
              {SAT_TOPICS.filter((grp) => { const ct = (courseTitle || "").toLowerCase(); if (ct.includes("english")) return grp.section === "SAT English"; if (ct.includes("math")) return grp.section === "SAT Math"; return true; }).map((grp) => (
                <div key={grp.section} className="space-y-2">
                  <p className="text-sm font-medium">{grp.section}</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2">
                    {grp.items.map((it) => (
                      <label key={it.key} className="flex items-start gap-2 rounded-md border p-3 cursor-pointer hover:bg-muted/50">
                        <input
                          type="checkbox"
                          className="mt-1 h-4 w-4"
                          checked={assess.topics.includes(it.key)}
                          onChange={() => toggleTopic(it.key)}
                        />
                        <span>
                          <span className="block text-sm font-medium">{it.label}</span>
                          <span className="block text-xs text-muted-foreground">{it.desc}</span>
                        </span>
                      </label>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            {/* Post-session log */}
            <div className="rounded-md border p-4 space-y-3">
              <p className="font-semibold">Post-session tutor log (3-line wrap-up)</p>
              <div className="space-y-1">
                <Label>Top Win Today</Label>
                <Textarea rows={2} placeholder="e.g., Used Desmos regression smoothly on 3 quadratic systems" value={assess.topWin} onChange={(e) => setLog("topWin", e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Primary Bottleneck</Label>
                <Textarea rows={2} placeholder='e.g., Misreading "EXCEPT/NOT" constraints in Reading passages' value={assess.bottleneck} onChange={(e) => setLog("bottleneck", e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Next Session Focus &amp; Drill</Label>
                <Textarea rows={2} placeholder="e.g., 10-question timed drill on Command of Evidence + error log" value={assess.nextFocus} onChange={(e) => setLog("nextFocus", e.target.value)} />
              </div>
            </div>

            <div className="rounded-md border p-4 space-y-3">
              <p className="text-sm font-semibold">Course dates and tests</p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:max-w-2xl">
                <div className="space-y-1">
                  <Label className="text-xs">Recommended course start date</Label>
                  <Input type="date" value={values.courseStartDate} onChange={(e) => set("courseStartDate", e.target.value)} />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Recommended course end date</Label>
                  <Input type="date" value={values.courseCompletionDate} onChange={(e) => set("courseCompletionDate", e.target.value)} />
                </div>
              </div>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                {tests.map((t) => (
                  <div key={t.n} className="space-y-2 rounded-md border p-3">
                    <div className="space-y-1">
                      <Label className="text-xs">Test {t.n} date</Label>
                      <Input type="date" value={values[t.dateKey]} onChange={(e) => set(t.dateKey, e.target.value)} />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">Test {t.n} notes (parent / student)</Label>
                      <Textarea rows={3} value={values[t.parentKey]} onChange={(e) => set(t.parentKey, e.target.value)} />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            
          </div>
        </div>

        {/* Footer */}
        {showReport && (
          <div className="border-t px-6 py-4 flex items-center justify-between gap-3">
            <p className="text-sm text-muted-foreground">
              {sendNote || (!(isSaved || (!!s.isCompleted && snapshot === initialSnapshot)) ? "Save your changes first (Back to edit, then Save details) to enable sending." : "")}
            </p>
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => setShowReport(false)}>Back to edit</Button>
              <Button variant="outline" onClick={onClose}>Close</Button>
              <Button onClick={handleSend} disabled={sending || !onSendReport || (!!s.acuityId && s.hasEmail === false) || !(isSaved || (!!s.isCompleted && snapshot === initialSnapshot))}>{sending ? "Sending..." : "Send to parent"}</Button>{!!s.acuityId && s.hasEmail === false && <span className="text-xs text-red-600">No parent email in Acuity for this booking</span>}
            </div>
          </div>
        )}
        <div className={showReport ? "hidden" : "border-t px-6 py-4 flex items-center justify-between gap-3"}>
          <div className="text-sm font-medium text-green-700 flex items-center gap-2">
            {isSaved && (
              <>
                <CheckCircle2 className="w-4 h-4" />
                Saved successfully
              </>
            )}
          </div>
          <div className="flex gap-2">
            <Button variant="outline" onClick={onClose} disabled={saving}>
              Close
            </Button>
            <Button variant="outline" onClick={() => setShowReport(true)} disabled={!hasAnything}>Review report</Button>
            <Button onClick={handleSave} disabled={saving || !hasAnything || isSaved}>
              {saving ? "Saving..." : isSaved ? "Saved" : "Save details"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function TrialIntakeReport({ studentName, courseTitle, sessionAt, student, values, assess }: {
  studentName: string;
  courseTitle?: string;
  sessionAt?: any;
  student: any;
  values: TrialIntakeValues;
  assess: TutorAssessment;
}) {
  const s = student || {};
  const { user: authUser } = useAuth();
  const tutorName: string = (authUser as any)?.name || "";
  const sessionDateStr = (() => {
    if (!sessionAt) return "";
    const ms = typeof sessionAt === "number" && sessionAt < 1e12 ? sessionAt * 1000 : sessionAt;
    const dt = new Date(ms);
    if (isNaN(dt.getTime())) return "";
    return dt.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) + ", " + dt.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
  })();
  const fmt = (d: string) => (d ? new Date(d + "T00:00:00").toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "");
  const hasAssess =
    (assess.summary || "").trim() !== "" || assess.topics.length > 0 ||
    Object.keys(assess.ratings).length > 0 ||
    assess.topWin.trim() !== "" ||
    assess.bottleneck.trim() !== "" ||
    assess.nextFocus.trim() !== "";
          const dates = [
            ["Recommended course start date", values.courseStartDate],
            ["Recommended course end date", values.courseCompletionDate],
            ["Test 1", values.satTestDate],
            ["Test 2", values.satTestDate2],
            ["Test 3", values.satTestDate3],
          ].filter(([, v]) => v);
          const rated = OBSERVATION_AREAS.filter((a) => assess.ratings[a.key]);
          const barColor = (n: number) => (n === 3 ? "bg-green-600" : n === 2 ? "bg-amber-500" : "bg-red-500");
          const pill = (n: number) => (n === 3 ? "bg-green-100 text-green-800" : n === 2 ? "bg-amber-100 text-amber-800" : "bg-red-100 text-red-800");
          const wrap = [
            ["Top win today", assess.topWin, "border-green-500"],
            ["Primary bottleneck", assess.bottleneck, "border-amber-500"],
            ["Next session focus & drill", assess.nextFocus, "border-blue-500"],
          ].filter(([, v]) => v);
          const h3 = "mb-3 text-xs font-semibold uppercase tracking-wider text-muted-foreground";
          return (
            <div className="flex-1 overflow-y-auto bg-muted/40">
              <div className="min-h-full w-full bg-background">
                <div className="bg-gradient-to-r from-blue-700 to-blue-500 px-[max(2rem,calc((100%_-_72rem)/2))] py-8 text-white">
                  <p className="text-xs uppercase tracking-widest opacity-80">EdKonnect Academy</p>
                  <h2 className="mt-1 text-2xl font-semibold">SAT Trial Session Report</h2>
                  <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-1 text-sm">
                    <span>Student: <span className="font-semibold">{studentName}</span></span>
                    {courseTitle && <span>Course: <span className="font-semibold">{courseTitle}</span></span>}
                    {sessionDateStr && <span>Session: <span className="font-semibold">{sessionDateStr}</span></span>}
                    {tutorName && <span>Tutor: <span className="font-semibold">{tutorName}</span></span>}
                  </div>
                </div>

                <div className="space-y-8 px-[max(2rem,calc((100%_-_72rem)/2))] py-10">
                  {(s.targetScoreRange || s.plannedTestMonth) && (
                    <div className="flex flex-wrap gap-2">
                      {s.targetScoreRange && (
                        <span className="rounded-full border bg-muted/50 px-3 py-1 text-xs">Target score: <span className="font-semibold">{s.targetScoreRange}</span></span>
                      )}
                      {s.plannedTestMonth && (
                        <span className="rounded-full border bg-muted/50 px-3 py-1 text-xs">Planned test month: <span className="font-semibold">{s.plannedTestMonth}</span></span>
                      )}
                    </div>
                  )}

                  {(assess.summary || "").trim() !== "" && (
                    <div>
                      <h3 className={h3}>Session summary</h3>
                      <div className="rounded-lg border bg-muted/30 p-4 text-sm leading-relaxed whitespace-pre-wrap">{assess.summary}</div>
                    </div>
                  )}

                  {rated.length > 0 && (
                    <div>
                      <h3 className={h3}>Student observation</h3>
                      <div className="grid gap-3 lg:grid-cols-2">
                        {rated.map((a) => {
                          const n = assess.ratings[a.key];
                          return (
                            <div key={a.key} className="rounded-lg border p-4">
                              <div className="flex items-center justify-between gap-3">
                                <span className="text-sm font-semibold">{a.label}</span>
                                <span className={"rounded-full px-3 py-1 text-xs font-semibold " + pill(n)}>{n}/3 &middot; {RATING_LABELS[n - 1]}</span>
                              </div>
                              <div className="mt-3 flex gap-1.5">
                                {[1, 2, 3].map((i) => (
                                  <div key={i} className={"h-1.5 flex-1 rounded-full " + (i <= n ? barColor(n) : "bg-muted")} />
                                ))}
                              </div>
                              <p className="mt-3 text-sm text-muted-foreground">{a.levels[n - 1]}</p>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {assess.topics.length > 0 && (
                    <div>
                      <h3 className={h3}>Topics covered</h3>
                      <div className="space-y-4">
                        {SAT_TOPICS.map((grp) => {
                          const hit = grp.items.filter((it) => assess.topics.includes(it.key));
                          if (hit.length === 0) return null;
                          return (
                            <div key={grp.section}>
                              <p className="mb-2 text-sm font-medium">{grp.section}</p>
                              <div className="flex flex-wrap gap-2">
                                {hit.map((it) => (
                                  <span key={it.key} className="rounded-full border border-blue-200 bg-blue-50 px-3 py-1 text-xs font-medium text-blue-800">{it.label}</span>
                                ))}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {wrap.length > 0 && (
                    <div>
                      <h3 className={h3}>Session wrap-up</h3>
                      <div className="grid gap-3 lg:grid-cols-3">
                        {wrap.map(([l, v, c]) => (
                          <div key={l} className={"rounded-md border-l-4 bg-muted/40 p-4 " + c}>
                            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{l}</p>
                            <p className="mt-1 text-sm">{v}</p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {dates.length > 0 && (
                    <div>
                      <h3 className={h3}>Key dates</h3>
                      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
                        {dates.map(([l, v]) => (
                          <div key={l} className="rounded-lg border px-4 py-3">
                            <p className="text-xs text-muted-foreground">{l}</p>
                            <p className="text-sm font-semibold">{fmt(v)}</p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {!hasAssess && (
                    <p className="text-sm text-muted-foreground">No topics, ratings or wrap-up filled in yet. Go back to edit.</p>
                  )}
                </div>

                <div className="border-t bg-muted/30 px-[max(2rem,calc((100%_-_72rem)/2))] py-4 text-xs text-muted-foreground">
                  {(tutorName ? "Prepared by " + tutorName + ", EdKonnect Academy" : "Prepared by your EdKonnect tutor") + " during the trial session" + (courseTitle ? " (" + courseTitle.trim() + ")" : "") + "."}
                </div>
              </div>
            </div>
          );
        }
