import type { CVFormData } from "@/components/cv-form/types";

/**
 * A resume uploaded in the create guide, waiting for the builder. Too big for
 * the URL, so it waits in this tab's sessionStorage; /create?import=1 picks it up.
 */
const IMPORT_KEY = "createGuideImport";

export function saveGuideImport(data: Partial<CVFormData>): void {
  try {
    sessionStorage.setItem(IMPORT_KEY, JSON.stringify(data));
  } catch {
    /* storage full or blocked: the builder starts empty instead */
  }
}

export function loadGuideImport(): Partial<CVFormData> | null {
  try {
    const raw = sessionStorage.getItem(IMPORT_KEY);
    const data = raw ? JSON.parse(raw) : null;
    return data && typeof data === "object" ? (data as Partial<CVFormData>) : null;
  } catch {
    return null;
  }
}

export function clearGuideImport(): void {
  try {
    sessionStorage.removeItem(IMPORT_KEY);
  } catch {
    /* nothing to clear */
  }
}
