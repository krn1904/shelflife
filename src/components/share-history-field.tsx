/** Asked when someone goes back to a site they worked at before. Unticked is a fresh start. */
export function ShareHistoryField({ siteName }: { siteName: string }) {
  return (
    <label className="flex basis-full items-start gap-2 text-sm">
      <input type="checkbox" name="share_history" className="mt-0.5" />
      <span>
        They have worked at {siteName} before. Share its earlier messages with them?
        <span className="block text-xs text-muted">
          They would see every past note there and their own conversations, already marked as read. Leave this
          unticked for a fresh start.
        </span>
      </span>
    </label>
  );
}
