"""
The AI template and settings pick for new resumes (resume_ai_setup + its view).

No network and no MongoDB: the model call and has_pro are patched.
"""
import json
from types import SimpleNamespace
from unittest.mock import patch

from django.contrib.auth.models import User
from django.core.cache import cache
from django.test import SimpleTestCase, override_settings
from rest_framework.test import APIRequestFactory, force_authenticate

from api import resume_ai_setup
from api.resume_ai_setup import SECTION_ORDER, normalize_setup
from api.views.parse_views import SETUP_DAILY_LIMIT, recommend_resume_setup


def fake_completion(payload):
    text = payload if isinstance(payload, str) else json.dumps(payload)
    return SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content=text))])


class NormalizeSetupTests(SimpleTestCase):
    def test_keeps_valid_values(self):
        out = normalize_setup(
            {
                "template": "slateCopper",
                "alternates": ["modern", "classic"],
                "theme": "teal",
                "resumeLanguage": "de",
                "fontSize": "small",
                "sectionOrder": ["summary", "education", "workExperience"],
                "reasons": ["One.", "Two.", "Three.", "Four."],
            },
            pro=True,
            fallback_language="en",
        )
        self.assertEqual(out["template"], "slateCopper")
        self.assertEqual(out["alternates"], ["modern", "classic"])
        self.assertEqual(out["theme"], "teal")
        self.assertEqual(out["resumeLanguage"], "de")
        self.assertEqual(out["fontSize"], "small")
        self.assertEqual(out["sectionOrder"][:3], ["summary", "education", "workExperience"])
        self.assertEqual(sorted(out["sectionOrder"]), sorted(SECTION_ORDER))
        self.assertEqual(len(out["reasons"]), 3)

    def test_replaces_made_up_values_with_safe_defaults(self):
        out = normalize_setup(
            {
                "template": "fancy",
                "alternates": ["fancy", "fancy2"],
                "theme": "neon",
                "resumeLanguage": "xx",
                "fontSize": "huge",
                "sectionOrder": ["hobbies", "skills", "skills"],
                "reasons": "not a list",
            },
            pro=True,
            fallback_language="de",
        )
        self.assertEqual(out["template"], "classic")
        self.assertEqual(len(out["alternates"]), 2)
        self.assertNotIn("classic", out["alternates"])
        self.assertEqual(out["theme"], "red")
        self.assertEqual(out["resumeLanguage"], "de")
        self.assertEqual(out["fontSize"], "medium")
        self.assertEqual(out["sectionOrder"][0], "skills")
        self.assertEqual(sorted(out["sectionOrder"]), sorted(SECTION_ORDER))
        self.assertEqual(out["reasons"], [])

    def test_free_user_always_gets_a_free_template_to_fall_back_on(self):
        out = normalize_setup(
            {"template": "prism", "alternates": ["slateCopper", "modern"]},
            pro=False,
            fallback_language="en",
        )
        self.assertEqual(out["template"], "prism")
        self.assertTrue(any(t in ("classic", "minimal", "latex") for t in out["alternates"]))


class RecommendResumeSetupTests(SimpleTestCase):
    def test_uploaded_resume_is_summarized_and_answer_checked(self):
        resume = {
            "personalInfo": {"professionalTitle": "Data Scientist", "location": "Berlin"},
            "workExperience": [{"position": "Data Scientist", "startDate": "2021"}],
            "skills": [{"skill": "Python"}],
        }
        answer = {"template": "latex", "alternates": ["minimal", "modern"], "theme": "blue",
                  "resumeLanguage": "en", "fontSize": "medium",
                  "sectionOrder": ["summary", "workExperience"], "reasons": ["Fits research."]}
        with patch.object(resume_ai_setup, "get_ai_client") as client, patch.object(resume_ai_setup, "log_ai_exchange"):
            client.return_value.chat.completions.create.return_value = fake_completion(answer)
            out = resume_ai_setup.recommend_resume_setup(ui_language="en", resume=resume, pro=False)
            sent = client.return_value.chat.completions.create.call_args.kwargs["messages"][1]["content"]
        self.assertEqual(out["template"], "latex")
        self.assertIn("Data Scientist", sent)
        self.assertIn("Berlin", sent)

    def test_no_photo_alternates_for_us_and_uk(self):
        answer = {"template": "starRover", "alternates": ["prism", "slateCopper"], "theme": "blue",
                  "resumeLanguage": "en", "fontSize": "medium", "sectionOrder": [], "reasons": []}
        answers = {"jobTitle": "Product Manager", "region": "us", "stage": "lead", "focus": "standout"}
        with patch.object(resume_ai_setup, "get_ai_client") as client, patch.object(resume_ai_setup, "log_ai_exchange"):
            client.return_value.chat.completions.create.return_value = fake_completion(answer)
            out = resume_ai_setup.recommend_resume_setup(ui_language="en", answers=answers, pro=True)
        self.assertEqual(out["template"], "starRover")
        self.assertEqual(len(out["alternates"]), 2)
        self.assertFalse(set(out["alternates"]) & set(resume_ai_setup.PHOTO_TEMPLATES))

    def test_needs_answers_or_a_resume(self):
        with self.assertRaises(ValueError):
            resume_ai_setup.recommend_resume_setup(ui_language="en")


@override_settings(AI_ENABLED=True, CACHES={"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache"}})
class RecommendViewTests(SimpleTestCase):
    def setUp(self):
        cache.clear()
        self.user = User(id=4242, username="setup-test")
        self.factory = APIRequestFactory()

    def call(self, body):
        request = self.factory.post("/api/resumes/setup/recommend/", body, format="json")
        force_authenticate(request, user=self.user)
        return recommend_resume_setup(request)

    def test_returns_the_pick(self):
        pick = {"template": "classic", "alternates": ["minimal", "latex"], "theme": "red",
                "resumeLanguage": "en", "fontSize": "medium", "sectionOrder": list(SECTION_ORDER), "reasons": []}
        with patch("api.resume_ai_setup.recommend_resume_setup", return_value=pick), \
                patch("api.views.parse_views.has_pro", return_value=False):
            response = self.call({"uiLanguage": "en", "answers": {"jobTitle": "Nurse"}})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["template"], "classic")

    def test_rejects_an_empty_request(self):
        response = self.call({"uiLanguage": "en"})
        self.assertEqual(response.status_code, 400)

    def test_model_failure_is_a_502_so_the_guide_falls_back(self):
        with patch("api.resume_ai_setup.recommend_resume_setup", side_effect=ValueError("bad json")), \
                patch("api.views.parse_views.has_pro", return_value=False):
            response = self.call({"answers": {"jobTitle": "Nurse"}})
        self.assertEqual(response.status_code, 502)

    def test_daily_cap(self):
        with patch("api.resume_ai_setup.recommend_resume_setup", return_value={}), \
                patch("api.views.parse_views.has_pro", return_value=False):
            for _ in range(SETUP_DAILY_LIMIT):
                self.call({"answers": {"jobTitle": "Nurse"}})
            response = self.call({"answers": {"jobTitle": "Nurse"}})
        self.assertEqual(response.status_code, 429)
