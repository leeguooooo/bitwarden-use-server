// Compatible clients can omit fractional seconds. Allocate the next distinct
// whole second even for a legacy fractional timestamp or a clock rollback.
// Never round incoming write preconditions.
export function entryRevision(previous) {
  const now = Math.floor(Date.now() / 1000)
  const second = previous == null ? now : Math.max(now, Math.floor(Date.parse(previous) / 1000) + 1)
  return new Date(second * 1000).toISOString()
}
