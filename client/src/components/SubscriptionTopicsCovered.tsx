import { Badge } from "@/components/ui/badge";
import { isSatCourse, topicGroupsFor, splitTopics } from "@/components/SessionTopicsPicker";

export function SubscriptionTopicsCovered({
  courseTitle,
  subscriptionId,
  sessions,
}: {
  courseTitle?: string | null;
  subscriptionId: number | string;
  sessions: any[];
}) {
  if (!isSatCourse(courseTitle)) return null;
  const groups = topicGroupsFor(courseTitle);

  const done = (sessions || [])
    .filter((s) => s.subscriptionId === subscriptionId && s.status === "completed")
    .sort((a, b) => new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime());

  const covered = new Map<string, string[]>();
  done.forEach((s, i) => {
    const when = new Date(s.scheduledAt).toLocaleDateString(undefined, { month: "short", day: "numeric" });
    splitTopics(s.feedbackFromTutor).labels.forEach((label) => {
      const arr = covered.get(label) || [];
      arr.push(`Session ${i + 1} (${when})`);
      covered.set(label, arr);
    });
  });

  return (
    <div className="rounded-lg border border-border/60 bg-background p-3 space-y-3">
      <p className="text-sm font-medium">Topics covered</p>
      {covered.size === 0 ? (
        <p className="text-xs text-muted-foreground">
          Topics will appear here after each session once your tutor adds them.
        </p>
      ) : (
        groups.map((grp) => {
          const items = grp.items.filter((it) => covered.has(it.label));
          if (!items.length) return null;
          return (
            <div key={grp.section} className="space-y-1.5">
              <p className="text-xs font-medium text-muted-foreground">{grp.section}</p>
              {items.map((it) => (
                <div key={it.key} className="flex flex-col gap-1 text-sm sm:flex-row sm:items-start sm:justify-between">
                  <span className="font-medium">{it.label}</span>
                  <div className="flex flex-wrap gap-1">
                    {(covered.get(it.label) || []).map((h) => (
                      <Badge key={h} variant="outline" className="border-blue-400 bg-blue-50 text-xs text-blue-800">{h}</Badge>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          );
        })
      )}
    </div>
  );
}