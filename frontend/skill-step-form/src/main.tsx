import { createRoot, hydrateRoot } from "react-dom/client";
import App from "./App.tsx";
import "./index.css";
import "./i18n/config";
import { installClientActionTracker } from "@/lib/clientActionContext";
import { hydratesPrerenderedPage } from "@/lib/prerender";

installClientActionTracker();

const container = document.getElementById("root")!;

// Hydrate only markup prerendered for this URL (scripts/prerender.mjs). Routes
// that weren't prerendered get the home page's HTML from the server's fallback,
// so that markup is dropped and the app mounts fresh.
if (hydratesPrerenderedPage()) {
  hydrateRoot(container, <App />);
} else {
  container.replaceChildren();
  createRoot(container).render(<App />);
}
