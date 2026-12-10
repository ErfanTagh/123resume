import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Sparkles } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { useLanguage } from "@/contexts/LanguageContext";
import { useAuth } from "@/contexts/AuthContext";
import { UPGRADE_REQUIRED_EVENT, type UpgradeReason } from "@/lib/api";
import { BILLING_STATUS_KEY, PLAN_PRICES, formatEuro, startCheckout } from "@/lib/billing";
import { LANDING_TEMPLATE_CATALOG } from "@/lib/landingTemplateCatalog";

// The builder re-runs the AI review on its own (e.g. each time the review step
// opens), so don't show the same prompt again right away.
const REPEAT_AFTER_MS = 10 * 60 * 1000;

function reasonKey(r: UpgradeReason) {
  // Downloading is a click every time, so always explain why it didn't work.
  const isDownload = r.code === "template_requires_pro" || (r.code === "ai_limit_reached" && r.group === "download");
  if (isDownload) return `${r.code}:${Date.now()}`;
  if (r.code === "ai_limit_reached") return `${r.code}:${r.group}`;
  if (r.code === "pro_required") return `${r.code}:${r.feature}`;
  return r.code;
}

/** First day of next month, when the free allowance starts again. */
function nextMonthStart(language: string) {
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  return d.toLocaleDateString(language === "de" ? "de-DE" : "en-GB", { day: "numeric", month: "long" });
}

/** App-wide prompt shown when the server answers 402 (plan limit). Mounted once in App. */
export function UpgradeDialog() {
  const { t, language } = useLanguage();
  const { user } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [reason, setReason] = useState<UpgradeReason | null>(null);
  const [busy, setBusy] = useState(false);
  const lastShown = useRef<Record<string, number>>({});

  useEffect(() => {
    const onUpgrade = (e: Event) => {
      const detail = (e as CustomEvent<UpgradeReason>).detail;
      if (!detail) return;
      // Usage changed on the server; refresh what the profile/pricing pages show.
      void queryClient.invalidateQueries({ queryKey: BILLING_STATUS_KEY });
      const key = reasonKey(detail);
      const now = Date.now();
      if (now - (lastShown.current[key] ?? 0) < REPEAT_AFTER_MS) return;
      lastShown.current[key] = now;
      setReason(detail);
    };
    window.addEventListener(UPGRADE_REQUIRED_EVENT, onUpgrade);
    return () => window.removeEventListener(UPGRADE_REQUIRED_EVENT, onUpgrade);
  }, [queryClient]);

  const plan = reason?.code === "portfolio_requires_coach" ? "coach" : "pro";
  const templateName = (id: string) => {
    const item = LANDING_TEMPLATE_CATALOG.find((c) => c.key === id);
    return item ? t(`landing.${item.nameKey}`) : id;
  };
  const price = formatEuro(PLAN_PRICES[plan], language);

  const upgrade = async () => {
    setBusy(true);
    try {
      await startCheckout(plan, !!user);
    } catch {
      toast({ title: t("pages.pricing.checkoutError"), variant: "destructive" });
      setBusy(false);
    }
  };

  return (
    <Dialog open={!!reason} onOpenChange={(open) => !open && setReason(null)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <div className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 sm:mx-0">
            <Sparkles className="h-6 w-6 text-primary" />
          </div>
          <DialogTitle className="text-xl leading-snug">
            {reason?.code === "ai_limit_reached"
              ? t("billing.upgrade.limitTitle", { feature: t(`billing.groups.${reason.group}`) })
              : reason?.code === "pro_required"
                ? t(`billing.upgrade.proFeatureTitle.${reason.feature}`)
                : reason?.code === "template_requires_pro"
                  ? t("billing.upgrade.templateTitle", { name: templateName(reason.template) })
                  : t("billing.upgrade.portfolioTitle")}
          </DialogTitle>
          <DialogDescription className="text-base">
            {reason?.code === "ai_limit_reached"
              ? t("billing.upgrade.limitBody", {
                  limit: reason.limit,
                  date: nextMonthStart(language),
                  price,
                })
              : reason?.code === "pro_required"
                ? t("billing.upgrade.proFeatureBody", { price })
                : reason?.code === "template_requires_pro"
                  ? t("billing.upgrade.templateBody", { price })
                  : t("billing.upgrade.portfolioBody", { price })}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="flex-col gap-2 sm:flex-col sm:space-x-0">
          <Button size="lg" className="w-full" onClick={upgrade} disabled={busy}>
            {plan === "coach" ? t("billing.upgrade.ctaCoach") : t("billing.upgrade.ctaPro")}
            {" · "}
            {price}
            {t("pages.pricing.perMonth")}
          </Button>
          <div className="flex w-full items-center justify-between gap-2">
            <Button variant="ghost" onClick={() => setReason(null)}>
              {t("billing.upgrade.notNow")}
            </Button>
            <Button variant="link" asChild onClick={() => setReason(null)}>
              <Link to="/pricing">{t("billing.upgrade.comparePlans")}</Link>
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
