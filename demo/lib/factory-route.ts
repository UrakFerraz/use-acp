/**
 * The Software Factory's own routes, as URL hashes (upstream's visualizer routes the same way):
 *
 *   #/factory                      the runs grid
 *   #/factory/<adwId>              one run's waterfall
 *   #/factory/<adwId>/<phaseId>    ... with that phase's detail open below it
 *
 * The hash is what makes a run linkable (the factory agent prints `#/factory/<adwId>` into the
 * chat) and makes the browser's back button walk run -> grid.
 */

export type FactoryRoute =
  | { page: "runs" }
  | { page: "run"; adwId: string; phaseId: string | null };

const PREFIX = "#/factory";

/** The route a hash names, or null when it isn't a factory hash at all. */
export function parseFactoryHash(hash: string): FactoryRoute | null {
  if (hash !== PREFIX && !hash.startsWith(`${PREFIX}/`)) return null;
  const [adwId, phaseId] = hash
    .slice(PREFIX.length)
    .split("/")
    .filter(Boolean)
    .map((part) => decodeURIComponent(part));
  if (!adwId) return { page: "runs" };
  return { page: "run", adwId, phaseId: phaseId ?? null };
}

export function factoryHash(route: FactoryRoute): string {
  if (route.page === "runs") return PREFIX;
  const run = `${PREFIX}/${encodeURIComponent(route.adwId)}`;
  return route.phaseId ? `${run}/${encodeURIComponent(route.phaseId)}` : run;
}
