import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useNavigationType } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SEO } from "@/components/SEO";
import { useLanguage } from "@/contexts/LanguageContext";
import { useAuth } from "@/contexts/AuthContext";
import { ResumeUpload } from "@/components/cv-form/ResumeUpload";
import { resumeAPI, type ResumeSetupRecommendation } from "@/lib/api";
import { saveGuideImport, loadGuideImport, clearGuideImport } from "@/lib/createGuideHandoff";
import { LandingTemplatePreview } from "@/pages/LandingTemplatePreview";
import {
  CAREER_STAGE_PROFILE,
  DISTINCTIVE,
  PHOTO_FORWARD,
  SINGLE_COLUMN,
  getTemplateRecommendation,
  type ApplicationRegion,
  type CareerStage,
  type JobSearchFocus,
} from "@/lib/templateGuideRecommendations";
import type { CVFormData, CVTemplate } from "@/components/cv-form/types";
import { isProTemplate } from "@/lib/landingTemplateCatalog";
import { TemplateShowcaseBadge } from "@/components/landing/TemplateShowcaseBadge";
import { RESUME_COLOR_THEMES, DEFAULT_RESUME_THEME_ID, getResumeThemeAccent } from "@/lib/resumeColorThemes";
import { ArrowRight, ChevronLeft, Sparkles, Check, CheckCircle2, Loader2, SlidersHorizontal } from "lucide-react";

/**
 * Two paths after the first question ("Do you already have a resume?"):
 * yes → upload → result; no → language, job title, region, stage, focus → result.
 */
const STEP = { start: 0, upload: 1, language: 2, jobTitle: 3, region: 4, stage: 5, focus: 6, result: 7 } as const;
const SCRATCH_STEPS = [STEP.start, STEP.language, STEP.jobTitle, STEP.region, STEP.stage, STEP.focus] as const;
const UPLOAD_STEPS = [STEP.start, STEP.upload] as const;
/** Long enough to see the choice register, short enough to feel instant. */
const ADVANCE_DELAY_MS = 220;
const JOB_TITLE_MAX = 80;
/** Answers survive a refresh and the trip back from the builder (same tab only). */
const STORAGE_KEY = "createGuideAnswers";

const REGIONS = ["us", "uk", "dach", "eu"] as const;
const STAGES = ["entry", "mid", "senior", "lead"] as const;
const FOCUSES = ["ats", "balanced", "standout"] as const;
const HAS_RESUME = ["yes", "no"] as const;
type HasResume = (typeof HAS_RESUME)[number];

/** Rough career stage from an uploaded resume, for the rules-based fallback. */
const stageFromResume = (data: Partial<CVFormData> | null): CareerStage => {
  const roles = Array.isArray(data?.workExperience) ? data.workExperience.length : 0;
  return roles <= 1 ? "entry" : roles <= 3 ? "mid" : roles <= 6 ? "senior" : "lead";
};

const TEMPLATE_TITLE_KEY: Record<CVTemplate, string> = {
  modern: "templateModern",
  classic: "templateClassic",
  creative: "templateCreative",
  minimal: "templateMinimal",
  latex: "templateLatex",
  starRover: "templateStarRover",
  slateCopper: "templateSlateCopper",
  prism: "templatePrism",
};

const TEMPLATE_DESC_KEY: Record<CVTemplate, string> = {
  modern: "templateModernDesc",
  classic: "templateClassicDesc",
  creative: "templateCreativeDesc",
  minimal: "templateMinimalDesc",
  latex: "templateLatexDesc",
  starRover: "templateStarRoverDesc",
  slateCopper: "templateSlateCopperDesc",
  prism: "templatePrismDesc",
};

interface SavedAnswers {
  step: number;
  hasResume: HasResume | "";
  guideLang: "en" | "de";
  jobTitle: string;
  region: ApplicationRegion | "";
  stage: CareerStage | "";
  focus: JobSearchFocus | "";
  themeId: string;
  /** A runner-up the visitor tapped to compare; null = our recommendation. */
  pickedTemplate: CVTemplate | null;
}

/** Forget the guide's progress and any uploaded resume (a fresh start). */
function clearSaved(): void {
  try {
    sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    /* nothing to clear */
  }
  clearGuideImport();
}

function loadSaved(): Partial<SavedAnswers> {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Partial<SavedAnswers>) : {};
  } catch {
    return {};
  }
}

const oneOf = <T extends string>(list: readonly T[], v: unknown): T | "" =>
  list.includes(v as T) ? (v as T) : "";

/** A tappable answer card. Unlike a radio input, tapping the already-selected
 *  answer still fires, so it moves on when someone comes back to a question. */
function ChoiceList<T extends string>({
  label,
  options,
  value,
  onSelect,
  columns = 1,
}: {
  label: string;
  options: { id: T; title: string; hint?: string }[];
  value: T | "";
  onSelect: (id: T) => void;
  /** Side by side from tablet width up; always one column on phones. */
  columns?: 1 | 2 | 3;
}) {
  const grid = columns === 3 ? "md:grid-cols-3" : columns === 2 ? "sm:grid-cols-2" : "";
  return (
    <div role="radiogroup" aria-label={label} className={`grid gap-3 sm:gap-4 ${grid}`}>
      {options.map((o) => {
        const active = value === o.id;
        return (
          <button
            key={o.id}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onSelect(o.id)}
            className={`flex h-full w-full items-start gap-3 rounded-xl border p-4 text-left sm:p-5 transition-colors hover:bg-muted/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
              active ? "border-primary bg-primary/5 ring-2 ring-primary/20" : "border-border"
            }`}
          >
            <span
              className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                active ? "border-primary" : "border-muted-foreground/40"
              }`}
            >
              {active && <span className="h-2 w-2 rounded-full bg-primary" />}
            </span>
            <span className="space-y-1">
              <span className="block font-medium leading-none">{o.title}</span>
              {o.hint && <span className="block text-sm text-muted-foreground">{o.hint}</span>}
            </span>
          </button>
        );
      })}
    </div>
  );
}

const CreateResumeGuide = () => {
  const { t, language, setLanguage } = useLanguage();
  const { user } = useAuth();
  const navigate = useNavigate();
  // Pick up where they left off only on Back/Forward or a reload ("POP"). A click on
  // a "create resume" button or link (PUSH/REPLACE) always starts a new guide.
  const navigationType = useNavigationType();
  const saved = useMemo(() => {
    if (navigationType === "POP") return loadSaved();
    clearSaved();
    return {};
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [hasResume, setHasResume] = useState<HasResume | "">(oneOf(HAS_RESUME, saved.hasResume));
  /** The uploaded resume (parsed), handed to the builder on "Use template". */
  const [imported, setImported] = useState<Partial<CVFormData> | null>(() =>
    saved.hasResume === "yes" ? loadGuideImport() : null,
  );
  /** Bumped on every upload so a new file gets a fresh AI pick. */
  const [importVersion, setImportVersion] = useState(imported ? 1 : 0);

  const [guideLang, setGuideLang] = useState<"en" | "de">(
    saved.guideLang === "de" || saved.guideLang === "en" ? saved.guideLang : language === "de" ? "de" : "en",
  );
  const [jobTitle, setJobTitle] = useState(typeof saved.jobTitle === "string" ? saved.jobTitle.slice(0, JOB_TITLE_MAX) : "");
  const [region, setRegion] = useState<ApplicationRegion | "">(oneOf(REGIONS, saved.region));
  const [stage, setStage] = useState<CareerStage | "">(oneOf(STAGES, saved.stage));
  const [focus, setFocus] = useState<JobSearchFocus | "">(oneOf(FOCUSES, saved.focus));
  const [themeId, setThemeId] = useState<string>(
    RESUME_COLOR_THEMES.some((th) => th.id === saved.themeId) ? (saved.themeId as string) : DEFAULT_RESUME_THEME_ID,
  );
  const [pickedTemplate, setPickedTemplate] = useState<CVTemplate | null>(
    saved.pickedTemplate && saved.pickedTemplate in TEMPLATE_TITLE_KEY ? saved.pickedTemplate : null,
  );
  // Resume where they left off, but never past the first unanswered question.
  const [step, setStep] = useState<number>(() => {
    const wanted = typeof saved.step === "number" ? saved.step : STEP.start;
    if (saved.hasResume === "yes") {
      if (wanted === STEP.result && imported) return STEP.result;
      return wanted >= STEP.upload ? STEP.upload : STEP.start;
    }
    if (saved.hasResume !== "no") return STEP.start;
    const firstOpen = !region ? STEP.region : !stage ? STEP.stage : !focus ? STEP.focus : STEP.result;
    if (wanted === STEP.upload) return STEP.language;
    return Math.max(STEP.start, Math.min(wanted, firstOpen));
  });

  useEffect(() => {
    const answers: SavedAnswers = { step, hasResume, guideLang, jobTitle, region, stage, focus, themeId, pickedTemplate };
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(answers));
    } catch {
      /* storage full or blocked: the guide still works, it just won't remember */
    }
  }, [step, hasResume, guideLang, jobTitle, region, stage, focus, themeId, pickedTemplate]);

  const advanceTimer = useRef<number>();
  useEffect(() => () => window.clearTimeout(advanceTimer.current), []);

  // On phones the answer list is taller than the screen, so after a tap the
  // next question would open scrolled past its heading. Bring it back up —
  // only when it is actually off-screen, so desktop never jumps.
  const stepTopRef = useRef<HTMLDivElement>(null);
  const isFirstRender = useRef(true);
  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      return;
    }
    const el = stepTopRef.current;
    if (!el) return;
    const STICKY_HEADER_PX = 80;
    const top = el.getBoundingClientRect().top;
    if (top < STICKY_HEADER_PX) {
      window.scrollTo({ top: window.scrollY + top - STICKY_HEADER_PX, behavior: "smooth" });
    }
  }, [step]);

  const goTo = (next: number) => {
    window.clearTimeout(advanceTimer.current);
    setStep(next);
  };

  /** Record the answer, then move on by itself — no separate Next tap. */
  const answerAndAdvance = (record: () => void, to?: number) => {
    record();
    const from = step;
    window.clearTimeout(advanceTimer.current);
    advanceTimer.current = window.setTimeout(() => {
      setStep((s) => (s === from ? to ?? from + 1 : s));
    }, ADVANCE_DELAY_MS);
  };

  /** Where "Next" goes from the first question, and where "Back" goes from each step. */
  const afterStart = hasResume === "yes" ? STEP.upload : STEP.language;
  const previousStep = (from: number) =>
    from === STEP.upload || from === STEP.language
      ? STEP.start
      : from === STEP.result
        ? hasResume === "yes" ? STEP.upload : STEP.focus
        : from - 1;

  const chooseHasResume = (value: HasResume) =>
    answerAndAdvance(() => {
      setHasResume(value);
      if (value === "no") {
        // Starting fresh: forget an earlier upload so it isn't carried into the builder.
        clearGuideImport();
        setImported(null);
      }
    }, value === "yes" ? STEP.upload : STEP.language);

  const onResumeUploaded = (data: Partial<CVFormData>) => {
    saveGuideImport(data);
    setImported(data);
    setImportVersion((v) => v + 1);
    setPickedTemplate(null);
    goTo(STEP.result);
  };

  const trimmedTitle = jobTitle.trim();

  // Our built-in rules: the fallback for guests and when the AI can't answer.
  const rulesRecommendation = useMemo(() => {
    if (hasResume === "yes") {
      const { years, seniority } = CAREER_STAGE_PROFILE[stageFromResume(imported)];
      return getTemplateRecommendation(years, seniority, "balanced");
    }
    if (!stage || !focus) return null;
    const { years, seniority } = CAREER_STAGE_PROFILE[stage];
    return getTemplateRecommendation(years, seniority, focus, region || undefined);
  }, [hasResume, imported, stage, focus, region]);

  // The AI pick, for signed-in users, asked once per set of answers / per upload.
  const aiKey =
    step === STEP.result && user
      ? hasResume === "yes"
        ? `upload:${importVersion}`
        : JSON.stringify([guideLang, trimmedTitle, region, stage, focus])
      : "";
  const [ai, setAi] = useState<{ key: string; status: "loading" | "done" | "failed"; data?: ResumeSetupRecommendation } | null>(null);
  const aiRequested = useRef("");
  useEffect(() => {
    if (!aiKey || aiRequested.current === aiKey) return;
    if (hasResume === "yes" && !imported) return;
    aiRequested.current = aiKey;
    const key = aiKey;
    setAi({ key, status: "loading" });
    resumeAPI
      .recommendSetup({
        uiLanguage: language === "de" ? "de" : "en",
        ...(hasResume === "yes"
          ? { resume: imported }
          : { answers: { jobTitle: trimmedTitle, region, stage, focus, language: guideLang } }),
      })
      .then((data) => {
        // Ignore an answer that arrives after the answers changed again.
        setAi((prev) => (prev?.key === key ? { key, status: "done", data } : prev));
        if (aiRequested.current === key) {
          if (RESUME_COLOR_THEMES.some((th) => th.id === data.theme)) setThemeId(data.theme);
          setPickedTemplate(null);
        }
      })
      .catch(() => setAi((prev) => (prev?.key === key ? { key, status: "failed" } : prev)));
    // Only the key decides when to ask; the request reads the answers it encodes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aiKey]);

  const aiData = ai && ai.key === aiKey && ai.status === "done" && ai.data && ai.data.template in TEMPLATE_TITLE_KEY ? ai.data : null;
  const aiLoading = !!aiKey && (!ai || ai.key !== aiKey || ai.status === "loading");

  const recommendation = aiData
    ? {
        template: aiData.template as CVTemplate,
        alternates: aiData.alternates.filter((id): id is CVTemplate => id in TEMPLATE_TITLE_KEY && id !== aiData.template),
      }
    : rulesRecommendation;

  /** Our pick first, then the runner-ups. Tapping a runner-up shows it here
   *  (preview + why it fits) instead of jumping into the builder. */
  const templateOptions: CVTemplate[] = recommendation
    ? [recommendation.template, ...recommendation.alternates]
    : [];
  // A pick that is no longer offered (answers changed) falls back to our pick.
  const shownTemplate: CVTemplate | null =
    pickedTemplate && templateOptions.includes(pickedTemplate)
      ? pickedTemplate
      : recommendation?.template ?? null;
  const otherTemplates = templateOptions.filter((id) => id !== shownTemplate);

  const previewCardRef = useRef<HTMLDivElement>(null);
  const showTemplate = (id: CVTemplate) => {
    setPickedTemplate(id);
    // On phones the preview is far above the alternatives: bring it into view.
    // On desktop it is sticky and already visible, so don't move the page.
    const el = previewCardRef.current;
    const top = el?.getBoundingClientRect().top ?? 0;
    if (el && top < 80) window.scrollTo({ top: window.scrollY + top - 90, behavior: "smooth" });
  };

  // Scale the big preview to its box so it reads like a real A4 page at any
  // width, instead of a fixed zoom that is tiny on desktop and cropped on phones.
  const A4_CSS_WIDTH = 820;
  const [previewBoxWidth, setPreviewBoxWidth] = useState(0);
  const previewObserver = useRef<ResizeObserver | null>(null);
  const previewBoxRef = useCallback((el: HTMLDivElement | null) => {
    previewObserver.current?.disconnect();
    if (!el) return;
    previewObserver.current = new ResizeObserver(([entry]) => setPreviewBoxWidth(entry.contentRect.width));
    previewObserver.current.observe(el);
  }, []);
  const previewScale = previewBoxWidth > 0 ? previewBoxWidth / A4_CSS_WIDTH : undefined;

  const g =(key: string, opts?: Record<string, unknown>) => t(`resume.templateGuide.${key}`, opts);
  const templateTitle = (id: CVTemplate) => t(`landing.${TEMPLATE_TITLE_KEY[id]}`);
  const templateDescription = (id: CVTemplate) => t(`landing.${TEMPLATE_DESC_KEY[id]}`);
  const titleSuggestions = (() => {
    const list = t("resume.templateGuide.jobTitleSuggestions", { returnObjects: true }) as unknown;
    return Array.isArray(list) ? (list as string[]) : [];
  })();

  /** "Why it fits you" — one ticked sentence per answer, each true for the
   *  template actually shown (e.g. the ATS line only for single-column ones). */
  const whyItFits: string[] = (() => {
    if (!shownTemplate) return [];
    // The AI's reasons are about our pick; for a runner-up fall back to the rules.
    if (aiData && aiData.reasons.length > 0 && shownTemplate === aiData.template) return aiData.reasons;
    const tpl = shownTemplate;
    const lines: string[] = [];
    if (region === "dach") {
      lines.push(g(PHOTO_FORWARD.includes(tpl) ? "why.region.dachPhoto" : "why.region.dachRoom"));
    } else if (region) {
      lines.push(g(`why.region.${region}`));
    }
    if (stage) lines.push(g(`why.stage.${stage}`));
    const focusHolds =
      focus === "balanced" ||
      (focus === "ats" && SINGLE_COLUMN.includes(tpl)) ||
      (focus === "standout" && DISTINCTIVE.includes(tpl));
    if (focus && focusHolds) lines.push(g(`why.focus.${focus}`));
    return lines;
  })();

  const templateFeatures: string[] = (() => {
    if (!shownTemplate) return [];
    const list = t(`resume.templateGuide.features.${shownTemplate}`, { returnObjects: true }) as unknown;
    return Array.isArray(list) ? (list as string[]) : [];
  })();

  const answered =
    (step === STEP.start && hasResume !== "") ||
    step === STEP.language ||
    step === STEP.jobTitle ||
    (step === STEP.region && region !== "") ||
    (step === STEP.stage && stage !== "") ||
    (step === STEP.focus && focus !== "");

  const goCreate = (template: CVTemplate) => {
    const params = new URLSearchParams({ template, theme: themeId });
    const fromUpload = hasResume === "yes" && imported;
    if (trimmedTitle && !fromUpload) params.set("title", trimmedTitle);
    if (fromUpload) params.set("import", "1");
    // Settings the AI chose (or the language picked in the questions).
    const resumeLanguage = aiData?.resumeLanguage || (hasResume === "no" ? guideLang : "");
    if (resumeLanguage) params.set("lang", resumeLanguage);
    if (aiData) {
      params.set("size", aiData.fontSize);
      params.set("order", aiData.sectionOrder.join(","));
    }
    navigate(`/create?${params.toString()}`);
  };

  /** The AI's settings as short lines for the result screen. */
  const chosenSettings: string[] = aiData
    ? [
        g("settings.language", { name: g(`languageNames.${aiData.resumeLanguage}`) }),
        g("settings.theme", { name: t(`resume.settings.colorThemes.${themeId}`) }),
        g(`settings.fontSize.${aiData.fontSize}`),
        g("settings.order", {
          order: aiData.sectionOrder
            .slice(0, 3)
            .map((key) => t(`resume.sections.${key}`))
            .join(" → "),
        }),
      ]
    : [];

  const isQuestion = step < STEP.result;
  const path: readonly number[] = hasResume === "yes" ? UPLOAD_STEPS : SCRATCH_STEPS;
  const questionIndex = Math.max(0, path.indexOf(step));
  const questionTotal = path.length;
  const progress = ((questionIndex + 1) / questionTotal) * 100;
  const resultTitle = hasResume === "yes" ? (imported?.personalInfo?.professionalTitle || "").trim() : trimmedTitle;

  return (
    <>
      <SEO title={g("pageTitle")} description={g("pageDescription")} noindex />
      {/* Gray page, one white panel holding all of the guide. */}
      <div className="min-h-screen bg-muted px-3 py-6 sm:px-6 sm:py-10 lg:px-8 lg:py-12">
        <div
          className={`mx-auto rounded-3xl border border-border/70 bg-white p-5 shadow-sm sm:p-10 lg:p-12 dark:bg-card ${
            isQuestion ? "max-w-4xl" : "max-w-6xl"
          }`}
        >
          {isQuestion ? (
            <div className="mb-8 text-center">
              <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-primary/20 bg-primary/10 px-3 py-1 text-xs font-semibold text-primary">
                <Sparkles className="h-3.5 w-3.5" />
                {g("badge")}
              </div>
              <h1 className="text-3xl font-bold tracking-tight text-foreground sm:text-4xl">{g("title")}</h1>
              <p className="mx-auto mt-2 max-w-2xl text-sm text-muted-foreground sm:text-base">{g("subtitle")}</p>
            </div>
          ) : (
            <div className="mb-8">
              <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-primary/20 bg-primary/10 px-3 py-1 text-xs font-semibold text-primary">
                <Sparkles className="h-3.5 w-3.5" />
                {g("badge")}
              </div>
              <h1 className="text-3xl font-bold tracking-tight text-foreground sm:text-4xl">
                {resultTitle ? g("resultTitleFor", { title: resultTitle }) : g("resultTitle")}
              </h1>
            </div>
          )}

          <div ref={stepTopRef} />

          {isQuestion && (
            <>
              <div className="space-y-6">
                  <div aria-hidden>
                    <p className="mb-2 text-xs font-medium text-muted-foreground">
                      {g("stepIndicator", { current: questionIndex + 1, total: questionTotal })}
                    </p>
                    <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-[#5b2a86] to-primary transition-[width] duration-300 ease-out"
                        style={{ width: `${progress}%` }}
                      />
                    </div>
                  </div>

                  {step === STEP.start && (
                    <div className="space-y-4">
                      <div className="space-y-1">
                        <h2 className="text-xl font-semibold sm:text-2xl">{g("haveResumeLabel")}</h2>
                        <p className="text-sm text-muted-foreground">{g("haveResumeSubtitle")}</p>
                      </div>
                      <ChoiceList
                        label={g("haveResumeLabel")}
                        columns={2}
                        value={hasResume}
                        options={HAS_RESUME.map((id) => ({
                          id,
                          title: g(`haveResume.${id}.title`),
                          hint: g(`haveResume.${id}.hint`),
                        }))}
                        onSelect={chooseHasResume}
                      />
                    </div>
                  )}

                  {step === STEP.upload && (
                    <div className="space-y-4">
                      <div className="space-y-1">
                        <h2 className="text-xl font-semibold sm:text-2xl">{g("uploadLabel")}</h2>
                        <p className="text-sm text-muted-foreground">{g("uploadSubtitle")}</p>
                      </div>
                      {user ? (
                        <ResumeUpload quiet onDataParsed={onResumeUploaded} />
                      ) : (
                        <div className="rounded-xl border border-dashed bg-muted/30 p-6 text-center">
                          <p className="font-semibold">{g("uploadSignInTitle")}</p>
                          <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">{g("uploadSignInBody")}</p>
                          <div className="mt-4 flex flex-col justify-center gap-2 sm:flex-row">
                            <Button asChild>
                              <Link to="/login?redirect=%2Fcreate%2Fstart">{g("signIn")}</Link>
                            </Button>
                            <Button asChild variant="outline">
                              <Link to="/signup?redirect=%2Fcreate%2Fstart">{g("signUp")}</Link>
                            </Button>
                          </div>
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          chooseHasResume("no");
                        }}
                        className="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                      >
                        {g("noFileInstead")}
                      </button>
                    </div>
                  )}

                  {step === STEP.language && (
                    <div className="space-y-4">
                      <div className="space-y-1">
                        <h2 className="text-xl font-semibold sm:text-2xl">{g("languageLabel")}</h2>
                        <p className="text-sm text-muted-foreground">{g("languageSubtitle")}</p>
                      </div>
                      <ChoiceList
                        label={g("languageLabel")}
                        columns={2}
                        value={guideLang}
                        options={(["en", "de"] as const).map((id) => ({
                          id,
                          title: g(`language.${id}.title`),
                          hint: g(`language.${id}.hint`),
                        }))}
                        onSelect={(lang) =>
                          answerAndAdvance(() => {
                            setGuideLang(lang);
                            setLanguage(lang);
                          })
                        }
                      />
                    </div>
                  )}

                  {step === STEP.jobTitle && (
                    <form
                      className="space-y-4"
                      onSubmit={(e) => {
                        e.preventDefault();
                        goTo(STEP.jobTitle + 1);
                      }}
                    >
                      <div className="space-y-1">
                        <label htmlFor="guide-job-title" className="block text-xl font-semibold sm:text-2xl">
                          {g("jobTitleLabel")}
                        </label>
                        <p className="text-sm text-muted-foreground">{g("jobTitleSubtitle")}</p>
                      </div>
                      <Input
                        id="guide-job-title"
                        autoFocus
                        autoComplete="organization-title"
                        maxLength={JOB_TITLE_MAX}
                        value={jobTitle}
                        onChange={(e) => setJobTitle(e.target.value)}
                        placeholder={g("jobTitlePlaceholder")}
                        className="h-12 text-base"
                      />
                      {titleSuggestions.length > 0 && (
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <span className="text-xs text-muted-foreground">{g("jobTitlePopular")}</span>
                          {titleSuggestions.map((s) => (
                            <button
                              key={s}
                              type="button"
                              onClick={() => answerAndAdvance(() => setJobTitle(s))}
                              className={`rounded-full border px-3 py-1 text-sm transition-colors hover:border-primary/50 hover:bg-primary/5 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                                trimmedTitle === s ? "border-primary bg-primary/10 text-primary" : "border-border"
                              }`}
                            >
                              {s}
                            </button>
                          ))}
                        </div>
                      )}
                      {/* Submit target for Enter; the visible button lives in the shared footer. */}
                      <button type="submit" className="hidden" aria-hidden tabIndex={-1} />
                    </form>
                  )}

                  {step === STEP.region && (
                    <div className="space-y-4">
                      <div className="space-y-1">
                        <h2 className="text-xl font-semibold sm:text-2xl">{g("regionLabel")}</h2>
                        <p className="text-sm text-muted-foreground">{g("regionSubtitle")}</p>
                      </div>
                      <ChoiceList
                        label={g("regionLabel")}
                        columns={2}
                        value={region}
                        options={REGIONS.map((id) => ({
                          id,
                          title: g(`region.${id}.title`),
                          hint: g(`region.${id}.hint`),
                        }))}
                        onSelect={(v) => answerAndAdvance(() => setRegion(v))}
                      />
                    </div>
                  )}

                  {step === STEP.stage && (
                    <div className="space-y-4">
                      <h2 className="text-xl font-semibold sm:text-2xl">{g("stageLabel")}</h2>
                      <ChoiceList
                        label={g("stageLabel")}
                        columns={2}
                        value={stage}
                        options={STAGES.map((id) => ({
                          id,
                          title: g(`stage.${id}.title`),
                          hint: g(`stage.${id}.hint`),
                        }))}
                        onSelect={(v) => answerAndAdvance(() => setStage(v))}
                      />
                    </div>
                  )}

                  {step === STEP.focus && (
                    <div className="space-y-4">
                      <h2 className="text-xl font-semibold sm:text-2xl">{g("focusLabel")}</h2>
                      <ChoiceList
                        label={g("focusLabel")}
                        columns={3}
                        value={focus}
                        options={FOCUSES.map((id) => ({
                          id,
                          title: g(`focus.${id}.title`),
                          hint: g(`focus.${id}.hint`),
                        }))}
                        onSelect={(v) => answerAndAdvance(() => setFocus(v))}
                      />
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-3 border-t pt-4">
                    {step > STEP.start ? (
                      <Button type="button" variant="ghost" onClick={() => goTo(previousStep(step))} className="gap-1 text-muted-foreground">
                        <ChevronLeft className="h-4 w-4" />
                        {t("common.back")}
                      </Button>
                    ) : (
                      <span />
                    )}
                    {/* Choice questions move on by themselves; Next only appears once
                        there is an answer to keep (e.g. after going Back). */}
                    {answered && (
                      <Button
                        type="button"
                        variant={step === STEP.jobTitle && !trimmedTitle ? "outline" : "default"}
                        onClick={() => goTo(step === STEP.start ? afterStart : step + 1)}
                        className="gap-1"
                      >
                        {step === STEP.jobTitle && !trimmedTitle ? g("jobTitleSkip") : t("common.next")}
                        <ArrowRight className="h-4 w-4" />
                      </Button>
                    )}
                  </div>
              </div>
              <p className="mt-6 text-center text-sm">
                <Link to="/create" className="text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
                  {g("skipToTemplates")}
                </Link>
              </p>
            </>
          )}

          {step === STEP.result && aiLoading && (
            <div className="flex flex-col items-center justify-center gap-3 py-20 text-center" role="status" aria-live="polite">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10">
                <Loader2 className="h-7 w-7 animate-spin text-primary" />
              </div>
              <p className="text-lg font-semibold">{g("aiThinking")}</p>
              <p className="max-w-md text-sm text-muted-foreground">
                {g("aiThinkingHint", { source: g(hasResume === "yes" ? "aiSourceResume" : "aiSourceAnswers") })}
              </p>
            </div>
          )}

          {step === STEP.result && !aiLoading && recommendation && shownTemplate && (
            <div className="grid gap-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:items-start lg:gap-10">
              {/* Left: the template, big enough to actually read. Stays put on desktop. */}
              <div ref={previewCardRef} className="lg:sticky lg:top-24">
                <div className="overflow-hidden rounded-2xl border bg-card shadow-lg">
                  <div ref={previewBoxRef} className="aspect-[1/1.414] max-h-[560px] w-full border-b bg-white lg:max-h-[calc(100vh-15rem)]">
                    <LandingTemplatePreview
                      key={shownTemplate}
                      templateName={shownTemplate}
                      previewScale={previewScale}
                      accent={getResumeThemeAccent(themeId)}
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 p-4 sm:px-5">
                    <div className="min-w-0">
                      <p className="flex items-center gap-2 text-lg font-bold">
                        {templateTitle(shownTemplate)}
                        {isProTemplate(shownTemplate) && <TemplateShowcaseBadge badgeId="pro" />}
                      </p>
                      <p className="text-sm text-muted-foreground">{templateDescription(shownTemplate)}</p>
                    </div>
                    {shownTemplate === recommendation.template && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-1 text-xs font-semibold text-primary">
                        {aiData && <Sparkles className="h-3 w-3" />}
                        {aiData ? g("aiBadge") : g("recommendedBadge")}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* Right: why it fits, colour, continue, and the alternatives to compare. */}
              <div className="space-y-7">
                {hasResume === "yes" && imported && (
                  <p className="flex items-center gap-2 rounded-xl bg-muted/60 px-4 py-3 text-sm font-medium text-foreground">
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden />
                    {g("importedNote")}
                  </p>
                )}
                {(whyItFits.length > 0 || templateFeatures.length > 0) && (
                  <div className="grid gap-5 rounded-2xl border border-emerald-200 bg-emerald-50/70 p-5 sm:grid-cols-2 sm:p-6 dark:border-emerald-900/60 dark:bg-emerald-950/30">
                    {[
                      { title: g("why.title", { name: templateTitle(shownTemplate) }), items: whyItFits },
                      { title: g("why.featuresTitle"), items: templateFeatures },
                    ]
                      .filter((group) => group.items.length > 0)
                      .map((group) => (
                        <div key={group.title}>
                          <p className="mb-3 text-sm font-semibold text-emerald-900 dark:text-emerald-200">{group.title}</p>
                          <ul className="space-y-2.5">
                            {group.items.map((item) => (
                              <li key={item} className="flex items-start gap-2.5 text-sm font-medium text-emerald-700 dark:text-emerald-200">
                                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden />
                                <span>{item}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      ))}
                  </div>
                )}

                {chosenSettings.length > 0 && (
                  <div className="rounded-2xl border bg-muted/30 p-5">
                    <p className="flex items-center gap-2 text-sm font-semibold text-foreground">
                      <SlidersHorizontal className="h-4 w-4 text-primary" aria-hidden />
                      {g("settingsTitle")}
                    </p>
                    <ul className="mt-3 grid gap-2 sm:grid-cols-2">
                      {chosenSettings.map((line) => (
                        <li key={line} className="flex items-start gap-2 text-sm text-muted-foreground">
                          <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
                          <span>{line}</span>
                        </li>
                      ))}
                    </ul>
                    <p className="mt-3 text-xs text-muted-foreground">{g("settingsHint")}</p>
                  </div>
                )}

                <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
                  {/* Pick an accent colour — carried into the editor */}
                  <div className="space-y-2">
                    <p className="text-sm font-medium text-foreground">{t("resume.settings.colorTheme")}</p>
                    <div className="flex flex-wrap gap-2.5" role="radiogroup" aria-label={t("resume.settings.colorTheme")}>
                      {RESUME_COLOR_THEMES.map((theme) => {
                        const active = themeId === theme.id;
                        const name = t(`resume.settings.colorThemes.${theme.labelKey}`) || theme.label;
                        return (
                          <button
                            key={theme.id}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            onClick={() => setThemeId(theme.id)}
                            title={name}
                            aria-label={name}
                            className={`relative h-8 w-8 shrink-0 rounded-full transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                              active ? "scale-110 ring-2 ring-primary ring-offset-2" : "ring-1 ring-border hover:scale-110 hover:ring-primary/40"
                            }`}
                            style={{ background: theme.accent }}
                          >
                            {active && <Check className="absolute inset-0 m-auto h-4 w-4 text-white drop-shadow" strokeWidth={3} />}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                <div className="space-y-2">
                  <Button size="lg" className="h-12 w-full text-base" onClick={() => goCreate(shownTemplate)}>
                    {g("useRecommended", { name: templateTitle(shownTemplate) })}
                    <ArrowRight className="ml-2 h-4 w-4" />
                  </Button>
                  <p className="text-center text-xs text-muted-foreground">
                    {isProTemplate(shownTemplate) ? g("proTemplateNote") : g("switchLater")}
                  </p>
                </div>

                {otherTemplates.length > 0 && (
                  <div className="space-y-3 border-t pt-6">
                    <div>
                      <p className="text-sm font-semibold text-foreground">{g("alternatesTitle")}</p>
                      <p className="text-xs text-muted-foreground">{g("alternatesHint")}</p>
                    </div>
                    <div className="grid grid-cols-2 gap-4">
                      {otherTemplates.map((tid) => (
                        <button
                          key={tid}
                          type="button"
                          onClick={() => showTemplate(tid)}
                          className="group overflow-hidden rounded-xl border bg-card text-left transition-all hover:-translate-y-0.5 hover:border-primary/50 hover:shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <div className="h-40 w-full border-b bg-white sm:h-52">
                            <LandingTemplatePreview templateName={tid} previewScale={0.3} accent={getResumeThemeAccent(themeId)} />
                          </div>
                          <div className="flex items-center justify-between gap-2 px-3 py-2.5">
                            <span className="min-w-0">
                              <span className="flex items-center gap-1.5 truncate text-sm font-semibold">
                                {templateTitle(tid)}
                                {isProTemplate(tid) && <TemplateShowcaseBadge badgeId="pro" />}
                              </span>
                              {tid === recommendation.template && (
                                <span className="block text-xs font-medium text-primary">{g("recommendedBadge")}</span>
                              )}
                            </span>
                            <ArrowRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="flex flex-col gap-2 border-t pt-4 sm:flex-row sm:items-center sm:justify-between">
                  <Button variant="ghost" size="sm" className="gap-1 self-start text-muted-foreground" onClick={() => goTo(previousStep(STEP.result))}>
                    <ChevronLeft className="h-4 w-4" />
                    {t("common.back")}
                  </Button>
                  <Link to="/create" className="text-sm font-medium text-primary underline-offset-4 hover:underline">
                    {g("browseAll")}
                  </Link>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </>
  );
};

export default CreateResumeGuide;
