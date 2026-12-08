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

  const covered = new Set<string>();
  (sessions || [])
    .filter((s) => s.subscriptionId === subscriptionId && s.status === "completed")
    .forEach((s) => {
      splitTopics(s.feedbackFromTutor).labels.forEach((label) => covered.add(label));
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
              <div className="flex flex-wrap gap-1">
                {items.map((it) => (
                  <Badge key={it.key} variant="outline" className="border-blue-400 bg-blue-50 text-xs text-blue-800">{it.label}</Badge>
                ))}
              </div>
            </div>
          );
        })
      )}
    </div>
  );
}