import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { CheckCircle2, Loader2, CalendarClock } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { useLanguage } from "@/contexts/LanguageContext";
import { BILLING_STATUS_KEY, useBillingStatus } from "@/lib/billing";

// Lemon Squeezy redirects here right after payment; its webhook usually lands
// within a few seconds, so poll the status for a short while.
const POLL_MS = 2000;
const GIVE_UP_MS = 45000;

const BillingSuccess = () => {
  const { t } = useLanguage();
  const [searchParams] = useSearchParams();
  const expected = searchParams.get("plan") === "coach" ? "coach" : "pro";
  const queryClient = useQueryClient();
  const { data: billing } = useBillingStatus();
  const [gaveUp, setGaveUp] = useState(false);

  const active = billing?.plan === expected || (expected === "pro" && billing?.plan === "coach");
  const plan = active ? billing!.plan : expected;

  useEffect(() => {
    if (active) return;
    const poll = window.setInterval(
      () => void queryClient.invalidateQueries({ queryKey: BILLING_STATUS_KEY }),
      POLL_MS,
    );
    const stop = window.setTimeout(() => {
      window.clearInterval(poll);
      setGaveUp(true);
    }, GIVE_UP_MS);
    return () => {
      window.clearInterval(poll);
      window.clearTimeout(stop);
    };
  }, [active, queryClient]);

  return (
    <div className="min-h-[70vh] bg-muted/40 px-4 py-16">
      <div className="mx-auto max-w-xl rounded-3xl border border-border/70 bg-white p-8 text-center shadow-sm dark:bg-card sm:p-10">
        {active || gaveUp ? (
          <CheckCircle2 className="mx-auto h-14 w-14 text-emerald-600" />
        ) : (
          <Loader2 className="mx-auto h-14 w-14 animate-spin text-primary" />
        )}
        <h1 className="mt-5 text-3xl font-bold text-foreground">
          {t("billing.success.title", { plan: t(`billing.planNames.${plan}`) })}
        </h1>

        {!active && !gaveUp && <p className="mt-3 text-muted-foreground">{t("billing.success.pending")}</p>}
        {!active && gaveUp && <p className="mt-3 text-muted-foreground">{t("billing.success.delayed")}</p>}

        {plan === "coach" ? (
          <div className="mt-6 flex items-start gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 text-left">
            <CalendarClock className="mt-0.5 h-5 w-5 flex-shrink-0 text-emerald-600" />
            <p className="text-sm font-medium text-emerald-800">{t("billing.success.coachBody")}</p>
          </div>
        ) : (
          active && <p className="mt-3 text-muted-foreground">{t("billing.success.proBody")}</p>
        )}

        <p className="mt-4 text-sm text-muted-foreground">{t("billing.success.receipt")}</p>

        <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:justify-center">
          <Button size="lg" asChild>
            <Link to="/resumes">{t("billing.success.toResumes")}</Link>
          </Button>
          {plan === "coach" && (
            <Button size="lg" variant="outline" asChild>
              <Link to="/resumes?tab=portfolio">{t("billing.success.toPortfolio")}</Link>
            </Button>
          )}
        </div>
      </div>
    </div>
  );
};

export default BillingSuccess;
