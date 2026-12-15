/**
 * Prerendered pages (scripts/prerender.mjs) stamp #root with the route they were
 * rendered for. The server falls back to the prerendered home page for every
 * other route (e.g. /create/start), so markup is only hydrated when it was made
 * for this exact URL; anything else is thrown away and mounted fresh.
 */
export const PRERENDERED_ROUTE_ATTR = "data-prerendered-route";

const normalizePath = (path: string) =>
  path.length > 1 ? path.replace(/\/+$/, "") || "/" : path;

/** True when #root holds prerendered markup made for the current URL. */
export const hydratesPrerenderedPage = (): boolean => {
  if (typeof document === "undefined") return false;
  const root = document.getElementById("root");
  const route = root?.getAttribute(PRERENDERED_ROUTE_ATTR);
  return (
    !!root?.hasChildNodes() &&
    route != null &&
    normalizePath(route) === normalizePath(window.location.pathname)
  );
};
