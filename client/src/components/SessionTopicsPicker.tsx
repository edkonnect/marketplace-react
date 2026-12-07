import { SAT_TOPICS } from "@/components/TrialIntakeDialog";
import { Badge } from "@/components/ui/badge";

const TOPICS_RE = /(?:\r?\n)*\**Topics covered:\**[ \t]*([^\r\n]*)\s*$/i;

export function isSatCourse(title?: string | null): boolean {
  return /\bSAT\b/i.test(title || "");
}

// English course: English topics only. Math course: Math only. Neither: both.
export function topicGroupsFor(title?: string | null) {
  const ct = (title || "").toLowerCase();
  if (ct.includes("english")) return SAT_TOPICS.filter((g) => g.section === "SAT English");
  if (ct.includes("math")) return SAT_TOPICS.filter((g) => g.section === "SAT Math");
  return SAT_TOPICS;
}

// Splits a saved note into the typed text and the topic labels stored on its last line.
export function splitTopics(note?: string | null): { text: string; labels: string[] } {
  const raw = note || "";
  const m = raw.match(TOPICS_RE);
  if (!m) return { text: raw, labels: [] };
  const labels = m[1].split(";").map((s) => s.replace(/\*+/g, "").trim()).filter(Boolean);
  return { text: raw.replace(TOPICS_RE, ""), labels };
}

// Puts the topics line back at the end of the note (bold, so parents see it highlighted).
export function joinTopics(text: string, labels: string[]): string {
  const base = text || "";
  if (!labels.length) return base;
  const line = "**Topics covered:** " + labels.join("; ");
  return base ? base + "\n\n" + line : line;
}

export function SessionTopicsPicker({
  courseTitle,
  selected,
  onChange,
}: {
  courseTitle?: string | null;
  selected: string[];
  onChange: (labels: string[]) => void;
}) {
  if (!isSatCourse(courseTitle)) return null;
  const groups = topicGroupsFor(courseTitle);
  const toggle = (label: string) =>
    onChange(selected.includes(label) ? selected.filter((l) => l !== label) : [...selected, label]);
  return (
    <div className="space-y-3 rounded-md border p-3">
      <p className="text-sm font-semibold">Topics covered</p>
      {groups.map((grp) => (
        <div key={grp.section} className="space-y-2">
          <p className="text-xs font-medium text-muted-foreground">{grp.section}</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {grp.items.map((it) => (
              <label key={it.key} className="flex cursor-pointer items-start gap-2 rounded-md border p-2 text-sm hover:bg-accent">
                <input type="checkbox" className="mt-1" checked={selected.includes(it.label)} onChange={() => toggle(it.label)} />
                <span>
                  <span className="font-medium">{it.label}</span>
                  <span className="block text-xs text-muted-foreground">{it.desc}</span>
                </span>
              </label>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

export function TopicChips({ labels }: { labels: string[] }) {
  if (!labels.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-1">
      <span className="text-xs font-semibold">Topics covered:</span>
      {labels.map((l) => (
        <Badge key={l} variant="outline" className="border-blue-400 bg-blue-50 text-xs text-blue-800">{l}</Badge>
      ))}
    </div>
  );
}