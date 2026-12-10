"""
Billing: plan resolution, free-plan AI allowance and Lemon Squeezy webhooks.

Runs without MongoDB: api.billing._db is patched with a small in-memory fake that
supports the handful of pymongo calls billing uses.

    python manage.py test api.test_billing
"""
import hashlib
import hmac
import json
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

from django.contrib.auth.models import User
from django.test import SimpleTestCase, override_settings
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.test import APIRequestFactory, force_authenticate

from api import billing


# ── a tiny stand-in for the pymongo collections billing touches ────────────


def _get(doc, dotted):
    cur = doc
    for part in dotted.split("."):
        if not isinstance(cur, dict) or part not in cur:
            return None
        cur = cur[part]
    return cur


def _set(doc, dotted, value):
    parts = dotted.split(".")
    cur = doc
    for part in parts[:-1]:
        cur = cur.setdefault(part, {})
    cur[parts[-1]] = value


class FakeCollection:
    def __init__(self):
        self.docs = []

    def _match(self, doc, query):
        return all(_get(doc, k) == v for k, v in query.items() if not isinstance(v, dict))

    def find_one(self, query, projection=None):
        return next((d for d in self.docs if self._match(d, query)), None)

    def update_one(self, query, update, upsert=False):
        doc = self.find_one(query)
        if doc is None:
            if not upsert:
                return
            doc = {k: v for k, v in query.items() if not isinstance(v, dict)}
            for k, v in (update.get("$setOnInsert") or {}).items():
                _set(doc, k, v)
            self.docs.append(doc)
        for k, v in (update.get("$set") or {}).items():
            _set(doc, k, v)
        for k, v in (update.get("$inc") or {}).items():
            _set(doc, k, (_get(doc, k) or 0) + v)

    def update_many(self, query, update):
        for doc in [d for d in self.docs if self._match(d, query)]:
            for k, v in (update.get("$set") or {}).items():
                _set(doc, k, v)


class FakeDB:
    def __init__(self):
        self.subscriptions = FakeCollection()
        self.ai_usage = FakeCollection()
        self.resumes = FakeCollection()


SETTINGS = dict(
    FREE_AI_MONTHLY_LIMIT=3,
    LEMONSQUEEZY_API_KEY="key",
    LEMONSQUEEZY_STORE_ID="1",
    LEMONSQUEEZY_WEBHOOK_SECRET="whsec",
    LEMONSQUEEZY_VARIANT_PRO="111",
    LEMONSQUEEZY_VARIANT_COACH="222",
    SITE_URL="https://123resume.de",
)


def _iso(delta_days):
    return (datetime.now(timezone.utc) + timedelta(days=delta_days)).isoformat()


@override_settings(**SETTINGS)
class BillingTests(SimpleTestCase):
    def setUp(self):
        self.db = FakeDB()
        p = patch.object(billing, "_db", return_value=self.db)
        p.start()
        self.addCleanup(p.stop)

    # plans

    def test_no_subscription_is_free(self):
        self.assertEqual(billing.plan_for(1), billing.PLAN_FREE)

    def test_active_and_past_due_grant_the_plan(self):
        for status in ("active", "on_trial", "past_due"):
            self.assertEqual(billing.plan_for(1, {"plan": "pro", "status": status}), "pro", status)

    def test_cancelled_keeps_plan_until_ends_at(self):
        self.assertEqual(billing.plan_for(1, {"plan": "coach", "status": "cancelled", "ends_at": _iso(5)}), "coach")
        self.assertEqual(billing.plan_for(1, {"plan": "coach", "status": "cancelled", "ends_at": _iso(-1)}), "free")

    def test_expired_and_unpaid_are_free(self):
        for status in ("expired", "unpaid", "paused"):
            self.assertEqual(billing.plan_for(1, {"plan": "pro", "status": status}), "free", status)

    def test_portfolio_needs_coach_or_grandfathering(self):
        self.assertFalse(billing.can_publish_portfolio(1))
        self.db.subscriptions.docs.append({"user_id": 1, "plan": "pro", "status": "active"})
        self.assertFalse(billing.can_publish_portfolio(1))
        self.db.subscriptions.docs.append({"user_id": 2, "plan": "coach", "status": "active"})
        self.assertTrue(billing.can_publish_portfolio(2))
        self.db.subscriptions.docs.append({"user_id": 3, "plan": "free", "portfolio_grandfathered": True})
        self.assertTrue(billing.can_publish_portfolio(3))

    # allowance

    def test_free_user_blocked_after_three(self):
        for _ in range(3):
            self.assertIsNone(billing.check_ai_allowance(1, "review"))
            billing.record_ai_use(1, "review")
        blocked = billing.check_ai_allowance(1, "review")
        self.assertEqual(blocked["code"], "ai_limit_reached")
        self.assertEqual((blocked["used"], blocked["limit"]), (3, 3))
        # other groups have their own allowance
        self.assertIsNone(billing.check_ai_allowance(1, "match"))

    def test_nothing_is_limited_before_billing_is_configured(self):
        for _ in range(5):
            billing.record_ai_use(1, "review")
        with override_settings(LEMONSQUEEZY_API_KEY=""):
            self.assertIsNone(billing.check_ai_allowance(1, "review"))
            self.assertTrue(billing.can_publish_portfolio(1))
            self.assertIsNone(billing.billing_status(1)["usage"]["review"]["limit"])
        self.assertIsNotNone(billing.check_ai_allowance(1, "review"))

    def test_free_plan_downloads_only_simple_templates(self):
        for template in ("classic", "minimal", "latex"):
            self.assertTrue(billing.template_allowed(1, template), template)
        for template in ("modern", "creative", "prism", "slateCopper", "starRover", None):
            self.assertFalse(billing.template_allowed(1, template), template)
        self.assertEqual(billing.template_required_payload("prism")["code"], "template_requires_pro")
        self.db.subscriptions.docs.append({"user_id": 1, "plan": "pro", "status": "active"})
        self.assertTrue(billing.template_allowed(1, "prism"))

    def test_downloads_have_their_own_allowance(self):
        for _ in range(3):
            billing.record_ai_use(1, billing.GROUP_DOWNLOAD)
        blocked = billing.check_ai_allowance(1, billing.GROUP_DOWNLOAD)
        self.assertIn("PDF downloads", blocked["error"])
        self.assertIsNone(billing.check_ai_allowance(1, billing.GROUP_REVIEW))
        self.assertEqual(billing.billing_status(1)["usage"]["download"], {"used": 3, "limit": 3})

    def test_job_tools_need_pro(self):
        factory = APIRequestFactory()
        user = User(id=8, username="u8")

        @api_view(["GET"])
        @permission_classes([IsAuthenticated])
        @billing.pro_only("job_tracker")
        def view(request):
            return Response({"ok": True})

        def get():
            req = factory.get("/x/")
            force_authenticate(req, user=user)
            return view(req)

        resp = get()
        self.assertEqual(resp.status_code, 402)
        self.assertEqual((resp.data["code"], resp.data["feature"]), ("pro_required", "job_tracker"))
        self.assertFalse(billing.billing_status(8)["pro_features"])
        self.db.subscriptions.docs.append({"user_id": 8, "plan": "coach", "status": "active"})
        self.assertEqual(get().status_code, 200)
        self.assertTrue(billing.billing_status(8)["pro_features"])
        with override_settings(LEMONSQUEEZY_API_KEY=""):
            self.assertTrue(billing.has_pro(999))

    def test_paid_user_never_blocked(self):
        self.db.subscriptions.docs.append({"user_id": 1, "plan": "pro", "status": "active"})
        for _ in range(10):
            billing.record_ai_use(1, "review")
        self.assertIsNone(billing.check_ai_allowance(1, "review"))

    def test_identical_repeat_is_not_counted_twice(self):
        billing.record_ai_use(1, "review", "hash-a")
        billing.record_ai_use(1, "review", "hash-a")
        billing.record_ai_use(1, "review", "hash-b")
        self.assertEqual(billing.usage_counts(1)["review"], 2)

    def test_decorator_returns_402_and_counts_only_successes(self):
        factory = APIRequestFactory()
        user = User(id=7, username="u7")
        calls = {"n": 0}

        @api_view(["POST"])
        @permission_classes([IsAuthenticated])
        @billing.ai_allowance("writing")
        def view(request):
            calls["n"] += 1
            if request.data.get("fail"):
                return Response({"error": "AI down"}, status=502)
            return Response({"ok": True})

        def post(body):
            req = factory.post("/x/", body, format="json")
            force_authenticate(req, user=user)
            return view(req)

        self.assertEqual(post({"fail": True}).status_code, 502)  # failure: not counted
        for i in range(3):
            self.assertEqual(post({"i": i}).status_code, 200)
        resp = post({"i": 99})
        self.assertEqual(resp.status_code, 402)
        self.assertEqual(resp.data["code"], "ai_limit_reached")
        self.assertEqual(calls["n"], 4)  # the blocked call never reached the AI

    # webhooks

    def _event(self, name, variant="111", status="active", user_id="5", **attrs):
        return {
            "meta": {"event_name": name, "custom_data": {"user_id": user_id} if user_id else {}},
            "data": {
                "id": "sub_1",
                "attributes": {
                    "status": status,
                    "variant_id": variant,
                    "customer_id": 99,
                    "renews_at": _iso(30),
                    "ends_at": None,
                    "user_email": "a@b.c",
                    "user_name": "Ann",
                    "urls": {"customer_portal": "https://portal"},
                    **attrs,
                },
            },
        }

    def test_signature(self):
        body = b'{"a":1}'
        good = hmac.new(b"whsec", body, hashlib.sha256).hexdigest()
        self.assertTrue(billing.verify_webhook_signature(body, good))
        self.assertFalse(billing.verify_webhook_signature(body, "0" * 64))
        self.assertFalse(billing.verify_webhook_signature(body, ""))

    def test_created_then_renewal_without_custom_data(self):
        billing.handle_webhook(self._event("subscription_created"))
        self.assertEqual(billing.plan_for(5), "pro")
        sub = billing.get_subscription(5)
        self.assertEqual(sub["portal_url"], "https://portal")
        # later event with no custom data finds the user by subscription id
        billing.handle_webhook(self._event("subscription_expired", status="expired", user_id=None))
        self.assertEqual(billing.plan_for(5), "free")

    def test_ignores_unrelated_events(self):
        self.assertTrue(billing.handle_webhook({"meta": {"event_name": "order_refunded"}}).startswith("ignored"))

    def test_coach_purchase_alerts_and_expiry_unpublishes_portfolio(self):
        with patch.object(billing, "notify_new_coaching_client") as alert:
            billing.handle_webhook(self._event("subscription_created", variant="222"))
            billing.handle_webhook(self._event("subscription_updated", variant="222"))
        self.assertEqual(alert.call_count, 1)  # only when coaching starts
        self.db.resumes.docs.append({"user_id": 5, "public_profile_enabled": True})
        billing.handle_webhook(self._event("subscription_expired", variant="222", status="expired"))
        self.assertFalse(self.db.resumes.docs[0]["public_profile_enabled"])

    def test_grandfathered_portfolio_survives_coach_expiry(self):
        self.db.subscriptions.docs.append({"user_id": 5, "plan": "free", "portfolio_grandfathered": True})
        with patch.object(billing, "notify_new_coaching_client"):
            billing.handle_webhook(self._event("subscription_created", variant="222"))
        self.db.resumes.docs.append({"user_id": 5, "public_profile_enabled": True})
        billing.handle_webhook(self._event("subscription_expired", variant="222", status="expired"))
        self.assertTrue(self.db.resumes.docs[0]["public_profile_enabled"])

    def test_webhook_view_rejects_bad_signature(self):
        from django.test import RequestFactory

        from api.views.billing_views import lemonsqueezy_webhook

        body = json.dumps(self._event("subscription_created")).encode()
        req = RequestFactory().post("/w/", data=body, content_type="application/json", HTTP_X_SIGNATURE="bad")
        self.assertEqual(lemonsqueezy_webhook(req).status_code, 401)
        good = hmac.new(b"whsec", body, hashlib.sha256).hexdigest()
        req = RequestFactory().post("/w/", data=body, content_type="application/json", HTTP_X_SIGNATURE=good)
        self.assertEqual(lemonsqueezy_webhook(req).status_code, 200)
        self.assertEqual(billing.plan_for(5), "pro")
