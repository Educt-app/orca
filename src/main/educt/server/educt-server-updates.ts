// Educt fork: the fork's server never updates itself. Upstream's remote updater downloads the
// releases of stablyai/orca, and installing one replaces the fork's server (its users, roles, bot
// rules and audit) with the official one. Since v1.4.311 upstream loads that updater when a
// supervised Linux server starts; the fork's start describes its launch as one upstream doesn't
// serve, so the updater never loads and a paired app is told to update by hand. Upstream's own
// updater code and tests stay as they are. The fork's server is updated by installing the fork's
// own package.

/** A server's launch facts as upstream's updater is to see them in the fork: never the launch of a
 *  supervisor that performs cutovers, which is the only one upstream updates. */
export function eductServerUpdaterLaunch<Launch extends { supervisorOwned: boolean }>(
  launch: Launch
): Launch {
  return { ...launch, supervisorOwned: false }
}
