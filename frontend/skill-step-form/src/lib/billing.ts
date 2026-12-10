import { useQuery } from "@tanstack/react-query";
import { billingAPI, type BillingStatus, type PlanId } from "@/lib/api";
import { useAuth } from "@/contexts/AuthContext";

export const BILLING_STATUS_KEY = ["billing-status"] as const;

/** Plan + this month's AI usage for the signed-in user (undefined for guests). */
export function useBillingStatus() {
  const { user } = useAuth();
  return useQuery<BillingStatus>({
    queryKey: [...BILLING_STATUS_KEY, user?.id ?? null],
    queryFn: () => billingAPI.status(),
    enabled: !!user,
    staleTime: 60_000,
    retry: false,
  });
}

/** Monthly prices in euros, shown on the pricing page and in upgrade prompts. */
export const PLAN_PRICES: Record<PlanId, number> = { free: 0, pro: 7.99, coach: 29.99 };

export function formatEuro(amount: number, language: string): string {
  return new Intl.NumberFormat(language === "de" ? "de-DE" : "en-IE", {
    style: "currency",
    currency: "EUR",
    minimumFractionDigits: amount % 1 === 0 ? 0 : 2,
  }).format(amount);
}

/**
 * Send the user to the Lemon Squeezy checkout for `plan`. Guests sign in first and
 * come back to /pricing?plan=…, which starts the checkout again.
 */
export async function startCheckout(plan: Exclude<PlanId, "free">, isSignedIn: boolean): Promise<void> {
  if (!isSignedIn) {
    window.location.assign(`/login?redirect=${encodeURIComponent(`/pricing?plan=${plan}`)}`);
    return;
  }
  const { url } = await billingAPI.checkout(plan);
  window.location.assign(url);
}
