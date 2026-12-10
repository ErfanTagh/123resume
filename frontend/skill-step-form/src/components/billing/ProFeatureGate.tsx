import type { ReactNode } from "react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { Lock, Check, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useLanguage } from "@/contexts/LanguageContext";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import type { ProFeature } from "@/lib/api";
import { PLAN_PRICES, formatEuro, startCheckout, useBillingStatus } from "@/lib/billing";

/**
 * Renders `children` for Pro and Coaching users, and an upgrade card for free users.
 * While the plan is loading nothing renders, so the feature never calls its API
 * (and pops the upgrade dialog) for someone who can't use it. If the plan lookup
 * fails, the feature renders and the server decides.
 */
export function ProFeatureGate({ feature, children }: { feature: ProFeature; children: ReactNode }) {
  const { t, language } = useLanguage();
  const { user } = useAuth();
  const { toast } = useToast();
  const { data: billing, isLoading, isError } = useBillingStatus();
  const [busy, setBusy] = useState(false);

  if (isError || billing?.proFeatures) return <>{children}</>;
  if (isLoading || !billing) {
    return (
      <div className="flex justify-center py-12">
        <div className="inline-block h-10 w-10 animate-spin rounded-full border-4 border-primary border-t-transparent" />
      </div>
    );
  }

  const points = t(`billing.proGate.${feature}.points`, { returnObjects: true }) as unknown;
  const upgrade = async () => {
    setBusy(true);
    try {
      await startCheckout("pro", !!user);
    } catch {
      toast({ title: t("pages.pricing.checkoutError"), variant: "destructive" });
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-2xl rounded-3xl border border-primary/30 bg-white p-7 shadow-sm dark:bg-card sm:p-9">
      <div className="flex h-12 w-12 items-center justify-center rounded-full bg-primary/10">
        <Lock className="h-6 w-6 text-primary" />
      </div>
      <h2 className="mt-4 text-2xl font-bold text-foreground">{t(`billing.proGate.${feature}.title`)}</h2>
      <p className="mt-2 text-muted-foreground">{t(`billing.proGate.${feature}.body`)}</p>
      {Array.isArray(points) && (
        <ul className="mt-5 space-y-2.5">
          {(points as string[]).map((point) => (
            <li key={point} className="flex items-start gap-3 text-sm font-medium text-foreground">
              <Check className="mt-0.5 h-5 w-5 flex-shrink-0 text-emerald-600" />
              {point}
            </li>
          ))}
        </ul>
      )}
      <div className="mt-7 flex flex-col gap-3 sm:flex-row sm:items-center">
        <Button size="lg" onClick={upgrade} disabled={busy || !billing.checkoutAvailable}>
          <Sparkles className="mr-1.5 h-4 w-4" />
          {t("billing.upgrade.ctaPro")} · {formatEuro(PLAN_PRICES.pro, language)}
          {t("pages.pricing.perMonth")}
        </Button>
        <Button size="lg" variant="ghost" asChild>
          <Link to="/pricing">{t("billing.upgrade.comparePlans")}</Link>
        </Button>
      </div>
    </div>
  );
}
