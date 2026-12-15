"""
AI set-up for a new resume: pick the template and the settings that suit the person.

Used by the "create a resume" guide. The input is either the person's answers
(job title, region, career stage, focus) or a resume they uploaded (already
parsed into CVFormData), or both. Claude returns a template, two alternatives,
an accent colour, the resume language, font size, section order and short
reasons; everything is checked against fixed lists before it reaches the
builder, so a bad answer can never produce an invalid resume.
"""
from __future__ import annotations

import json
import logging
import re
from typing import Any, Dict, List, Optional

from django.conf import settings

from .ai_client import ai_request_options, get_ai_client
from .ai_response_log import log_ai_exchange

logger = logging.getLogger(__name__)

# id -> what the model needs to know. Keep in sync with the frontend templates
# (SINGLE_COLUMN / PHOTO_FORWARD in templateGuideRecommendations.ts).
# Each entry says when to pick it, so no template reads as the catch-all answer.
TEMPLATES: Dict[str, str] = {
    "classic": "single column, traditional, no photo. Pick for conservative fields (finance, banking, law, accounting, public sector, insurance) and for strict ATS in the US/UK. Free plan.",
    "minimal": "single column, airy, no photo. Pick for students, interns, career starters and short resumes, and for anyone who wants a quiet, very ATS-safe look. Free plan.",
    "latex": "single column, dense academic LaTeX look. Pick for research, academia, PhD, science, data science and engineering, and for long resumes with publications. Free plan.",
    "modern": "single column with a coloured name header and an optional photo. Pick for general office and business roles (operations, HR, administration, customer service, logistics) when no more specific template fits. Pro.",
    "starRover": "single column with bold, distinctive section headers, ATS-readable. Pick for software, IT, product, startups and tech people who want to stand out without losing ATS safety. Pro.",
    "creative": "two columns, coloured sidebar with photo. Pick for design, UX, marketing, media, communications and other creative fields; weaker for strict ATS. Pro.",
    "slateCopper": "two columns, sidebar with photo, polished. Pick for the classic German/Austrian/Swiss Lebenslauf: most DACH applications in established companies, healthcare, trades, engineering and the public sector. Pro.",
    "prism": "bold coloured header with photo, two columns. Pick for senior, leadership, sales, consulting and client-facing roles that want a confident, eye-catching resume, especially in DACH and the EU. Pro.",
}
FREE_TEMPLATES = ("classic", "minimal", "latex")
PHOTO_TEMPLATES = ("creative", "slateCopper", "prism")

# Accent colours offered in the builder (resumeColorThemes.ts).
THEMES = ("red", "blue", "indigo", "violet", "teal", "emerald", "amber", "rose", "slate")
DEFAULT_THEME = "red"

# Languages the templates have section headings for (resumeSectionHeadings.ts).
RESUME_LANGUAGES = ("en", "de", "es", "fr", "it", "pt", "tr")

FONT_SIZES = ("small", "medium", "large")

SECTION_ORDER = (
    "summary",
    "workExperience",
    "education",
    "projects",
    "certificates",
    "publications",
    "skills",
    "languages",
    "interests",
)

MAX_REASONS = 3
MAX_REASON_CHARS = 220


def _clip(value: Any, limit: int) -> str:
    text = value if isinstance(value, str) else ""
    text = " ".join(text.split())
    return text[:limit]


def _summarize_resume(resume: Dict[str, Any]) -> Dict[str, Any]:
    """The parts of an uploaded resume that matter for layout, kept short."""
    personal = resume.get("personalInfo") if isinstance(resume.get("personalInfo"), dict) else {}

    def entries(key: str) -> List[Dict[str, Any]]:
        value = resume.get(key)
        return [e for e in value if isinstance(e, dict)] if isinstance(value, list) else []

    work = entries("workExperience")
    education = entries("education")
    skills = [_clip(s.get("skill"), 40) for s in entries("skills") if s.get("skill")]
    languages = [
        f"{_clip(l.get('language'), 30)} ({_clip(l.get('proficiency'), 20)})".strip()
        for l in entries("languages")
        if l.get("language")
    ]
    return {
        "headline": _clip(personal.get("professionalTitle"), 100),
        "location": _clip(personal.get("location") or personal.get("city") or personal.get("address"), 80),
        "summary_excerpt": _clip(personal.get("summary") or resume.get("summary"), 500),
        "work": [
            {
                "title": _clip(w.get("position") or w.get("jobTitle") or w.get("title"), 80),
                "start": _clip(w.get("startDate"), 20),
                "end": _clip(w.get("endDate"), 20) or ("present" if w.get("current") else ""),
            }
            for w in work[:8]
        ],
        "work_entries": len(work),
        "education": [
            _clip(f"{e.get('degree') or ''} {e.get('field') or e.get('fieldOfStudy') or ''}".strip(), 100)
            for e in education[:4]
        ],
        "skills": skills[:25],
        "languages": languages[:6],
        "projects": len(entries("projects")),
        "certificates": len(entries("certificates")),
        "publications": len(entries("publications")),
    }


def _extract_json_object(text: str) -> Dict[str, Any]:
    text = (text or "").strip()
    fenced = re.search(r"```(?:json)?\s*(\{.*\})\s*```", text, re.DOTALL)
    if fenced:
        text = fenced.group(1)
    else:
        start, end = text.find("{"), text.rfind("}")
        if start != -1 and end > start:
            text = text[start : end + 1]
    data = json.loads(text)
    if not isinstance(data, dict):
        raise ValueError("model did not return a JSON object")
    return data


def _list(value: Any) -> List[Any]:
    """A JSON list, or nothing (a stray string must not be read letter by letter)."""
    return value if isinstance(value, list) else []


def normalize_setup(raw: Dict[str, Any], *, pro: bool, fallback_language: str) -> Dict[str, Any]:
    """Keep only values the builder understands; fill gaps with safe defaults."""
    template = raw.get("template") if raw.get("template") in TEMPLATES else "classic"

    alternates: List[str] = []
    for tid in _list(raw.get("alternates")):
        if tid in TEMPLATES and tid != template and tid not in alternates:
            alternates.append(tid)
    for tid in ("classic", "minimal", "modern"):
        if len(alternates) >= 2:
            break
        if tid != template and tid not in alternates:
            alternates.append(tid)
    alternates = alternates[:2]

    # A free user always gets at least one template they can download.
    if not pro and template not in FREE_TEMPLATES and not any(t in FREE_TEMPLATES for t in alternates):
        free = next(t for t in ("classic", "minimal", "latex") if t != template)
        alternates = [alternates[0], free] if alternates else [free]

    theme = raw.get("theme") if raw.get("theme") in THEMES else DEFAULT_THEME

    language = raw.get("resumeLanguage")
    if language not in RESUME_LANGUAGES:
        language = fallback_language if fallback_language in RESUME_LANGUAGES else "en"

    font_size = raw.get("fontSize") if raw.get("fontSize") in FONT_SIZES else "medium"

    order: List[str] = []
    for key in _list(raw.get("sectionOrder")):
        if key in SECTION_ORDER and key not in order:
            order.append(key)
    order += [key for key in SECTION_ORDER if key not in order]

    reasons = [_clip(r, MAX_REASON_CHARS) for r in _list(raw.get("reasons")) if isinstance(r, str)]
    reasons = [r for r in reasons if r][:MAX_REASONS]

    return {
        "template": template,
        "alternates": alternates,
        "theme": theme,
        "resumeLanguage": language,
        "fontSize": font_size,
        "sectionOrder": order,
        "reasons": reasons,
    }


def recommend_resume_setup(
    *,
    ui_language: str,
    answers: Optional[Dict[str, Any]] = None,
    resume: Optional[Dict[str, Any]] = None,
    pro: bool = False,
) -> Dict[str, Any]:
    """Ask Claude for the best template and settings. Raises on an unusable answer."""
    ui_language = "de" if ui_language == "de" else "en"
    answers = answers if isinstance(answers, dict) else {}
    profile: Dict[str, Any] = {}
    if answers:
        profile["answers"] = {
            "target_job_title": _clip(answers.get("jobTitle"), 80),
            "applying_in": _clip(answers.get("region"), 10),  # us | uk | dach | eu
            "career_stage": _clip(answers.get("stage"), 10),  # entry | mid | senior | lead
            "priority": _clip(answers.get("focus"), 10),  # ats | balanced | standout
            "chosen_resume_language": _clip(answers.get("language"), 5),
        }
    if isinstance(resume, dict) and resume:
        profile["uploaded_resume"] = _summarize_resume(resume)
    if not profile:
        raise ValueError("nothing to base a recommendation on")

    reasons_language = "German (use 'Sie')" if ui_language == "de" else "English"
    catalog = "\n".join(f"- {tid}: {desc}" for tid, desc in TEMPLATES.items())
    system = f"""You set up new resumes on 123Resume, a resume builder. Pick the template and settings that give this person the best chance with recruiters and applicant tracking systems.

Templates:
{catalog}

Rules:
- There is no default template. Match the person's field and seniority to the "Pick for" lines first, then adjust for region and priority. Use modern only when no other template's "Pick for" line fits better.
- Applying in the US or UK: avoid photo templates (creative, slateCopper, prism) unless the person clearly works in a creative field.
- Applying in Germany, Austria or Switzerland (DACH): a photo layout is normal; slateCopper, prism or creative usually fit, unless the person's field points to a single-column template.
- Priority "ats" (or a large company / strict ATS): prefer single-column templates.
- Long resumes (many roles, publications) suit dense layouts and fontSize "small"; short ones "medium". Use "large" only for very short resumes.
- sectionOrder: students, recent graduates and career starters put "education" before "workExperience"; researchers put "publications" high; everyone else keeps experience first.
- resumeLanguage: the language the resume content is written in (detect it from the uploaded resume), else the language the person chose. One of: {", ".join(RESUME_LANGUAGES)}.
- theme: an accent colour that suits the field (e.g. slate or blue for finance and law, teal or emerald for health, violet or rose for creative work). One of: {", ".join(THEMES)}.
- alternates: two other templates that also fit this person, different from the main pick and from each other in style (for example one safer, one bolder){"" if pro else "; at least one of them from the free plan (classic, minimal, latex)"}. Choose them for this person, not from habit.
- reasons: {MAX_REASONS} short sentences in {reasons_language}, addressed to the person, each naming a concrete fact about them (field, region, seniority, resume length). Never invent facts that are not in the input.

Reply with JSON only:
{{"template": "...", "alternates": ["...", "..."], "theme": "...", "resumeLanguage": "..", "fontSize": "...", "sectionOrder": ["summary", "..."], "reasons": ["...", "...", "..."]}}"""

    user = json.dumps(profile, ensure_ascii=False)

    client = get_ai_client()
    completion = client.chat.completions.create(
        **ai_request_options(),
        messages=[
            {"role": "system", "content": system},
            {"role": "user", "content": user},
        ],
        max_tokens=min(settings.AI_MAX_OUTPUT_TOKENS, 700),
    )
    raw_text = (completion.choices[0].message.content or "").strip()
    if not raw_text:
        raise ValueError("empty model response")

    fallback_language = answers.get("language") if answers.get("language") in RESUME_LANGUAGES else ui_language
    raw = _extract_json_object(raw_text)
    # US/UK: a photo layout can get the application binned, so no photo template
    # among the alternates unless the model judged it a creative field (main pick
    # is itself a photo template).
    if answers.get("region") in ("us", "uk") and raw.get("template") not in PHOTO_TEMPLATES:
        raw["alternates"] = [t for t in _list(raw.get("alternates")) if t not in PHOTO_TEMPLATES]
    result = normalize_setup(raw, pro=pro, fallback_language=fallback_language)
    logger.info(
        "resume_setup model_ok template=%s theme=%s lang=%s upload=%s",
        result["template"],
        result["theme"],
        result["resumeLanguage"],
        "uploaded_resume" in profile,
    )
    log_ai_exchange("resume_setup", completion, raw_text, result)
    return result
