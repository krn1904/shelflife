import { NEW_MESSAGE_ID } from '@/lib/messages/messages';

/** Shown instead of the reply box when the staff member could never read the reply. */
export function ClosedThread({
  reason,
  staffName,
  siteName,
}: {
  reason: 'left' | 'hidden';
  staffName: string;
  siteName: string;
}) {
  if (reason === 'left') {
    return (
      <p className="mt-3 text-sm text-muted">
        Closed. {staffName} is no longer on staff at {siteName}.
      </p>
    );
  }
  return (
    <div className="mt-3 flex flex-wrap items-center gap-3 text-sm text-muted">
      <p>Closed. {staffName} can&apos;t see this conversation any more. Send staff a new message to reach them.</p>
      <a href={`#${NEW_MESSAGE_ID}`} className="btn btn-outline btn-sm">Start a new message</a>
    </div>
  );
}
