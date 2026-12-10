import { Link } from "react-router-dom";
import { CreditCard, ExternalLink, Sparkles, AlertCircle } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { useLanguage } from "@/contexts/LanguageContext";
import type { AiGroup } from "@/lib/api";
import { useBillingStatus } from "@/lib/billing";

const GROUPS: AiGroup[] = ["download", "review", "match", "writing"];

function formatDate(value: string | null, language: string) {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString(language === "de" ? "de-DE" : "en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

/** Plan, renewal date, this month's AI usage and the subscription portal link (Profile page). */
export function BillingCard() {
  const { t, language } = useLanguage();
  const { data: billing, isLoading, isError } = useBillingStatus();
  if (isLoading || isError || !billing) return null;

  const isFree = billing.plan === "free";
  const now = new Date();
  const nextMonth = new Date(now.getFullYear(), now.getMonth() + 1, 1);

  return (
    <Card className="mb-6">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <CreditCard className="h-5 w-5 text-primary" />
          {t("billing.profile.title")}
        </CardTitle>
        <CardDescription>{t("billing.profile.currentPlan")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="flex items-center gap-2 text-xl font-bold text-foreground">
              {!isFree && <Sparkles className="h-5 w-5 text-primary" />}
              {t(`billing.planNames.${billing.plan}`)}
            </p>
            {!isFree && billing.status === "cancelled" && billing.endsAt && (
              <p className="text-sm text-muted-foreground">
                {t("billing.profile.ends", { date: formatDate(billing.endsAt, language) })}
              </p>
            )}
            {!isFree && billing.status !== "cancelled" && billing.renewsAt && (
              <p className="text-sm text-muted-foreground">
                {t("billing.profile.renews", { date: formatDate(billing.renewsAt, language) })}
              </p>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {billing.portalUrl && !isFree && (
              <Button variant="outline" asChild>
                <a href={billing.portalUrl} target="_blank" rel="noopener noreferrer">
                  {t("billing.profile.manage")}
                  <ExternalLink className="ml-1.5 h-4 w-4" />
                </a>
              </Button>
            )}
            {billing.plan !== "coach" && (
              <Button asChild variant={isFree ? "default" : "outline"}>
                <Link to="/pricing">{isFree ? t("billing.profile.upgrade") : t("billing.profile.seePlans")}</Link>
              </Button>
            )}
          </div>
        </div>

        {billing.status === "past_due" && (
          <p className="flex items-start gap-2 rounded-lg bg-destructive/10 p-3 text-sm text-destructive">
            <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0" />
            {t("billing.profile.pastDue")}
          </p>
        )}

        <div>
          <p className="mb-3 text-sm font-semibold text-foreground">{t("billing.profile.usageTitle")}</p>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {GROUPS.map((group) => {
              const { used, limit } = billing.usage[group];
              return (
                <div key={group} className="rounded-xl border border-border/70 p-3">
                  <p className="text-sm text-muted-foreground">{t(`billing.groups.${group}`)}</p>
                  <p className="mt-1 font-semibold text-foreground">
                    {limit === null
                      ? t("billing.profile.unlimited")
                      : t("billing.profile.usageOf", { used: Math.min(used, limit), limit })}
                  </p>
                  {limit !== null && <Progress value={(Math.min(used, limit) / limit) * 100} className="mt-2 h-1.5" />}
                </div>
              );
            })}
          </div>
          {isFree && (
            <p className="mt-3 text-xs text-muted-foreground">
              {t("billing.profile.resets", {
                date: nextMonth.toLocaleDateString(language === "de" ? "de-DE" : "en-GB", {
                  day: "numeric",
                  month: "long",
                }),
              })}
            </p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
