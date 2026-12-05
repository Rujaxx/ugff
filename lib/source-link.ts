/** Where the record behind a cash entry can be read, or null if it has no screen of its own. */
export function sourceHref(
  sourceType: string | null,
  sourceId: string | null,
  loanId: string | null = null,
): string | null {
  if (!sourceType || !sourceId) return null;
  if (sourceType === "payment") return `/payments/${sourceId}`;
  if (sourceType === "expense") return `/expenses/${sourceId}`;
  if (loanId) return `/loans/${loanId}`;
  return null;
}
