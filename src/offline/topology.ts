/**
 * User-facing statements for the offline mode (OD-5 spec §2, D7).
 *
 * Kept as constants so the README, the UI, and the tests quote the SAME
 * text. The topology statement must appear verbatim in the product UI and
 * in the README — the mode is never labeled "mesh".
 */

export const TOPOLOGY_STATEMENT =
  "Devices connect through the hotspot phone. Range depends on that phone's signal \u2014 about a city block outdoors with clear line of sight. This is not a relay network.";

export const PHI_WARNING =
  'This channel is unmanaged and not for patient identifiers. Messages exist only in device memory and vanish when the session ends.';

export const SESSION_ENDED_NOTICE =
  'Session ended. Messages are gone \u2014 they were never stored.';
