import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { CVFormContainer } from "@/components/cv-form/CVFormContainer";
import { CreatePageContactFAB } from "@/components/CreatePageContactFAB";
import type { CVFormData } from "@/components/cv-form/types";
import { resumeAPI, type Resume } from "@/lib/api";
import { resumeToCvFormData } from "@/lib/resumeToCvFormData";
import { SEO } from "@/components/SEO";
import { RESUME_ACCENT_DEFAULT, RESUME_BODY_GRAY, RESUME_TITLE_GRAY } from "@/lib/resumeTemplatePalette";
import { getResumeThemeAccent } from "@/lib/resumeColorThemes";

import { DEFAULT_SECTION_ORDER } from "@/lib/defaultSectionOrder";
import { loadGuideImport } from "@/lib/createGuideHandoff";

/** Section-title languages the templates support (resumeSectionHeadings.ts). */
const RESUME_LANGUAGES = ["en", "de", "es", "fr", "it", "pt", "tr"];
const FONT_SIZES = ["small", "medium", "large"] as const;

const createEmptyCVFormData = (): CVFormData => ({
  personalInfo: {
    firstName: "",
    lastName: "",
    professionalTitle: "",
    profileImage: "",
    email: "",
    phone: "",
    location: "",
    linkedin: "",
    github: "",
    website: "",
    summary: "",
    interests: [{ interest: "" }],
  },
  workExperience: [
    {
      position: "",
      company: "",
      location: "",
      startDate: "",
      endDate: "",
      description: "",
      technologies: [],
      competencies: [],
    },
  ],
  education: [
    {
      degree: "",
      institution: "",
      location: "",
      startDate: "",
      endDate: "",
      field: "",
      keyCourses: [],
      descriptions: [],
    },
  ],
  projects: [],
  certificates: [],
  publications: [],
  languages: [{ language: "", proficiency: "" }],
  skills: [{ skill: "" }],
  skillGroups: [{ name: "", skills: [{ skill: "" }] }],
  sectionOrder: [...DEFAULT_SECTION_ORDER],
  template: "modern",
  styling: {
    titleColor: RESUME_TITLE_GRAY,
    textColor: RESUME_BODY_GRAY,
    headingColor: RESUME_ACCENT_DEFAULT,
    linkColor: RESUME_ACCENT_DEFAULT,
    fontSize: "medium",
    fontFamily: "Inter",
    titleBold: true,
    headingBold: true,
  },
});

const mapResumeToCVFormData = (resume: Resume): CVFormData => {
  const base = createEmptyCVFormData();
  const mapped = resumeToCvFormData(resume);

  return {
    ...base,
    ...mapped,
    workExperience:
      mapped.workExperience && mapped.workExperience.length > 0
        ? mapped.workExperience
        : base.workExperience,
    education:
      mapped.education && mapped.education.length > 0
        ? mapped.education
        : base.education,
    projects:
      mapped.projects && mapped.projects.length > 0
        ? mapped.projects
        : base.projects,
    certificates:
      mapped.certificates && mapped.certificates.length > 0
        ? mapped.certificates
        : base.certificates,
    publications:
      mapped.publications && mapped.publications.length > 0
        ? mapped.publications
        : base.publications,
    languages:
      mapped.languages && mapped.languages.length > 0
        ? mapped.languages
        : base.languages,
    skills:
      mapped.skills && mapped.skills.length > 0 ? mapped.skills : base.skills,
    skillGroups:
      mapped.skillGroups && mapped.skillGroups.length > 0
        ? mapped.skillGroups
        : base.skillGroups,
    sectionOrder:
      mapped.sectionOrder && mapped.sectionOrder.length > 0
        ? mapped.sectionOrder
        : base.sectionOrder,
    template: mapped.template || base.template,
    styling: mapped.styling || base.styling,
  };
};

const CreateResume = () => {
  const [searchParams] = useSearchParams();
  const editId = searchParams.get("edit") || undefined;
  const templateParam = searchParams.get("template") || undefined;
  const themeParam = searchParams.get("theme") || undefined;
  // Target job typed in the guide; becomes the resume headline.
  const titleParam = (searchParams.get("title") || "").trim().slice(0, 80);
  // Settings the guide's AI chose, and a resume uploaded in the guide.
  const langParam = searchParams.get("lang") || "";
  const sizeParam = searchParams.get("size") || "";
  const orderParam = searchParams.get("order") || "";
  const importParam = searchParams.get("import") === "1";

  const [initialData, setInitialData] = useState<CVFormData | undefined>(
    undefined,
  );
  const [isLoading, setIsLoading] = useState<boolean>(!!editId);
  const [error, setError] = useState<string | null>(null);

  // For NEW resumes coming from the guide (/create?template=…&theme=…) the
  // initial data must be ready on the FIRST render: CVFormContainer captures its
  // react-hook-form defaultValues on mount and never resyncs for the create
  // path. Building this in an effect (as before) mounted the form with default
  // styling, so the chosen template/accent color were silently dropped.
  const guidedInitialData = useMemo<CVFormData | undefined>(() => {
    if (editId || !templateParam) return undefined;
    const validTemplates = ['modern', 'classic', 'creative', 'minimal', 'latex', 'starRover', 'slateCopper', 'prism'];
    const template = validTemplates.includes(templateParam) ? templateParam : 'modern';
    const empty = createEmptyCVFormData();
    // Content from an uploaded resume; the design always comes from the guide.
    const imported = importParam ? loadGuideImport() : null;
    const dataWithTemplate: CVFormData = imported
      ? {
          ...empty,
          ...imported,
          personalInfo: { ...empty.personalInfo, ...(imported.personalInfo || {}) },
          sectionOrder: empty.sectionOrder,
          styling: empty.styling,
        } as CVFormData
      : empty;
    dataWithTemplate.template = template as CVFormData['template'];
    if (titleParam) {
      dataWithTemplate.personalInfo = { ...dataWithTemplate.personalInfo, professionalTitle: titleParam };
    }

    // Carry the color picked on the template card into the editor.
    const accent = getResumeThemeAccent(themeParam);
    if (accent) {
      dataWithTemplate.styling = {
        ...dataWithTemplate.styling,
        headingColor: accent,
        linkColor: accent,
      };
    }
    if (RESUME_LANGUAGES.includes(langParam)) {
      dataWithTemplate.styling = { ...dataWithTemplate.styling, resumeLanguage: langParam };
    }
    if ((FONT_SIZES as readonly string[]).includes(sizeParam)) {
      dataWithTemplate.styling = { ...dataWithTemplate.styling, fontSize: sizeParam as (typeof FONT_SIZES)[number] };
    }
    const order = orderParam.split(",").filter((key) => (DEFAULT_SECTION_ORDER as readonly string[]).includes(key));
    if (order.length > 0) {
      dataWithTemplate.sectionOrder = [
        ...new Set([...order, ...DEFAULT_SECTION_ORDER]),
      ];
    }
    return dataWithTemplate;
  }, [editId, templateParam, themeParam, titleParam, langParam, sizeParam, orderParam, importParam]);

  useEffect(() => {
    if (!editId) {
      // Creating a new resume - clear any stale pending resume data to ensure fresh template selection
      localStorage.removeItem('pendingResume');
      setIsLoading(false);
      return;
    }

    let isMounted = true;

    (async () => {
      try {
        setIsLoading(true);
        setError(null);
        const resume = await resumeAPI.getById(editId);
        if (!isMounted) return;
        const mapped = mapResumeToCVFormData(resume);
        setInitialData(mapped);
      } catch (e: any) {
        if (!isMounted) return;
        setError(e?.message || "Failed to load resume data.");
      } finally {
        if (isMounted) setIsLoading(false);
      }
    })();

    return () => {
      isMounted = false;
    };
  }, [editId]);

  if (editId && isLoading) {
    return (
      <>
        <div className="min-h-screen flex items-center justify-center">
          <p className="text-muted-foreground text-sm">
            Loading your resume...
          </p>
        </div>
        <CreatePageContactFAB />
      </>
    );
  }

  if (editId && error) {
    return (
      <>
        <div className="min-h-screen flex items-center justify-center">
          <div className="max-w-md rounded-lg border bg-card p-6 text-card-foreground shadow-sm">
            <h2 className="mb-2 text-lg font-semibold">Unable to load resume</h2>
            <p className="text-sm text-muted-foreground mb-4">{error}</p>
            <p className="text-xs text-muted-foreground">
              You can try again from the{" "}
              <a href="/resumes" className="underline">
                My Resumes
              </a>{" "}
              page.
            </p>
          </div>
        </div>
        <CreatePageContactFAB />
      </>
    );
  }

  return (
    <>
      <SEO
        title="Create Resume - 123Resume"
        description="Build your professional resume with our easy-to-use form. Multiple templates available."
        noindex={true}
      />
      <CVFormContainer initialData={editId ? initialData : guidedInitialData} editId={editId} />
      <CreatePageContactFAB />
    </>
  );
};

export default CreateResume;

