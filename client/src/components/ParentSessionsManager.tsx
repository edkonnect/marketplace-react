import { useMemo, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { TopicChips, splitTopics } from "@/components/SessionTopicsPicker";
import { Badge } from "@/components/ui/badge";
import { Calendar, Clock, Video, ChevronDown, ChevronUp, FileText } from "lucide-react";
import { useAuth } from "@/_core/hooks/useAuth";
import { formatSessionTime, COMMON_TIMEZONES } from "@/../../shared/timezone-utils";

interface ParentSessionsManagerProps {
  upcomingSessions: any[];
  sessionsLoading: boolean;
}

export function ParentSessionsManager({
  upcomingSessions,
  sessionsLoading,
}: ParentSessionsManagerProps) {
  const { user } = useAuth();
  const parentTimezone = user?.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone;

  // Get short abbreviation like "IST", "EST" from COMMON_TIMEZONES; fallback to offset
  const tzAbbr = useMemo(() => {
    const found = COMMON_TIMEZONES.find(t => t.value === parentTimezone);
    if (found) {
      const match = found.label.match(/\(([^)]+)\)$/);
      return match ? match[1] : "";
    }
    return "";
  }, [parentTimezone]);

  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});

  const toggleGroup = (key: string) => {
    setExpandedGroups((prev) => ({
      ...prev,
      [key]: !prev[key],
    }));
  };

  // Group sessions by student
  const groupedSessions = useMemo(() => {
    const grouped: Record<string, { student: string; course: string; tutor: string; sessions: any[] }> = {};

    upcomingSessions.forEach((session) => {
      const studentName = [session.studentFirstName, session.studentLastName]
        .filter(Boolean)
        .join(" ")
        .trim() || "Unknown Student";
      const courseName = session.courseTitle || "Course";
      const tutorName = session.tutorName || "Tutor";

      // Create a unique key for student + course combination (trial sessions get their own group)
      const key = session.isTrial ? `TRIAL|${studentName}|${courseName}` : `${studentName}|${courseName}`;

      if (!grouped[key]) {
        grouped[key] = {
          student: studentName,
          course: courseName,
          tutor: tutorName,
          sessions: [],
        };
      }

      grouped[key].sessions.push(session);
    });

    // Sort sessions within each group by date
    Object.values(grouped).forEach((group) => {
      group.sessions.sort((a, b) => a.scheduledAt - b.scheduledAt);
    });

    return grouped;
  }, [upcomingSessions]);

  const formatDate = (timestamp: number) => {
    return formatSessionTime(timestamp, parentTimezone, "MMM d, yyyy");
  };

  const formatTime = (timestamp: number) => {
    const time = formatSessionTime(timestamp, parentTimezone, "h:mm a");
    return tzAbbr ? `${time} ${tzAbbr}` : time;
  };

  if (sessionsLoading) {
    return (
      <div className="space-y-4">
        {[1, 2].map(i => (
          <div key={i} className="h-32 w-full bg-muted animate-pulse rounded-lg" />
        ))}
      </div>
    );
  }

  if (Object.keys(groupedSessions).length === 0) {
    return (
      <Card>
        <CardContent className="py-16 text-center">
          <Calendar className="w-16 h-16 mx-auto mb-4 text-muted-foreground" />
          <h3 className="text-xl font-semibold mb-2">No Upcoming Sessions</h3>
          <p className="text-muted-foreground">
            Schedule sessions with your tutors to get started
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      {Object.entries(groupedSessions).map(([key, group]) => {
        const scheduledSessions = group.sessions.filter((s) => s.status === "scheduled");
        const isExpanded = expandedGroups[key];
        const firstSession = group.sessions[0];
        const lastSession = group.sessions[group.sessions.length - 1];

        return (
          <Card key={key}>
            <CardHeader>
              <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-4">
                <div className="flex-1">
                  <CardTitle className="flex flex-wrap items-center gap-2">
                    {group.course}
                    {group.sessions[0]?.isTrial && (
                      <Badge className="border-blue-500 text-blue-700 bg-blue-50 dark:bg-blue-950/20" variant="outline">
                        Trial Lesson
                      </Badge>
                    )}
                    {group.sessions.length > 1 && (
                      <Badge variant="secondary">{group.sessions.length} sessions</Badge>
                    )}
                  </CardTitle>
                  <CardDescription>
                    Student: {group.student} • Tutor: {group.tutor}
                  </CardDescription>
                  {group.sessions.length > 1 && !isExpanded && (
                    <p className="text-sm text-muted-foreground mt-1">
                      {formatDate(firstSession.scheduledAt)} - {formatDate(lastSession.scheduledAt)}
                    </p>
                  )}
                </div>
                {group.sessions.length > 1 && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => toggleGroup(key)}
                    className="flex items-center gap-1"
                  >
                    {isExpanded ? (
                      <>
                        <ChevronUp className="w-4 h-4" />
                        Collapse
                      </>
                    ) : (
                      <>
                        <ChevronDown className="w-4 h-4" />
                        Expand
                      </>
                    )}
                  </Button>
                )}
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              {/* Show only first session if collapsed and multiple sessions, otherwise show all */}
              {(group.sessions.length === 1 || isExpanded
                ? group.sessions
                : [group.sessions[0]]
              ).map((session) => (
                <div key={session.id} className="border rounded-lg p-4 bg-muted/60">
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-3">
                    {/* Session info */}
                    <div className="flex-1 space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Calendar className="w-4 h-4 text-muted-foreground flex-shrink-0" />
                        <span className="font-medium">{formatDate(session.scheduledAt)}</span>
                        <Badge className="text-xs">{session.status}</Badge>
                        {session.isTrial && (
                          <Badge className="text-xs border-blue-500 text-blue-700 bg-blue-50 dark:bg-blue-950/20" variant="outline">
                            Trial
                          </Badge>
                        )}
                      </div>
                      <div className="flex items-center gap-2 text-sm text-muted-foreground">
                        <Clock className="w-4 h-4 flex-shrink-0" />
                        <span>{formatTime(session.scheduledAt)}</span>
                        <span>•</span>
                        <span>{session.duration} min</span>
                      </div>
                      {session.meetingPlatform && (
                        <div className="flex items-center gap-2 text-sm text-muted-foreground">
                          <Video className="w-4 h-4 flex-shrink-0" />
                          <span>{session.meetingPlatform}</span>
                        </div>
                      )}
                    </div>

                    {/* Join button */}
                    {session.status === "scheduled" && (
                      <Button
                        size="sm"
                        onClick={() => {
                          if (session.joinUrl) {
                            window.open(session.joinUrl, "_blank");
                          } else {
                            console.log("Join meeting clicked");
                          }
                        }}
                        className="w-full sm:w-auto"
                      >
                        Join meeting
                      </Button>
                    )}
                  </div>

                  {/* Show tutor's notes if session is completed */}
                  {(session.status === "completed" || session.status === "no_show") && session.feedbackFromTutor && (
                    <div className="mt-3 p-4 sm:p-5 rounded-xl border-l-4 border-blue-500 bg-gradient-to-br from-blue-50 to-blue-100/50 dark:from-blue-950/30 dark:to-blue-900/20 shadow-sm">
                      <div className="flex items-start gap-3">
                        <div className="w-10 h-10 rounded-lg bg-blue-500/10 dark:bg-blue-500/20 flex items-center justify-center flex-shrink-0">
                          <FileText className="w-5 h-5 text-blue-600 dark:text-blue-400" />
                        </div>
                        <div className="flex-1 space-y-2">
                          <span className="text-base font-semibold text-blue-900 dark:text-blue-100 block">
                            Session Summary
                          </span>
                          <div className="pl-4 border-l-2 border-blue-300 dark:border-blue-700">
                            <p className="text-sm text-blue-900 dark:text-blue-50 leading-relaxed whitespace-pre-wrap break-words">
                              {splitTopics(session.feedbackFromTutor).text}
                            </p>
                            <div className="mt-2"><TopicChips labels={splitTopics(session.feedbackFromTutor).labels} /></div>
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
