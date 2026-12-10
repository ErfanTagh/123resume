import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  Check,
  X,
  Sparkles,
  Users,
  FileText,
  Target,
  PenLine,
  Briefcase,
  Bot,
  Download,
  ShieldCheck,
  ArrowRight,
} from "lucide-react";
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
import type { CVTemplate } from "@/components/cv-form/types";
import { PLAN_PRICES, formatEuro, startCheckout, useBillingStatus } from "@/lib/billing";
import { LANDING_TEMPLATE_CATALOG, isProTemplate } from "@/lib/landingTemplateCatalog";
import { LandingTemplatePreview } from "@/pages/LandingTemplatePreview";
import { cn } from "@/lib/utils";

const PLANS: PlanId[] = ["free", "pro", "coach"];
const WHY_ICONS = [Briefcase, Target, Bot, FileText, PenLine, Download];
const PRO_TEMPLATES = LANDING_TEMPLATE_CATALOG.filter((item) => isProTemplate(item.key));
/** The homepage's sunset palette (index.css), cycled across the "Why go Pro?" icons. */
const SUNSET = ["--sunset-violet", "--sunset-pink", "--sunset-orange"];

/** Small pill above a section heading, as on the homepage. */
const SectionBadge = ({ children }: { children: ReactNode }) => (
  <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-primary/20 bg-primary/5 px-3 py-1 text-xs font-semibold tracking-wide text-primary">
    <span className="h-1.5 w-1.5 rounded-full bg-primary" />
    {children}
  </div>
);

/** true/false = included or not; a string is a key under pages.pricing.compare.values. */
type Cell = boolean | "limited" | "unlimited" | "templatesFree" | "templatesAll";
const COMPARE_ROWS: Array<{ key: string; cells: [Cell, Cell, Cell] }> = [
  { key: "resumes", cells: [true, true, true] },
  { key: "templates", cells: ["templatesFree", "templatesAll", "templatesAll"] },
  { key: "downloads", cells: ["limited", "unlimited", "unlimited"] },
  { key: "review", cells: ["limited", "unlimited", "unlimited"] },
  { key: "match", cells: ["limited", "unlimited", "unlimited"] },
  { key: "writing", cells: ["limited", "unlimited", "unlimited"] },
  { key: "tracker", cells: [false, true, true] },
  { key: "suggestions", cells: [false, true, true] },
  { key: "connector", cells: [false, true, true] },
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
  const whyItems = list<{ title: string; body: string }>("pages.pricing.why.items");
  const faqItems = list<{ q: string; a: string }>("pages.pricing.faq.items");
  const trust = list<string>("pages.pricing.trust");
  const proPerDay = formatEuro(Math.round((PLAN_PRICES.pro / 30) * 100) / 100, language);

  // Headline with one word in the sunset gradient, like the homepage hero.
  const renderTitle = () => {
    const title = t("pages.pricing.title");
    const accent = t("pages.pricing.titleAccent");
    const at = accent ? title.indexOf(accent) : -1;
    if (at < 0) return title;
    return (
      <>
        {title.slice(0, at)}
        <span className="bg-gradient-to-r from-[hsl(var(--sunset-violet))] via-[hsl(var(--sunset-pink))] to-[hsl(var(--sunset-orange))] bg-clip-text text-transparent">
          {accent}
        </span>
        {title.slice(at + accent.length)}
      </>
    );
  };

  const renderCell = (cell: Cell, column: number) => {
    if (typeof cell === "string") {
      const strong = cell === "unlimited" || cell === "templatesAll";
      return (
        <span className={cn(strong ? "font-semibold text-foreground" : "text-muted-foreground")}>
          {t(`pages.pricing.compare.values.${cell}`)}
        </span>
      );
    }
    if (cell) return <Check className="mx-auto h-5 w-5 text-emerald-600" aria-label="✓" />;
    return (
      <X
        className={cn("mx-auto h-5 w-5", column === 0 ? "text-red-500" : "text-red-300")}
        aria-label="✗"
      />
    );
  };

  const planButton = (plan: PlanId, className?: string) => {
    if (currentPlan === plan) {
      return (
        <Button size="lg" variant="outline" className={cn("w-full", className)} disabled>
          <Check className="mr-1.5 h-4 w-4" />
          {t("pages.pricing.currentPlan")}
        </Button>
      );
    }
    if (plan === "free") {
      return (
        <Button size="lg" variant="outline" className={cn("w-full", className)} asChild>
          <Link to={user ? "/resumes" : "/create/start"}>{t("pages.pricing.plans.free.cta")}</Link>
        </Button>
      );
    }
    return (
      <Button
        size="lg"
        className={cn("w-full", plan === "coach" && "bg-[#5b2a86] hover:bg-[#5b2a86]/90", className)}
        disabled={!checkoutAvailable || pending !== null}
        onClick={() => buy(plan)}
      >
        {checkoutAvailable ? t(`pages.pricing.plans.${plan}.cta`) : t("pages.pricing.comingSoon")}
      </Button>
    );
  };

  return (
    <>
      <SEO
        title={language === "de" ? "Preise – Lebenslauf kostenlos, Pro ab 7,99 € | 123Resume" : "Pricing – Free resume builder, Pro from €7.99 | 123Resume"}
        description={
          language === "de"
            ? "Lebenslauf kostenlos erstellen. Pro für 7,99 €/Monat: alle 8 Vorlagen, unbegrenzte Downloads und KI, Bewerbungen verfolgen, Jobvorschläge und Claude-Connector."
            : "Build your resume for free. Pro for €7.99/month: all 8 templates, unlimited downloads and AI, job tracker, job suggestions and the Claude connector."
        }
        keywords="resume builder pricing, CV builder Pro, Lebenslauf Generator Preise, career coaching"
        url="https://123resume.de/pricing"
      />
      <div className="min-h-screen bg-background">
        {/* Hero + plans: white with the homepage's sunset glow and faint grid */}
        <section className="relative overflow-hidden">
          <div className="pointer-events-none absolute inset-0" aria-hidden>
            <div className="absolute -top-10 left-[15%] h-72 w-72 rounded-full bg-[hsl(var(--sunset-violet)/0.18)] blur-[100px] sm:h-[480px] sm:w-[480px]" />
            <div className="absolute top-40 right-[10%] h-64 w-64 rounded-full bg-[hsl(var(--sunset-pink)/0.14)] blur-[90px] sm:h-[420px] sm:w-[420px]" />
            <div className="absolute bottom-0 left-1/3 h-56 w-56 rounded-full bg-[hsl(var(--sunset-orange)/0.14)] blur-[80px] sm:h-96 sm:w-96" />
            <div className="absolute inset-0 bg-[linear-gradient(to_right,hsl(var(--border)/0.3)_1px,transparent_1px),linear-gradient(to_bottom,hsl(var(--border)/0.3)_1px,transparent_1px)] bg-[size:60px_60px] [mask-image:radial-gradient(ellipse_55%_45%_at_50%_25%,black_40%,transparent_100%)]" />
          </div>
          <div className="container relative mx-auto max-w-6xl px-4 pb-16 pt-14 sm:px-6 sm:pb-24 sm:pt-20">
            <div className="mx-auto mb-14 max-w-2xl text-center">
              <span className="inline-flex items-center gap-2 rounded-full border border-border bg-card/70 px-3 py-1 text-xs font-semibold text-muted-foreground">
                <span className="h-1.5 w-1.5 rounded-full bg-primary" />
                {t("pages.pricing.badge")}
              </span>
              <h1 className="mt-5 text-4xl font-extrabold tracking-tight text-foreground sm:text-6xl">
                {renderTitle()}
              </h1>
              <p className="mt-5 text-lg text-muted-foreground">{t("pages.pricing.subtitle")}</p>
              <ul className="mt-5 flex flex-wrap justify-center gap-x-5 gap-y-2 text-sm text-muted-foreground">
                {trust.map((item) => (
                  <li key={item} className="flex items-center gap-1.5">
                    <ShieldCheck className="h-4 w-4 text-emerald-600" />
                    {item}
                  </li>
                ))}
              </ul>
            </div>

            {/* Plans */}
            <div className="grid gap-6 lg:grid-cols-3 lg:items-stretch">
              {PLANS.map((plan) => {
                const isPro = plan === "pro";
                const isCoach = plan === "coach";
                const features = list<string>(`pages.pricing.plans.${plan}.features`);
                const missing = list<string>(`pages.pricing.plans.${plan}.missing`);
                return (
                  <div
                    key={plan}
                    className={cn(
                      "relative flex flex-col rounded-3xl border bg-white p-7 shadow-sm dark:bg-card sm:p-8",
                      isPro
                        ? "order-first border-2 border-primary shadow-xl ring-4 ring-primary/10 lg:order-none lg:-my-4 lg:py-12"
                        : "border-border/70",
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
                        {formatEuro(PLAN_PRICES[plan], language)}
                      </span>
                      <span className="text-muted-foreground">
                        {plan === "free" ? t("pages.pricing.forever") : t("pages.pricing.perMonth")}
                      </span>
                    </div>
                    <p className={cn("mt-1 h-5 text-sm font-medium", isPro ? "text-primary" : "text-transparent")}>
                      {isPro ? t("pages.pricing.perDay", { price: proPerDay }) : "·"}
                    </p>

                    <div className="mt-5">{planButton(plan)}</div>

                    {plan !== "free" && (
                      <p className="mt-7 text-sm font-semibold text-foreground">
                        {t(`pages.pricing.plans.${plan}.intro`)}
                      </p>
                    )}
                    <ul className={cn("space-y-3", plan === "free" ? "mt-7" : "mt-3")}>
                      {features.map((feature) => (
                        <li key={feature} className="flex items-start gap-3 text-sm">
                          <Check className="mt-0.5 h-5 w-5 flex-shrink-0 text-emerald-600" />
                          <span className="font-medium text-foreground">{feature}</span>
                        </li>
                      ))}
                      {missing.map((item) => (
                        <li key={item} className="flex items-start gap-3 text-sm">
                          <X className="mt-0.5 h-5 w-5 flex-shrink-0 text-red-500" />
                          <span className="text-red-600/90 dark:text-red-400">{item}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}
            </div>
            <p className="mt-8 text-center text-sm text-muted-foreground">{t("pages.pricing.vatNote")}</p>
          </div>
        </section>

        {/* Premium templates: warm beige, like the homepage's Claude section */}
        <section className="border-y border-[rgba(11,11,20,0.05)] bg-[#f7f3ee] py-16 dark:border-white/10 dark:bg-[hsl(30_8%_11%)] sm:py-24">
          <div className="container mx-auto max-w-6xl px-4 sm:px-6">
            <div className="mx-auto max-w-2xl text-center">
              <SectionBadge>{t("pages.pricing.templates.badge")}</SectionBadge>
              <h2 className="text-3xl font-extrabold tracking-tight text-foreground sm:text-4xl">{t("pages.pricing.templates.title")}</h2>
              <p className="mt-3 text-muted-foreground">{t("pages.pricing.templates.subtitle")}</p>
            </div>
              <div className="mt-8 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
                {PRO_TEMPLATES.map((item) => (
                  <div key={item.key} className="overflow-hidden rounded-2xl border border-border/70 bg-white shadow-sm dark:bg-card">
                    <div className="pointer-events-none h-52 w-full overflow-hidden border-b bg-white sm:h-60">
                      <LandingTemplatePreview templateName={item.key as CVTemplate} previewScale={0.28} />
                    </div>
                    <div className="flex items-center justify-between gap-2 px-3 py-2.5">
                      <span className="truncate text-sm font-semibold text-foreground">{t(`landing.${item.nameKey}`)}</span>
                      <span className="rounded-md bg-[#5b2a86] px-1.5 py-0.5 text-[11px] font-semibold text-white">Pro</span>
                    </div>
                  </div>
                ))}
              </div>
          </div>
        </section>

        {/* Why Pro: white, icons in the sunset colors */}
        <section className="py-16 sm:py-24">
          <div className="container mx-auto max-w-6xl px-4 sm:px-6">
            <div className="text-center">
              <SectionBadge>{t("pages.pricing.why.badge")}</SectionBadge>
              <h2 className="text-3xl font-extrabold tracking-tight text-foreground sm:text-4xl">{t("pages.pricing.why.title")}</h2>
            </div>
            <div className="mt-10 grid gap-5 md:grid-cols-2 lg:grid-cols-3">
              {whyItems.map((item, i) => {
                const Icon = WHY_ICONS[i] ?? Sparkles;
                const tone = SUNSET[i % SUNSET.length];
                return (
                  <div
                    key={item.title}
                    className="rounded-2xl border border-border/70 bg-card p-6 transition-all hover:-translate-y-0.5 hover:shadow-lg"
                  >
                    <div
                      className="flex h-11 w-11 items-center justify-center rounded-xl"
                      style={{ background: `hsl(var(${tone}) / 0.12)` }}
                    >
                      <Icon className="h-5 w-5" style={{ color: `hsl(var(${tone}))` }} />
                    </div>
                    <h3 className="mt-4 font-semibold text-foreground">{item.title}</h3>
                    <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{item.body}</p>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* Comparison: cool gray, like the homepage's "how it works" */}
        <section className="bg-[hsl(240_6%_96%)] py-16 dark:bg-[hsl(240_6%_12%)] sm:py-24">
          <div className="container mx-auto max-w-6xl px-4 sm:px-6">
            <div className="text-center">
              <SectionBadge>{t("pages.pricing.compare.badge")}</SectionBadge>
              <h2 className="text-3xl font-extrabold tracking-tight text-foreground sm:text-4xl">{t("pages.pricing.compare.title")}</h2>
            </div>
              <div className="mt-8 overflow-x-auto rounded-2xl border border-border/70 bg-white dark:bg-card">
                <table className="w-full min-w-[600px] text-sm">
                  <thead>
                    <tr className="border-b border-border/70">
                      <th className="p-4 text-left font-semibold text-muted-foreground">
                        {t("pages.pricing.compare.feature")}
                      </th>
                      {PLANS.map((plan) => (
                        <th
                          key={plan}
                          className={cn(
                            "w-[21%] p-4 text-center font-semibold text-foreground",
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
                          <td key={i} className={cn("p-4 text-center", i === 1 && "bg-primary/5")}>
                            {renderCell(cell, i)}
                          </td>
                        ))}
                      </tr>
                    ))}
                    <tr>
                      <td className="p-4" />
                      {PLANS.map((plan) => (
                        <td key={plan} className={cn("p-4", plan === "pro" && "bg-primary/5")}>
                          {planButton(plan, "h-10 text-sm")}
                        </td>
                      ))}
                    </tr>
                  </tbody>
                </table>
              </div>
          </div>
        </section>

        {/* FAQ: white */}
        <section className="py-16 sm:py-24">
          <div className="container mx-auto max-w-3xl px-4 sm:px-6">
            <div className="text-center">
              <SectionBadge>{t("pages.pricing.faq.badge")}</SectionBadge>
              <h2 className="text-3xl font-extrabold tracking-tight text-foreground sm:text-4xl">{t("pages.pricing.faq.title")}</h2>
            </div>
              <Accordion type="single" collapsible className="mt-8 rounded-2xl border border-border/70 bg-white px-6 dark:bg-card">
                {faqItems.map((item, i) => (
                  <AccordionItem key={item.q} value={`faq-${i}`} className={cn(i === faqItems.length - 1 && "border-b-0")}>
                    <AccordionTrigger className="text-left font-semibold">{item.q}</AccordionTrigger>
                    <AccordionContent className="text-muted-foreground">{item.a}</AccordionContent>
                  </AccordionItem>
                ))}
              </Accordion>
          </div>
        </section>

        {/* Closing call to action: full-width sunset gradient */}
        {currentPlan !== "pro" && currentPlan !== "coach" && (
          <section
            className="px-4 py-16 text-center text-white sm:py-24"
            style={{
              background:
                "linear-gradient(120deg, hsl(var(--sunset-violet)), hsl(var(--sunset-pink)) 55%, hsl(var(--sunset-orange)))",
            }}
          >
            <h2 className="text-3xl font-extrabold tracking-tight sm:text-5xl">{t("pages.pricing.final.title")}</h2>
            <p className="mx-auto mt-4 max-w-xl text-lg text-white/90">{t("pages.pricing.final.body")}</p>
            <button
              type="button"
              className="mt-9 inline-flex items-center justify-center gap-2 rounded-full bg-white px-8 py-4 text-base font-bold text-[hsl(var(--sunset-pink))] shadow-[0_10px_30px_-10px_rgba(0,0,0,0.45)] transition-transform duration-200 hover:-translate-y-0.5 disabled:opacity-70"
              disabled={!checkoutAvailable || pending !== null}
              onClick={() => buy("pro")}
            >
              {checkoutAvailable ? t("pages.pricing.final.cta") : t("pages.pricing.comingSoon")}
              <ArrowRight className="h-4 w-4" />
            </button>
          </section>
        )}
      </div>
    </>
  );
};

export default Pricing;
