// Educt fork: the fork's server never updates itself. Upstream's remote updater downloads the
// releases of stablyai/orca, and installing one replaces the fork's server (its users, roles, bot
// rules and audit) with the official one. Since v1.4.311 upstream loads that updater when a
// supervised Linux server starts; the fork answers as an install upstream can't update, so a paired
// app is told to update by hand. The fork's server is updated by installing the fork's own package.

/** Whether upstream's remote updater may load in this server: never, in the fork. */
export function eductUpstreamServerUpdaterLoads(): boolean {
  return false
}
