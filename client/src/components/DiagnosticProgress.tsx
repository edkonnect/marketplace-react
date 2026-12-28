import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";

type DiagnosticStatus = {
  status: "not_started" | "in_progress" | "completed";
  completedSections: number;
  totalSections: number;
  english: number | null;
  math: number | null;
};

export const isDiagnosticCourse = (title?: string) => /\b(SAT|ACT)\b/.test(title || "");

function useDiagnosticStatus() {
  return useQuery<DiagnosticStatus>({
    queryKey: ["diagnostic-status"],
    queryFn: async () => {
      const res = await fetch("/api/diagnostic-status");
      if (!res.ok) throw new Error("Unavailable");
      return res.json();
    },
    retry: false,
  });
}

export function DiagnosticProgress() {
  const { data, isLoading, isError } = useDiagnosticStatus();
  const percent = data ? Math.round((data.completedSections / data.totalSections) * 100) : 0;
  const label = isLoading
    ? "Loading..."
    : isError || !data
      ? "Unavailable"
      : { not_started: "Not started", in_progress: "In progress", completed: "Completed" }[data.status];

  return (
    <div className="rounded-lg border border-border/60 bg-background p-3">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-medium">Diagnostic test</p>
        <span className="text-xs text-muted-foreground">{label}</span>
      </div>
      <Progress value={percent} className="mt-2 h-2" />
      <div className="mt-3 flex flex-wrap gap-2 text-xs text-muted-foreground">
        {data?.status === "completed" ? (
          <>
            <span className="rounded-full bg-muted/50 px-2.5 py-1">
              English <span className="font-medium text-foreground">{data.english ?? "-"}/27</span>
            </span>
            <span className="rounded-full bg-muted/50 px-2.5 py-1">
              Math <span className="font-medium text-foreground">{data.math ?? "-"}/22</span>
            </span>
          </>
        ) : (
          data && (
            <span className="rounded-full bg-muted/50 px-2.5 py-1">
              {data.completedSections}/{data.totalSections} sections done
            </span>
          )
        )}
      </div>
    </div>
  );
}

export function DiagnosticButton() {
  const { data } = useDiagnosticStatus();
  const text =
    data?.status === "completed" ? "View Results" : data?.status === "in_progress" ? "Continue Diagnostic" : "Diagnostic Test";

  return (
    <Button asChild variant="outline" size="sm" className="flex-1">
      <a href="/mytest" target="_blank" rel="noreferrer">{text}</a>
    </Button>
  );
}
