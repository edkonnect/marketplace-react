import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";

const COOLDOWN_MS = 10 * 60 * 1000;
const MAX_MESSAGE_LENGTH = 1000;
const FROM_ADDRESS = "admin@edkonnect-academy.com";
const SUBJECT = "Your child hasn't joined their session yet";

/** Emails the parent that the student hasn't joined. Does NOT change session status. */
export function NotifyParentButton({ sessionId }: { sessionId: number }) {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const [sentAt, setSentAt] = useState<number | null>(null);
  const [message, setMessage] = useState("");

  // Same name logic as the server: first + last name, else account name.
  const u = user as any;
  const tutorName =
    `${u?.firstName || ""} ${u?.lastName || ""}`.trim() || u?.name || "your child's tutor";

  // Re-enable the button once the 10 minutes are over.
  useEffect(() => {
    if (sentAt === null) return;
    const remaining = Math.max(0, sentAt + COOLDOWN_MS - Date.now());
    const timer = setTimeout(() => setSentAt(null), remaining);
    return () => clearTimeout(timer);
  }, [sentAt]);

  const mutation = trpc.session.remindParentLate.useMutation({
    onSuccess: () => {
      toast.success("Reminder email sent to the parent");
      setSentAt(Date.now());
      setMessage("");
    },
    onError: (e) => toast.error(e.message),
    onSettled: () => setOpen(false),
  });

  const recentlySent = sentAt !== null;
  const trimmedMessage = message.trim();

  return (
    <>
      <Button
        size="sm"
        variant="outline"
        onClick={() => setOpen(true)}
        disabled={mutation.isPending || recentlySent}
        title={recentlySent ? "You can send another reminder after 10 minutes" : ""}
      >
               {recentlySent ? "Reminder sent" : "Notify No Show"}
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Preview email to parent</DialogTitle>
          </DialogHeader>

          <div className="rounded-md border bg-muted/30 p-4 text-sm space-y-3">
            <div className="text-xs text-muted-foreground space-y-0.5">
              <p><span className="font-semibold">From:</span> {FROM_ADDRESS}</p>
              <p><span className="font-semibold">To:</span> the parent of this session</p>
              <p><span className="font-semibold">Subject:</span> {SUBJECT}</p>
            </div>
            <div className="border-t pt-3 space-y-2">
              <p>Dear Parent,</p>
              <p>This is the session notification from {tutorName}.</p>
              <p>
                Your student has a session scheduled with me right now, but they haven't joined
                yet. Please remind them to log in. I'll be on the call for another 10 minutes
                before I log off, and if I don't see them in the session, this will be marked as a
                'no-show.'
              </p>
              {trimmedMessage && (
                <div className="border-l-4 border-primary bg-background/60 px-3 py-2">
                  <p className="text-xs font-semibold text-muted-foreground mb-1">
                    Message from {tutorName}:
                  </p>
                  <p className="whitespace-pre-wrap">{trimmedMessage}</p>
                </div>
              )}
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor={`notify-msg-${sessionId}`}>Add a message (optional)</Label>
            <Textarea
              id={`notify-msg-${sessionId}`}
              value={message}
              onChange={(e) => setMessage(e.target.value.slice(0, MAX_MESSAGE_LENGTH))}
              placeholder="E.g., I'm on the Zoom link now. Please ask them to join using the link in their dashboard."
              className="min-h-[80px] text-sm"
            />
            <p className="text-xs text-muted-foreground text-right">
              {message.length}/{MAX_MESSAGE_LENGTH}
            </p>
          </div>

          <p className="text-xs text-muted-foreground">
            Sending this email does not mark the session as a no-show.
          </p>

          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              disabled={mutation.isPending}
              onClick={() =>
                mutation.mutate({
                  sessionId,
                  message: trimmedMessage || undefined,
                })
              }
            >
              {mutation.isPending ? "Sending…" : "Send email"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}