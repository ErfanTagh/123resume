/**
 * API Service for Resume Backend
 * Handles all HTTP requests to the Django backend
 */

import type { PublicProfileSections } from "@/lib/publicProfileSections";
import type { PublicProfileThemeId } from "@/lib/publicProfileTheme";
import type { TranslationLanguageCode } from "@/lib/translationLanguages";
import { getClientAction, getClientPath } from "@/lib/clientActionContext";

// Use environment variable if available, otherwise use relative path for Vite proxy
// Remove trailing slash if present to avoid double slashes
const getApiBaseUrl = () => {
  // In development mode, always use relative path to leverage Vite proxy
  // In production, use the environment variable if provided
  if (import.meta.env.DEV) {
    return '/api';
  }
  // Production: use env var or default to /api
  const url = import.meta.env.VITE_API_URL || '/api';
  return url.endsWith('/') ? url.slice(0, -1) : url;
};
const API_BASE_URL = getApiBaseUrl();

// Helper function to convert camelCase to snake_case
const camelToSnake = (str: string): string => {
  return str.replace(/[A-Z]/g, letter => `_${letter.toLowerCase()}`);
};

// Helper function to convert snake_case to camelCase
const snakeToCamel = (str: string): string => {
  return str.replace(/_([a-z])/g, (_, letter) => letter.toUpperCase());
};

// Helper function to convert object keys from camelCase to snake_case recursively
const camelToSnakeObject = (obj: any): any => {
  if (Array.isArray(obj)) {
    return obj.map(item => camelToSnakeObject(item));
  } else if (obj !== null && typeof obj === 'object') {
    return Object.keys(obj).reduce((acc, key) => {
      const snakeKey = camelToSnake(key);
      acc[snakeKey] = camelToSnakeObject(obj[key]);
      return acc;
    }, {} as any);
  }
  return obj;
};

// Helper function to convert object keys from snake_case to camelCase recursively
const snakeToCamelObject = (obj: any): any => {
  if (Array.isArray(obj)) {
    return obj.map(item => snakeToCamelObject(item));
  } else if (obj !== null && typeof obj === 'object') {
    return Object.keys(obj).reduce((acc, key) => {
      const camelKey = snakeToCamel(key);
      acc[camelKey] = snakeToCamelObject(obj[key]);
      return acc;
    }, {} as any);
  }
  return obj;
};

// Get tokens from localStorage
const getTokens = () => {
  const tokens = localStorage.getItem('tokens');
  return tokens ? JSON.parse(tokens) : null;
};

// Get access token
const getAccessToken = () => {
  const tokens = getTokens();
  return tokens?.access || null;
};

// Create headers with authentication
const createHeaders = (includeAuth = true, noCache = false) => {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };

  // Add cache control headers to prevent caching (especially important for mobile browsers)
  if (noCache) {
    headers['Cache-Control'] = 'no-cache, no-store, must-revalidate';
    headers['Pragma'] = 'no-cache';
    headers['Expires'] = '0';
  }

  if (includeAuth) {
    const token = getAccessToken();
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }
  }

  // Page/action context for server-side error alerts
  const clientPath = getClientPath();
  if (clientPath) {
    headers['X-Client-Path'] = clientPath;
  }
  const clientAction = getClientAction();
  if (clientAction) {
    headers['X-Client-Action'] = clientAction;
  }

  return headers;
};

// Try to refresh token if expired
const tryRefreshToken = async (): Promise<boolean> => {
  try {
    const tokens = getTokens();
    if (!tokens?.refresh) {
      return false;
    }

    const response = await fetch(`${API_BASE_URL}/auth/token/refresh/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh: tokens.refresh }),
    });

    if (response.ok) {
      const data = await response.json();
      // Update access token
      const newTokens = { ...tokens, access: data.access };
      localStorage.setItem('tokens', JSON.stringify(newTokens));
      return true;
    }
    
    // Refresh token also expired, clear everything
    localStorage.removeItem('tokens');
    localStorage.removeItem('user');
    return false;
  } catch (error) {
    return false;
  }
};

// ============================================
// Plan limits (402 Payment Required)
// ============================================

/** Free-plan AI feature groups, as the backend counts them (api/billing.py). */
export type AiGroup = "review" | "match" | "writing" | "download";

/** Features only Pro and Coaching include. */
export type ProFeature = "job_tracker" | "job_suggestions" | "claude_connector";

export type UpgradeReason =
  | { code: "ai_limit_reached"; group: AiGroup; limit: number; used: number }
  | { code: "pro_required"; feature: ProFeature }
  | { code: "template_requires_pro"; template: string }
  | { code: "portfolio_requires_coach" };

const UPGRADE_CODES = ["ai_limit_reached", "pro_required", "template_requires_pro", "portfolio_requires_coach"];

type UpgradeErrorBody = {
  code?: string;
  group?: AiGroup;
  limit?: number;
  used?: number;
  feature?: ProFeature;
  template?: string;
};

function upgradeReasonFrom(error: UpgradeErrorBody): UpgradeReason {
  switch (error.code) {
    case "ai_limit_reached":
      return { code: "ai_limit_reached", group: error.group!, limit: error.limit ?? 0, used: error.used ?? 0 };
    case "pro_required":
      return { code: "pro_required", feature: error.feature! };
    case "template_requires_pro":
      return { code: "template_requires_pro", template: error.template ?? "" };
    default:
      return { code: "portfolio_requires_coach" };
  }
}

/** Thrown when the user's plan doesn't include what they just tried. */
export class UpgradeRequiredError extends Error {
  reason: UpgradeReason;
  constructor(message: string, reason: UpgradeReason) {
    super(message);
    this.name = "UpgradeRequiredError";
    this.reason = reason;
  }
}

/** Window event the app-wide upgrade dialog listens for. */
export const UPGRADE_REQUIRED_EVENT = "upgrade-required";

// Handle API errors with automatic token refresh
const handleResponse = async (response: Response, retryFn?: () => Promise<Response>) => {
  if (!response.ok) {
    // Try to parse error response, but handle non-JSON responses
    let error: any = {};
    try {
      const text = await response.text();
      error = text ? JSON.parse(text) : {};
    } catch (e) {
      error = { detail: `HTTP ${response.status}: ${response.statusText}` };
    }

    if (response.status === 402 && UPGRADE_CODES.includes(error?.code)) {
      const reason = upgradeReasonFrom(error);
      window.dispatchEvent(new CustomEvent<UpgradeReason>(UPGRADE_REQUIRED_EVENT, { detail: reason }));
      throw new UpgradeRequiredError(String(error.error || "Upgrade required"), reason);
    }

    // Special handling for authentication errors
    if (response.status === 401 && retryFn) {
      // Try to refresh the token
      const refreshed = await tryRefreshToken();
      if (refreshed) {
        // Retry the original request with new token
        const retryResponse = await retryFn();
        if (retryResponse.ok) {
          const data = await retryResponse.json();
          return snakeToCamelObject(data);
        }
      }
      // If refresh failed or retry failed, throw error
      throw new Error('Your session has expired. Please log in again.');
    }
    
    if (response.status === 401) {
      throw new Error('Your session has expired. Please log in again.');
    }
    
    // Provide more detailed error message (including DRF serializer field errors)
    let errorMessage =
      error.error || error.detail || error.message || `HTTP ${response.status}: ${response.statusText}`;
    if (typeof errorMessage === "object") {
      try {
        errorMessage = JSON.stringify(errorMessage);
      } catch {
        errorMessage = `HTTP ${response.status}: ${response.statusText}`;
      }
    } else if (
      !error.error &&
      !error.detail &&
      !error.message &&
      error &&
      typeof error === "object" &&
      Object.keys(error).length > 0
    ) {
      try {
        errorMessage = JSON.stringify(error);
      } catch {
        errorMessage = `HTTP ${response.status}: ${response.statusText}`;
      }
    }
    throw new Error(String(errorMessage));
  }
  const data = await response.json();
  // Convert snake_case response to camelCase
  return snakeToCamelObject(data);
};

// ============================================
// Authentication APIs
// ============================================

export const authAPI = {
  /**
   * Register a new user
   */
  register: async (data: {
    username: string;
    email: string;
    password: string;
    first_name?: string;
    last_name?: string;
  }) => {
    const response = await fetch(`${API_BASE_URL}/auth/register/`, {
      method: 'POST',
      headers: createHeaders(false),
      body: JSON.stringify(data),
    });
    return handleResponse(response);
  },

  /**
   * Login user
   */
  login: async (data: { username: string; password: string }) => {
    const response = await fetch(`${API_BASE_URL}/auth/login/`, {
      method: 'POST',
      headers: createHeaders(false),
      body: JSON.stringify(data),
    });
    return handleResponse(response);
  },

  /**
   * Logout user
   */
  logout: async (refreshToken: string) => {
    const response = await fetch(`${API_BASE_URL}/auth/logout/`, {
      method: 'POST',
      headers: createHeaders(true),
      body: JSON.stringify({ refresh: refreshToken }),
    });
    return handleResponse(response);
  },

  /**
   * Refresh access token
   */
  refreshToken: async (refreshToken: string) => {
    const response = await fetch(`${API_BASE_URL}/auth/token/refresh/`, {
      method: 'POST',
      headers: createHeaders(false),
      body: JSON.stringify({ refresh: refreshToken }),
    });
    return handleResponse(response);
  },

  /**
   * Get user profile
   */
  getProfile: async () => {
    const response = await fetch(`${API_BASE_URL}/auth/profile/`, {
      headers: createHeaders(true),
    });
    return handleResponse(response);
  },

};

// ============================================
// Feedback / Contact APIs
// ============================================

export const feedbackAPI = {
  /**
   * Send feedback or support request to 123Resume support inbox.
   * Authentication is optional; we send without auth headers so guests can contact us.
   */
  sendFeedback: async (data: {
    name?: string;
    email: string;
    message: string;
    context?: string;
  }) => {
    const payload = camelToSnakeObject(data);
    const doFetch = () =>
      fetch(`${API_BASE_URL}/feedback/`, {
        method: "POST",
        headers: createHeaders(false, true),
        body: JSON.stringify(payload),
      });

    const response = await doFetch();
    return handleResponse(response);
  },
};

// ============================================
// AI (Claude resume assistant — backend; requires login)
// ============================================

export const aiAPI = {
  /**
   * Ask the server-side resume assistant (Claude). Returns { reply: string }.
   * 401 if not logged in; 503 if ANTHROPIC_API_KEY is not set on the server.
   */
  resumeAssistant: async (message: string): Promise<{ reply: string }> => {
    const payload = camelToSnakeObject({ message });
    const doFetch = () =>
      fetch(`${API_BASE_URL}/ai/resume-assistant/`, {
        method: "POST",
        headers: createHeaders(true, true),
        body: JSON.stringify(payload),
      });
    const response = await doFetch();
    return handleResponse(response, doFetch) as Promise<{ reply: string }>;
  },

  /**
   * AI resume score (Claude). Body sends { resume, outputLanguage }. Returns camelCase:
   * overallScore, estimatedPages?, overallFeedback?, categories[{name,score,maxScore,feedback}], suggestions
   */
  scoreResume: async (
    resume: Record<string, unknown>,
    options?: {
      outputLanguage?: "en" | "de";
      previous?: { score: number; changes: Array<{ path: string; before: string; after: string }> };
    },
  ): Promise<{
    overallScore: number;
    estimatedPages?: number;
    overallFeedback?: string;
    categories: Array<{
      name: string;
      score: number;
      maxScore: number;
      feedback: string;
    }>;
    suggestions: string[];
  }> => {
    const payload: Record<string, unknown> = { resume };
    if (options?.outputLanguage === "de" || options?.outputLanguage === "en") {
      payload.outputLanguage = options.outputLanguage;
    }
    if (options?.previous && options.previous.changes.length > 0) {
      payload.previous = options.previous;
    }
    const doFetch = () =>
      fetch(`${API_BASE_URL}/ai/resume-score/`, {
        method: "POST",
        headers: createHeaders(true, true),
        body: JSON.stringify(payload),
      });
    const response = await doFetch();
    return handleResponse(response, doFetch) as Promise<{
      overallScore: number;
      estimatedPages?: number;
      overallFeedback?: string;
      categories: Array<{
        name: string;
        score: number;
        maxScore: number;
        feedback: string;
      }>;
      suggestions: string[];
    }>;
  },

  /**
   * Suggest one new work-experience bullet (Claude). Returns { bullet: string }.
   */
  suggestWorkBullet: async (input: {
    position?: string;
    company?: string;
    description?: string;
    existingBullets?: string[];
    technologies?: string[];
    outputLanguage?: "en" | "de";
  }): Promise<{ bullet: string }> => {
    const payload = camelToSnakeObject({
      position: input.position ?? "",
      company: input.company ?? "",
      description: input.description ?? "",
      existingBullets: input.existingBullets ?? [],
      technologies: input.technologies ?? [],
      ...(input.outputLanguage === "de" || input.outputLanguage === "en"
        ? { outputLanguage: input.outputLanguage }
        : {}),
    });
    const doFetch = () =>
      fetch(`${API_BASE_URL}/ai/work-bullet-suggest/`, {
        method: "POST",
        headers: createHeaders(true, true),
        body: JSON.stringify(payload),
      });
    const response = await doFetch();
    return handleResponse(response, doFetch) as Promise<{ bullet: string }>;
  },

  /**
   * Improve resume text (Claude). Returns { description: string }.
   */
  improveResumeText: async (input: {
    fieldType?: AiImproveFieldType;
    description?: string;
    position?: string;
    company?: string;
    professionalTitle?: string;
    projectName?: string;
    outputLanguage?: "en" | "de";
  }): Promise<{ description: string }> => {
    const payload = camelToSnakeObject({
      fieldType: input.fieldType ?? "work_description",
      description: input.description ?? "",
      position: input.position ?? "",
      company: input.company ?? "",
      professionalTitle: input.professionalTitle ?? "",
      projectName: input.projectName ?? "",
      ...(input.outputLanguage === "de" || input.outputLanguage === "en"
        ? { outputLanguage: input.outputLanguage }
        : {}),
    });
    const doFetch = () =>
      fetch(`${API_BASE_URL}/ai/work-description-improve/`, {
        method: "POST",
        headers: createHeaders(true, true),
        body: JSON.stringify(payload),
      });
    const response = await doFetch();
    return handleResponse(response, doFetch) as Promise<{ description: string }>;
  },

  /**
   * One-click "Improve my resume" (Claude). Rewrites only editable free-text
   * fields (professional summary, work role summaries, project descriptions) and
   * returns a per-field list of proposed changes for the user to accept/reject.
   */
  improveResume: async (
    resume: Record<string, unknown>,
    options?: { outputLanguage?: "en" | "de"; currentScore?: number },
  ): Promise<{ changes: ResumeImproveChange[] }> => {
    const payload: Record<string, unknown> = { resume };
    if (options?.outputLanguage === "de" || options?.outputLanguage === "en") {
      payload.outputLanguage = options.outputLanguage;
    }
    // With the current score, the backend calibrates the suggestions' points so
    // accepting every one of them closes the exact gap to a 10/10.
    if (typeof options?.currentScore === "number" && Number.isFinite(options.currentScore)) {
      payload.currentScore = options.currentScore;
    }
    const doFetch = () =>
      fetch(`${API_BASE_URL}/ai/resume-improve/`, {
        method: "POST",
        headers: createHeaders(true, true),
        body: JSON.stringify(payload),
      });
    const response = await doFetch();
    return handleResponse(response, doFetch) as Promise<{ changes: ResumeImproveChange[] }>;
  },

  /**
   * Translate a whole resume into `targetLanguage` (Claude). Only prose fields
   * are translated (summary, work/education/project descriptions and bullets);
   * skills, technologies, job titles, names and dates are left as-is. Returns the
   * translated resume DATA — the caller saves it or applies it in place.
   */
  translateResume: async (
    resume: Record<string, unknown>,
    options: { targetLanguage: TranslationLanguageCode; categories?: string[] },
  ): Promise<{ targetLanguage: TranslationLanguageCode; resume: ResumeData }> => {
    const payload: Record<string, unknown> = {
      resume,
      targetLanguage: options.targetLanguage,
    };
    // Omit `categories` entirely to translate everything.
    if (options.categories && options.categories.length > 0) {
      payload.categories = options.categories;
    }
    const doFetch = () =>
      fetch(`${API_BASE_URL}/ai/resume-translate/`, {
        method: "POST",
        headers: createHeaders(true, true),
        body: JSON.stringify(payload),
      });
    const response = await doFetch();
    // handleResponse snake_cases -> camelCases the response, so the backend's
    // `target_language` arrives as `targetLanguage`.
    return handleResponse(response, doFetch) as Promise<{
      targetLanguage: TranslationLanguageCode;
      resume: ResumeData;
    }>;
  },
};

export interface ResumeImproveChange {
  /** react-hook-form field path, e.g. "personalInfo.summary" or "workExperience.0.description".
   *  For an addition: the array to append to, e.g. "skills" or "workExperience.0.responsibilities". */
  path: string;
  /** "add": a new skill/bullet/highlight proposed by the AI; `original` is "".
   *  "delete": existing text that hurts the resume and should be removed; `improved` is "".
   *  Absent for rewrites. */
  kind?: "add" | "delete";
  /** Human-readable label for the field, e.g. "Experience — Engineer at Acme". */
  label: string;
  original: string;
  improved: string;
  /** Estimated overall-score gain (0–10 scale) if this change is applied. */
  points?: number;
  /** For "delete": why this text hurts the resume (in the resume's language). */
  reason?: string;
}

export type AiImproveFieldType =
  | "work_description"
  | "professional_summary"
  | "project_description";

// ============================================
// Resume APIs
// ============================================

export interface ResumeData {
  name?: string;
  personalInfo: {
    firstName: string;
    lastName: string;
    professionalTitle?: string;
    profileImage?: string;
    email: string;
    phone?: string;
    location?: string;
    linkedin?: string;
    github?: string;
    website?: string;
    summary?: string;
    interests?: Array<{ interest: string }>;
  };
  workExperience?: Array<{
    position: string;
    company: string;
    location?: string;
    startDate?: string;
    endDate?: string;
    description?: string;
    responsibilities?: Array<{ responsibility: string }>;
    technologies?: Array<{ technology: string }>;
    competencies?: Array<{ competency: string }>;
    link?: string;
  }>;
  education?: Array<{
    degree: string;
    institution: string;
    location?: string;
    startDate?: string;
    endDate?: string;
    field?: string;
    keyCourses?: Array<{ course: string }>;
    descriptions?: Array<{ description: string }>;
    link?: string;
  }>;
  projects?: Array<{
    name?: string;
    description?: string;
    highlights?: Array<{ highlight: string }>;
    technologies?: Array<{ technology: string }>;
    startDate?: string;
    endDate?: string;
    link?: string;
  }>;
  certificates?: Array<{
    name?: string;
    organization?: string;
    issueDate?: string;
    expirationDate?: string;
    credentialId?: string;
    url?: string;
  }>;
  publications?: Array<{
    title?: string;
    publisher?: string;
    publicationDate?: string;
    url?: string;
    description?: string;
  }>;
  languages?: Array<{
    language: string;
    proficiency: string;
  }>;
  skills?: Array<{
    skill: string;
  }>;
  skillGroups?: Array<{
    name?: string;
    skills?: Array<{ skill?: string }>;
  }>;
  sectionOrder?: string[];
  template?: "modern" | "classic" | "minimal" | "creative" | "latex" | "starRover" | "slateCopper";
  styling?: {
    /** ISO code of the resume's content language (set by the AI translator). */
    resumeLanguage?: string;
    fontFamily?: string;
    fontSize?: "small" | "medium" | "large";
    titleColor?: string;
    titleBold?: boolean;
    headingColor?: string;
    headingBold?: boolean;
    textColor?: string;
    linkColor?: string;
    sectionStyling?: Record<string, {
      titleColor?: string;
      titleSize?: "small" | "medium" | "large";
      bodyColor?: string;
      bodySize?: "small" | "medium" | "large";
    }>;
  };
  // Score fields (calculated on frontend, stored on backend)
  completenessScore?: number;
  clarityScore?: number;
  formattingScore?: number;
  impactScore?: number;
  overallScore?: number;
}

export interface Resume extends ResumeData {
  id: string;
  name?: string;
  createdAt: string;
  updatedAt: string;
  completenessScore?: number;
  clarityScore?: number;
  formattingScore?: number;
  impactScore?: number;
  overallScore?: number;
  /** When true, resume is available at /p/:id without login */
  publicProfileEnabled?: boolean;
  /** Which hosted-profile blocks are shown at /p/:id (defaults all true if omitted). */
  publicProfileSections?: PublicProfileSections;
  /** Accent palette for the hosted page (orange | blue | green | violet). */
  publicProfileTheme?: PublicProfileThemeId;
}

export type JobApplicationStatus =
  | 'saved'
  | 'applied'
  | 'interviewing'
  | 'offer'
  | 'rejected'
  | 'withdrawn';

export interface JobApplicationData {
  jobTitle: string;
  company: string;
  contactPerson?: string;
  contactEmail?: string;
  jobLink?: string;
  resumeId?: string;
  coverLetter?: string;
  jobDescription?: string;
  status?: JobApplicationStatus;
  appliedAt?: string;
  notes?: string;
  matchPercentage?: number;
}

export interface JobApplication extends JobApplicationData {
  id: string;
  createdAt: string;
  updatedAt: string;
}

/** Sort resumes for “My resumes”: newest created first, then newest updated. */
export function compareResumesNewestFirst(a: Resume, b: Resume): number {
  const ts = (v: string | undefined) => {
    const t = new Date(v || 0).getTime();
    return Number.isFinite(t) ? t : 0;
  };
  const ca = ts(a.createdAt);
  const cb = ts(b.createdAt);
  if (cb !== ca) return cb - ca;
  return ts(b.updatedAt) - ts(a.updatedAt);
}

export const resumeAPI = {
  /**
   * Get all resumes for the authenticated user
   */
  getAll: async (): Promise<Resume[]> => {
    // Add timestamp to prevent caching
    const timestamp = Date.now();
    const makeRequest = () => fetch(`${API_BASE_URL}/resumes/?_t=${timestamp}`, {
      headers: createHeaders(true, true), // Enable no-cache headers
      cache: 'no-store', // Explicitly disable fetch cache
    });
    const response = await makeRequest();
    const data = await handleResponse(response, makeRequest);
    // Newest-created resume first; tie-break by most recently updated (immutable copy)
    if (Array.isArray(data)) {
      return [...(data as Resume[])].sort(compareResumesNewestFirst);
    }
    return data;
  },

  /**
   * Lightweight fingerprint of the user's resumes ({ count, latest }).
   * Lets the list page detect out-of-band changes (Claude connector, extension,
   * another tab) without refetching every full resume document.
   */
  getSignature: async (): Promise<{ count: number; latest: string | null }> => {
    const timestamp = Date.now();
    const makeRequest = () => fetch(`${API_BASE_URL}/resumes/signature/?_t=${timestamp}`, {
      headers: createHeaders(true, true),
      cache: 'no-store',
    });
    const response = await makeRequest();
    return handleResponse(response, makeRequest);
  },

  /**
   * Get a specific resume by ID
   */
  getById: async (id: string): Promise<Resume> => {
    const makeRequest = () => fetch(`${API_BASE_URL}/resumes/${id}/`, {
      headers: createHeaders(true),
    });
    const response = await makeRequest();
    return handleResponse(response, makeRequest);
  },

  /**
   * Public hosted profile payload (no auth). 404 if not enabled or missing.
   */
  getPublicById: async (id: string): Promise<Resume> => {
    const response = await fetch(`${API_BASE_URL}/public/resume/${id}/`, {
      headers: createHeaders(false),
      cache: 'no-store',
    });
    return handleResponse(response);
  },

  /**
   * Enable or disable public hosted profile for a resume (owner only).
   */
  setPublicProfile: async (
    id: string,
    enabled: boolean,
    sections?: PublicProfileSections,
    theme?: PublicProfileThemeId,
  ): Promise<{
    id: string;
    publicProfileEnabled: boolean;
    publicProfileSections: PublicProfileSections;
    publicProfileTheme: PublicProfileThemeId;
  }> => {
    const body: {
      enabled: boolean;
      sections?: PublicProfileSections;
      theme?: PublicProfileThemeId;
    } = { enabled };
    if (sections !== undefined) {
      body.sections = sections;
    }
    if (theme !== undefined) {
      body.theme = theme;
    }
    const response = await fetch(`${API_BASE_URL}/resumes/${id}/public-profile/`, {
      method: 'POST',
      headers: createHeaders(true),
      body: JSON.stringify(body),
    });
    return handleResponse(response);
  },

  /**
   * Create a new resume
   */
  create: async (data: ResumeData): Promise<Resume> => {
    // Convert camelCase to snake_case for backend
    const snakeCaseData = camelToSnakeObject(data);
    const fullUrl = `${API_BASE_URL}/resumes/`;
    const makeRequest = () => fetch(fullUrl, {
      method: 'POST',
      headers: createHeaders(true),
      body: JSON.stringify(snakeCaseData),
    });
    const response = await makeRequest();
    return handleResponse(response, makeRequest);
  },

  /**
   * Update an existing resume
   */
  update: async (id: string, data: ResumeData): Promise<Resume> => {
    // Convert camelCase to snake_case for backend
    const snakeCaseData = camelToSnakeObject(data);
    
    const makeRequest = () => fetch(`${API_BASE_URL}/resumes/${id}/`, {
      method: 'PUT',
      headers: createHeaders(true),
      body: JSON.stringify(snakeCaseData),
    });
    const response = await makeRequest();
    return handleResponse(response, makeRequest);
  },

  /**
   * Delete a resume
   */
  delete: async (id: string): Promise<void> => {
    const response = await fetch(`${API_BASE_URL}/resumes/${id}/`, {
      method: 'DELETE',
      headers: createHeaders(true),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(error.error || 'Failed to delete resume');
    }
  },

  /**
   * Parse uploaded resume (PDF or text) and return structured data
   * @deprecated Use parseResumeText for better PDF extraction quality
   */
  parseResume: async (file: File | FormData): Promise<ResumeData> => {
    // Store original file to recreate FormData if retry is needed
    // Note: If FormData is passed, retry won't work (FormData can only be read once)
    const originalFile = file instanceof File ? file : null;
    const isFile = file instanceof File;
    
    const makeRequest = () => {
      // Recreate FormData for each request (FormData can only be read once)
      // If File was passed, recreate FormData; otherwise use the FormData as-is (no retry possible)
      const formData = isFile && originalFile ? (() => {
        const fd = new FormData();
        fd.append('file', originalFile);
        return fd;
      })() : file as FormData;
      
      return fetch(`${API_BASE_URL}/resumes/parse/`, {
        method: 'POST',
        headers: {
          // Don't set Content-Type - let browser set it with boundary for FormData
          ...(getAccessToken() ? { Authorization: `Bearer ${getAccessToken()}` } : {}),
        },
        body: formData,
      });
    };
    
    const response = await makeRequest();
    // Use handleResponse with retry function for automatic token refresh (retry only works if File was passed)
    const parsedData = await handleResponse(response, isFile ? makeRequest : undefined);
    
    // Convert snake_case back to camelCase
    return snakeToCamelObject(parsedData);
  },

  /**
   * Generate PDF from HTML content using server-side Puppeteer
   */
  generatePDF: async (id: string, htmlContent: string): Promise<Blob> => {
    const response = await fetch(`${API_BASE_URL}/resumes/${id}/pdf/`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...createHeaders(true),
      },
      body: JSON.stringify({ html: htmlContent }),
    });

    if (response.status === 402) {
      // Download limit or Pro template: shows the upgrade prompt, then throws.
      await handleResponse(response);
    }
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(error.error || 'Failed to generate PDF');
    }

    return await response.blob();
  },

  /**
   * Match resume to a single job description using AI semantic similarity
   */
  matchToJob: async (resumeId: string, jobTitle: string, jobDescription: string): Promise<{
    resume_id: string;
    job_title: string;
    job_description: string;
    similarity: number;
    match_percentage: number;
    resume_summary: string;
  }> => {
    const makeRequest = () => fetch(`${API_BASE_URL}/resumes/${resumeId}/match/`, {
      method: 'POST',
      headers: createHeaders(true),
      body: JSON.stringify({ title: jobTitle, description: jobDescription }),
    });
    const response = await makeRequest();
    const raw = (await handleResponse(response, makeRequest)) as Record<
      string,
      unknown
    >;
    // handleResponse camelCases keys; normalize for callers that expect snake_case
    return {
      resume_id: String(raw.resumeId ?? raw.resume_id ?? ""),
      job_title: String(raw.jobTitle ?? raw.job_title ?? ""),
      job_description: String(raw.jobDescription ?? raw.job_description ?? ""),
      similarity: Number(raw.similarity ?? 0),
      match_percentage: Number(raw.matchPercentage ?? raw.match_percentage ?? 0),
      resume_summary: String(raw.resumeSummary ?? raw.resume_summary ?? ""),
    };
  },

  /**
   * Generate a tailored cover letter from a saved resume and job posting (Claude).
   */
  generateCoverLetter: async (
    resumeId: string,
    jobTitle: string,
    jobDescription: string,
    options?: { outputLanguage?: TranslationLanguageCode },
  ): Promise<{
    resume_id: string;
    job_title: string;
    cover_letter: string;
  }> => {
    const makeRequest = () =>
      fetch(`${API_BASE_URL}/resumes/${resumeId}/cover-letter/`, {
        method: "POST",
        headers: createHeaders(true),
        body: JSON.stringify({
          title: jobTitle,
          description: jobDescription,
          ...(options?.outputLanguage === "de" || options?.outputLanguage === "en"
            ? { outputLanguage: options.outputLanguage }
            : {}),
        }),
      });
    const response = await makeRequest();
    const raw = (await handleResponse(response, makeRequest)) as Record<string, unknown>;
    return {
      resume_id: String(raw.resumeId ?? raw.resume_id ?? ""),
      job_title: String(raw.jobTitle ?? raw.job_title ?? ""),
      cover_letter: String(raw.coverLetter ?? raw.cover_letter ?? ""),
    };
  },

  /**
   * Incremental resume tailoring suggestions for a target job (~20% per round).
   */
  getTailorSuggestions: async (
    resumeId: string,
    input: {
      title: string;
      description: string;
      round?: number;
      currentMatchPercentage?: number;
      skipIds?: string[];
      outputLanguage?: "en" | "de";
      /** Sections the AI may change (subset of professional_summary, skills, work_experience, projects). */
      allowedSections?: string[];
      /** Work-experience indexes the AI may change (when work_experience is allowed). */
      allowedWorkIndexes?: number[];
      /** Project indexes the AI may change (when projects are allowed). */
      allowedProjectIndexes?: number[];
    },
  ): Promise<{
    resumeId: string;
    suggestions: Array<{
      id: string;
      section: string;
      label: string;
      before: string;
      after: string;
      apply: Record<string, unknown>;
    }>;
    round: number;
    maxRounds: number;
    currentMatchPercentage: number;
    projectedMatchPercentage: number;
    roundTargetBoost: number;
  }> => {
    const makeRequest = () =>
      fetch(`${API_BASE_URL}/resumes/${resumeId}/tailor/`, {
        method: "POST",
        headers: createHeaders(true),
        body: JSON.stringify({
          title: input.title,
          description: input.description,
          round: input.round,
          currentMatchPercentage: input.currentMatchPercentage,
          skipIds: input.skipIds,
          ...(input.outputLanguage === "de" || input.outputLanguage === "en"
            ? { outputLanguage: input.outputLanguage }
            : {}),
          ...(input.allowedSections ? { allowedSections: input.allowedSections } : {}),
          ...(input.allowedWorkIndexes ? { allowedWorkIndexes: input.allowedWorkIndexes } : {}),
          ...(input.allowedProjectIndexes ? { allowedProjectIndexes: input.allowedProjectIndexes } : {}),
        }),
      });
    const response = await makeRequest();
    const raw = (await handleResponse(response, makeRequest)) as Record<string, unknown>;
    const suggestions = Array.isArray(raw.suggestions) ? raw.suggestions : [];
    return {
      resumeId: String(raw.resumeId ?? raw.resume_id ?? resumeId),
      suggestions: suggestions as Array<{
        id: string;
        section: string;
        label: string;
        before: string;
        after: string;
        apply: Record<string, unknown>;
      }>,
      round: Number(raw.round ?? 1),
      maxRounds: Number(raw.maxRounds ?? raw.max_rounds ?? 5),
      currentMatchPercentage: Number(
        raw.currentMatchPercentage ?? raw.current_match_percentage ?? 0,
      ),
      projectedMatchPercentage: Number(
        raw.projectedMatchPercentage ?? raw.projected_match_percentage ?? 0,
      ),
      roundTargetBoost: Number(raw.roundTargetBoost ?? raw.round_target_boost ?? 20),
    };
  },

  /**
   * Parse resume text (extracted from PDF on frontend) and return structured data
   * This uses better PDF extraction (react-pdftotext) on the frontend
   */
  parseResumeText: async (text: string): Promise<ResumeData> => {
    const makeRequest = () => fetch(`${API_BASE_URL}/resumes/parse/`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(getAccessToken() ? { Authorization: `Bearer ${getAccessToken()}` } : {}),
      },
      body: JSON.stringify({ text }),
    });
    
    const response = await makeRequest();
    const parsedData = await handleResponse(response, makeRequest);
    
    // Convert snake_case back to camelCase
    return snakeToCamelObject(parsedData);
  },

  /**
   * AI pick of the template and settings for a new resume, from the guide's
   * answers and/or an uploaded (parsed) resume. Signed-in users only.
   */
  recommendSetup: async (input: {
    uiLanguage: "en" | "de";
    answers?: ResumeSetupAnswers;
    resume?: unknown;
  }): Promise<ResumeSetupRecommendation> => {
    const makeRequest = () =>
      fetch(`${API_BASE_URL}/resumes/setup/recommend/`, {
        method: "POST",
        headers: createHeaders(true, true),
        body: JSON.stringify(input),
      });
    const response = await makeRequest();
    return handleResponse(response, makeRequest) as Promise<ResumeSetupRecommendation>;
  },
};

export interface ResumeSetupAnswers {
  jobTitle?: string;
  region?: string;
  stage?: string;
  focus?: string;
  language?: string;
}

export interface ResumeSetupRecommendation {
  template: string;
  alternates: string[];
  theme: string;
  resumeLanguage: string;
  fontSize: "small" | "medium" | "large";
  sectionOrder: string[];
  reasons: string[];
}

// ============================================
// Job Application Tracker
// ============================================

export const jobApplicationAPI = {
  getAll: async (): Promise<JobApplication[]> => {
    const makeRequest = () =>
      fetch(`${API_BASE_URL}/job-applications/`, {
        headers: createHeaders(true),
        cache: 'no-store',
      });
    const response = await makeRequest();
    const data = await handleResponse(response, makeRequest);
    return Array.isArray(data) ? (data as JobApplication[]) : [];
  },

  create: async (payload: JobApplicationData): Promise<JobApplication> => {
    const makeRequest = () =>
      fetch(`${API_BASE_URL}/job-applications/`, {
        method: 'POST',
        headers: createHeaders(true),
        body: JSON.stringify(camelToSnakeObject(payload)),
      });
    const response = await makeRequest();
    return handleResponse(response, makeRequest) as Promise<JobApplication>;
  },

  update: async (id: string, payload: Partial<JobApplicationData>): Promise<JobApplication> => {
    const makeRequest = () =>
      fetch(`${API_BASE_URL}/job-applications/${id}/`, {
        method: 'PUT',
        headers: createHeaders(true),
        body: JSON.stringify(camelToSnakeObject(payload)),
      });
    const response = await makeRequest();
    return handleResponse(response, makeRequest) as Promise<JobApplication>;
  },

  delete: async (id: string): Promise<void> => {
    const makeRequest = () =>
      fetch(`${API_BASE_URL}/job-applications/${id}/`, {
        method: 'DELETE',
        headers: createHeaders(true),
      });
    const response = await makeRequest();
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error((error as { error?: string }).error || 'Failed to delete application');
    }
  },
};

// ============================================
// Job suggestions (LinkedIn jobs for a resume)
// ============================================

export type JobSuggestionErrorCode = 'no_keywords' | 'limit_user' | 'limit_total' | 'not_configured' | 'upstream';

export interface SuggestedJob {
  jobId: string;
  title: string;
  company: string;
  location: string;
  postedAt: string;
  date: string;
  link: string;
  companyLogo: string;
  note: string;
  /** Resume skills the job title names */
  matchedSkills: string[];
  /** From the title: interns/juniors, seniors/leads, or neither */
  level: 'entry' | 'mid' | 'senior';
}

export interface JobSuggestionsResult {
  query: { q: string; location: string; defaultQ: string; defaultLocation: string };
  /** Experience worked out from the resume's job dates; level is null without dated jobs */
  profile?: { experienceYears: number; level: 'entry' | 'mid' | 'senior' | null };
  jobs: SuggestedJob[];
  fetchedAt?: string;
  fromCache?: boolean;
  /** Uncached searches this user can still run today */
  searchesLeft: number;
  error?: JobSuggestionErrorCode;
}

export const jobSuggestionAPI = {
  /** Without a search, the resume's title and city are used. */
  get: async (
    resumeId: string,
    search?: { q: string; location: string },
    country?: string,
  ): Promise<JobSuggestionsResult> => {
    const params = new URLSearchParams({ resume_id: resumeId });
    if (search) {
      params.set('q', search.q);
      params.set('location', search.location);
    }
    if (country) params.set('country', country);
    const makeRequest = () =>
      fetch(`${API_BASE_URL}/job-suggestions/?${params}`, {
        headers: createHeaders(true),
        cache: 'no-store',
      });
    const response = await makeRequest();
    // A failed search still returns the query and searches left, so the panel can explain it
    if (!response.ok && response.status !== 401 && response.status !== 404) {
      const body = await response.json().catch(() => ({}));
      return snakeToCamelObject({ jobs: [], searches_left: 0, ...body, error: body.error || 'upstream' });
    }
    return handleResponse(response, makeRequest);
  },
};

// ============================================
// Blog Post API - Using @123resume/react-blog-system
// ============================================

import { createBlogClient, BlogPost } from '@123resume/react-blog-system';

// Re-export BlogPost type for backwards compatibility
export type { BlogPost };

// Create blog client instance
export const blogPostAPI = createBlogClient({
  apiBaseUrl: API_BASE_URL,
  getAuthToken: () => getAccessToken(),
  defaultLanguage: 'en',
  supportedLanguages: ['en', 'de'],
});

// ============================================
// Health Check
// ============================================

export const healthAPI = {
  /**
   * Check if API is running
   */
  check: async () => {
    const response = await fetch(`${API_BASE_URL}/health/`, {
      headers: createHeaders(false),
    });
    return handleResponse(response);
  },
};

// ============================================
// Billing (plans via Lemon Squeezy)
// ============================================

export type PlanId = "free" | "pro" | "coach";

export interface BillingStatus {
  plan: PlanId;
  status: string | null;
  renewsAt: string | null;
  endsAt: string | null;
  portalUrl: string | null;
  portfolioAllowed: boolean;
  /** Job tracker and job suggestions (Pro and Coaching). */
  proFeatures: boolean;
  /** limit is null on paid plans (unlimited). */
  usage: Record<AiGroup, { used: number; limit: number | null }>;
  checkoutAvailable: boolean;
}

export const billingAPI = {
  status: async (): Promise<BillingStatus> => {
    const makeRequest = () =>
      fetch(`${API_BASE_URL}/billing/status/`, { headers: createHeaders(true, true) });
    const response = await makeRequest();
    return handleResponse(response, makeRequest) as Promise<BillingStatus>;
  },

  /** Returns the hosted Lemon Squeezy checkout URL for the plan. */
  checkout: async (plan: Exclude<PlanId, "free">): Promise<{ url: string }> => {
    const makeRequest = () =>
      fetch(`${API_BASE_URL}/billing/checkout/`, {
        method: "POST",
        headers: createHeaders(true, true),
        body: JSON.stringify({ plan }),
      });
    const response = await makeRequest();
    return handleResponse(response, makeRequest) as Promise<{ url: string }>;
  },
};

// Export everything as default for convenience
export default {
  auth: authAPI,
  resume: resumeAPI,
  jobApplication: jobApplicationAPI,
  blogPost: blogPostAPI,
  health: healthAPI,
};

