import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Check, Minus, Sparkles, Users, FileText, Target, PenLine, Briefcase } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { useLanguage } from "@/contexts/LanguageContext";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { SEO } from "@/components/SEO";
import type { PlanId } from "@/lib/api";
import { PLAN_PRICES, formatEuro, startCheckout, useBillingStatus } from "@/lib/billing";
import { cn } from "@/lib/utils";

const PLANS: PlanId[] = ["free", "pro", "coach"];
const FREE_LIMIT = 3;
const WHY_ICONS = [Briefcase, Target, FileText, PenLine];

type Cell = boolean | "limited" | "unlimited";
const COMPARE_ROWS: Array<{ key: string; cells: [Cell, Cell, Cell] }> = [
  { key: "resumes", cells: [true, true, true] },
  { key: "coverLetters", cells: [true, true, true] },
  { key: "tracker", cells: [false, true, true] },
  { key: "review", cells: ["limited", "unlimited", "unlimited"] },
  { key: "match", cells: ["limited", "unlimited", "unlimited"] },
  { key: "writing", cells: ["limited", "unlimited", "unlimited"] },
  { key: "portfolio", cells: [false, false, true] },
  { key: "coaching", cells: [false, false, true] },
];

const Pricing = () => {
  const { t, language } = useLanguage();
  const { user } = useAuth();
  const { toast } = useToast();
  const { data: billing } = useBillingStatus();
  const [searchParams, setSearchParams] = useSearchParams();
  const [pending, setPending] = useState<PlanId | null>(null);
  const resumedCheckout = useRef(false);

  const currentPlan: PlanId | null = user ? billing?.plan ?? null : null;
  // Guests can't see the status; let them try (they sign in first).
  const checkoutAvailable = !user || billing?.checkoutAvailable !== false;

  const buy = async (plan: Exclude<PlanId, "free">) => {
    setPending(plan);
    try {
      await startCheckout(plan, !!user);
    } catch {
      toast({ title: t("pages.pricing.checkoutError"), variant: "destructive" });
      setPending(null);
    }
  };

  // Back from sign-in with ?plan=pro|coach: continue to the checkout they picked.
  useEffect(() => {
    const plan = searchParams.get("plan");
    if (resumedCheckout.current || !user || !billing) return;
    if (plan !== "pro" && plan !== "coach") return;
    resumedCheckout.current = true;
    setSearchParams({}, { replace: true });
    if (billing.plan !== plan && billing.checkoutAvailable) void buy(plan);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, billing, searchParams]);

  // Arrays from the locale files; fall back to [] if a key is missing (t returns the key string).
  const list = <T,>(key: string): T[] => {
    const value = t(key, { returnObjects: true }) as unknown;
    return Array.isArray(value) ? (value as T[]) : [];
  };
  const features = (plan: PlanId) => list<string>(`pages.pricing.plans.${plan}.features`);
  const whyItems = list<{ title: string; body: string }>("pages.pricing.why.items");
  const faqItems = list<{ q: string; a: string }>("pages.pricing.faq.items");

  const renderCell = (cell: Cell) => {
    if (cell === "limited") return t("pages.pricing.compare.perMonthShort", { count: FREE_LIMIT });
    if (cell === "unlimited")
      return <span className="font-semibold text-foreground">{t("pages.pricing.compare.unlimited")}</span>;
    return cell ? (
      <Check className="mx-auto h-5 w-5 text-emerald-600" aria-label="✓" />
    ) : (
      <Minus className="mx-auto h-5 w-5 text-muted-foreground/50" aria-label="—" />
    );
  };

  return (
    <>
      <SEO
        title={language === "de" ? "Preise – Lebenslauf kostenlos, Pro ab 7,99 € | 123Resume" : "Pricing – Free resume builder, Pro from €7.99 | 123Resume"}
        description={
          language === "de"
            ? "Lebenslauf kostenlos erstellen. Pro für 7,99 €/Monat: unbegrenzte KI-Bewertung, Job-Abgleich und Schreibhilfe. Pro + Coaching mit wöchentlichem 1:1-Gespräch."
            : "Build your resume for free. Pro for €7.99/month: unlimited AI review, job matching and writing help. Pro + Coaching adds a weekly 1:1 call."
        }
        keywords="resume builder pricing, CV builder Pro, Lebenslauf Generator Preise, career coaching"
        url="https://123resume.de/pricing"
      />
      <div className="min-h-screen bg-muted/40">
        <div className="container mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-20">
          {/* Header */}
          <div className="mx-auto mb-12 max-w-2xl text-center">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-3 py-1 text-sm font-semibold text-primary">
              <Sparkles className="h-4 w-4" />
              {t("pages.pricing.badge")}
            </span>
            <h1 className="mt-4 text-4xl font-bold tracking-tight text-foreground sm:text-5xl">
              {t("pages.pricing.title")}
            </h1>
            <p className="mt-4 text-lg text-muted-foreground">{t("pages.pricing.subtitle")}</p>
          </div>

          {/* Plans */}
          <div className="grid gap-6 lg:grid-cols-3 lg:items-stretch">
            {PLANS.map((plan) => {
              const isPro = plan === "pro";
              const isCoach = plan === "coach";
              const isCurrent = currentPlan === plan;
              const price = PLAN_PRICES[plan];
              return (
                <div
                  key={plan}
                  className={cn(
                    "relative flex flex-col rounded-3xl border bg-white p-7 shadow-sm dark:bg-card sm:p-8",
                    isPro ? "border-2 border-primary shadow-lg lg:-my-3 lg:py-11" : "border-border/70",
                  )}
                >
                  {(isPro || isCoach) && (
                    <span
                      className={cn(
                        "absolute -top-3 left-7 inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-semibold",
                        isPro ? "bg-primary text-primary-foreground" : "bg-[#5b2a86] text-white",
                      )}
                    >
                      {isPro ? <Sparkles className="h-3.5 w-3.5" /> : <Users className="h-3.5 w-3.5" />}
                      {isPro ? t("pages.pricing.mostPopular") : t("pages.pricing.personal")}
                    </span>
                  )}
                  <h2 className="text-xl font-bold text-foreground">{t(`pages.pricing.plans.${plan}.name`)}</h2>
                  <p className="mt-1 text-sm text-muted-foreground lg:min-h-[2.5rem]">
                    {t(`pages.pricing.plans.${plan}.tagline`)}
                  </p>
                  <div className="mt-5 flex items-baseline gap-1.5">
                    <span className="text-4xl font-bold tracking-tight text-foreground">
                      {formatEuro(price, language)}
                    </span>
                    <span className="text-muted-foreground">
                      {plan === "free" ? t("pages.pricing.forever") : t("pages.pricing.perMonth")}
                    </span>
                  </div>

                  <div className="mt-6">
                    {isCurrent ? (
                      <Button size="lg" variant="outline" className="w-full" disabled>
                        <Check className="mr-1.5 h-4 w-4" />
                        {t("pages.pricing.currentPlan")}
                      </Button>
                    ) : plan === "free" ? (
                      <Button size="lg" variant="outline" className="w-full" asChild>
                        <Link to={user ? "/resumes" : "/create/start"}>{t("pages.pricing.plans.free.cta")}</Link>
                      </Button>
                    ) : (
                      <Button
                        size="lg"
                        className={cn("w-full", isCoach && "bg-[#5b2a86] hover:bg-[#5b2a86]/90")}
                        variant={isPro || isCoach ? "default" : "outline"}
                        disabled={!checkoutAvailable || pending !== null}
                        onClick={() => buy(plan)}
                      >
                        {checkoutAvailable ? t(`pages.pricing.plans.${plan}.cta`) : t("pages.pricing.comingSoon")}
                      </Button>
                    )}
                  </div>

                  <ul className="mt-7 space-y-3">
                    {features(plan).map((feature, i) => (
                      <li key={feature} className="flex items-start gap-3 text-sm">
                        <Check
                          className={cn(
                            "mt-0.5 h-5 w-5 flex-shrink-0",
                            i === 0 && plan !== "free" ? "text-muted-foreground" : "text-emerald-600",
                          )}
                        />
                        <span
                          className={cn(
                            i === 0 && plan !== "free" ? "text-muted-foreground" : "font-medium text-foreground",
                          )}
                        >
                          {feature}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>
          <p className="mt-6 text-center text-sm text-muted-foreground">{t("pages.pricing.vatNote")}</p>

          {/* Why Pro */}
          <section className="mt-20">
            <h2 className="text-center text-3xl font-bold text-foreground">{t("pages.pricing.why.title")}</h2>
            <div className="mt-8 grid gap-5 md:grid-cols-2 lg:grid-cols-4">
              {whyItems.map((item, i) => {
                const Icon = WHY_ICONS[i] ?? Sparkles;
                return (
                  <div key={item.title} className="rounded-2xl border border-border/70 bg-white p-6 dark:bg-card">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10">
                      <Icon className="h-5 w-5 text-primary" />
                    </div>
                    <h3 className="mt-4 font-semibold text-foreground">{item.title}</h3>
                    <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{item.body}</p>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Comparison */}
          <section className="mt-20">
            <h2 className="text-center text-3xl font-bold text-foreground">{t("pages.pricing.compare.title")}</h2>
            <div className="mt-8 overflow-x-auto rounded-2xl border border-border/70 bg-white dark:bg-card">
              <table className="w-full min-w-[560px] text-sm">
                <thead>
                  <tr className="border-b border-border/70">
                    <th className="p-4 text-left font-semibold text-muted-foreground">
                      {t("pages.pricing.compare.feature")}
                    </th>
                    {PLANS.map((plan) => (
                      <th
                        key={plan}
                        className={cn(
                          "w-[22%] p-4 text-center font-semibold text-foreground",
                          plan === "pro" && "bg-primary/5",
                        )}
                      >
                        {t(`pages.pricing.plans.${plan}.name`)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {COMPARE_ROWS.map((row) => (
                    <tr key={row.key} className="border-b border-border/50 last:border-0">
                      <td className="p-4 text-foreground">{t(`pages.pricing.compare.rows.${row.key}`)}</td>
                      {row.cells.map((cell, i) => (
                        <td
                          key={i}
                          className={cn("p-4 text-center text-muted-foreground", i === 1 && "bg-primary/5")}
                        >
                          {renderCell(cell)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* FAQ */}
          <section className="mx-auto mt-20 max-w-3xl">
            <h2 className="text-center text-3xl font-bold text-foreground">{t("pages.pricing.faq.title")}</h2>
            <Accordion type="single" collapsible className="mt-8 rounded-2xl border border-border/70 bg-white px-6 dark:bg-card">
              {faqItems.map((item, i) => (
                <AccordionItem key={item.q} value={`faq-${i}`} className={cn(i === faqItems.length - 1 && "border-b-0")}>
                  <AccordionTrigger className="text-left font-semibold">{item.q}</AccordionTrigger>
                  <AccordionContent className="text-muted-foreground">{item.a}</AccordionContent>
                </AccordionItem>
              ))}
            </Accordion>
          </section>
        </div>
      </div>
    </>
  );
};

export default Pricing;
