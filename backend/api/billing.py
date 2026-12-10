"""
Plans, free-plan AI allowances and Lemon Squeezy subscriptions.

Plans
  free   — builder, templates, PDF, cover letters, tracker; 3 uses/month of each
           limited AI group (FREE_AI_MONTHLY_LIMIT)
  pro    — €7.99/month, no AI limits
  coach  — €29.99/month, Pro + weekly 1:1 call + public portfolio page

Data (MongoDB, same database as resumes)
  subscriptions  one doc per user: plan, Lemon Squeezy ids/status, portfolio_grandfathered
  ai_usage       one doc per user per month: {"counts": {"review": 2, ...}}

Lemon Squeezy is the source of truth: its webhooks write `subscriptions`; the
site only reads them. A cancelled subscription keeps its plan until `ends_at`.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import logging
import threading
from datetime import datetime, timezone
from html import escape
from typing import Any

import requests
from django.conf import settings

logger = logging.getLogger(__name__)

PLAN_FREE = "free"
PLAN_PRO = "pro"
PLAN_COACH = "coach"
PAID_PLANS = (PLAN_PRO, PLAN_COACH)

# Features the free plan gets a few uses of per month, grouped the way the
# pricing page describes them.
GROUP_REVIEW = "review"      # AI review & score
GROUP_MATCH = "match"        # job matching & tailoring
GROUP_WRITING = "writing"    # bullet ideas, improve, translate, import, assistant
GROUP_DOWNLOAD = "download"  # resume PDF downloads
LIMITED_GROUPS = (GROUP_REVIEW, GROUP_MATCH, GROUP_WRITING, GROUP_DOWNLOAD)

_LIMIT_MESSAGES = {
    GROUP_REVIEW: "You've used this month's free AI reviews.",
    GROUP_MATCH: "You've used this month's free job matches.",
    GROUP_WRITING: "You've used this month's free AI writing help.",
    GROUP_DOWNLOAD: "You've used this month's free PDF downloads.",
}

# Templates on the free plan: the simple ones. The rest need Pro to download.
FREE_TEMPLATES = frozenset({"classic", "minimal", "latex"})

# Lemon Squeezy statuses that still grant the plan. "cancelled" also does, until
# ends_at (the period they already paid for); see _grants_plan.
_ACTIVE_STATUSES = {"on_trial", "active", "past_due"}

LS_API = "https://api.lemonsqueezy.com/v1"


_db_handle = None
_db_lock = threading.Lock()


def _db():
    """One shared handle: the helper opens a new MongoClient per call, and every AI
    request asks for the plan and usage, so build it once (MongoClient is thread-safe)."""
    global _db_handle
    if _db_handle is None:
        with _db_lock:
            if _db_handle is None:
                from api.views.match_views import _get_mongo_db

                _db_handle = _get_mongo_db()
    return _db_handle


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _month_key(now: datetime | None = None) -> str:
    return (now or _now()).strftime("%Y-%m")


def _parse_ts(value: Any) -> datetime | None:
    if not value:
        return None
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    try:
        return datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError:
        return None


# ── Plan lookup ────────────────────────────────────────────────────────────


def get_subscription(user_id: int) -> dict | None:
    db = _db()
    if db is None:
        return None
    return db.subscriptions.find_one({"user_id": int(user_id)})


def _grants_plan(sub: dict | None) -> bool:
    if not sub or sub.get("plan") not in PAID_PLANS:
        return False
    status = sub.get("status")
    if status in _ACTIVE_STATUSES:
        return True
    if status == "cancelled":
        ends_at = _parse_ts(sub.get("ends_at"))
        return bool(ends_at and ends_at > _now())
    return False


def plan_for(user_id: int, sub: dict | None = None) -> str:
    sub = sub if sub is not None else get_subscription(user_id)
    return sub["plan"] if _grants_plan(sub) else PLAN_FREE


def has_pro(user_id: int, sub: dict | None = None) -> bool:
    """Pro or Coaching: job tracker, job suggestions and unlimited AI."""
    if not billing_configured():
        return True  # nothing to buy yet, so nothing is locked
    return plan_for(user_id, sub) in PAID_PLANS


# Features only paid plans include (feature id → name used in messages).
PRO_FEATURES = {
    "job_tracker": "The job tracker",
    "job_suggestions": "Job suggestions",
    "claude_connector": "The Claude connector",
}


def template_allowed(user_id: int, template: str | None) -> bool:
    return (template or "modern") in FREE_TEMPLATES or has_pro(user_id)


def template_required_payload(template: str | None) -> dict:
    return {
        "error": "This template is part of Pro. Switch to Classic, Minimal or LaTeX, "
        f"or upgrade at {settings.SITE_URL}/pricing",
        "code": "template_requires_pro",
        "template": template or "modern",
        "upgrade_url": f"{settings.SITE_URL}/pricing",
    }


def pro_required_payload(feature: str) -> dict:
    return {
        "error": f"{PRO_FEATURES.get(feature, 'This feature')} is part of Pro. "
        f"Upgrade at {settings.SITE_URL}/pricing",
        "code": "pro_required",
        "feature": feature,
        "upgrade_url": f"{settings.SITE_URL}/pricing",
    }


def pro_only(feature: str):
    """Decorator for DRF views: 402 unless the user is on Pro or Coaching."""
    from functools import wraps

    from rest_framework.response import Response

    def decorate(view):
        @wraps(view)
        def wrapped(request, *args, **kwargs):
            user_id = getattr(request.user, "id", None)
            if user_id is not None and not has_pro(user_id):
                return Response(pro_required_payload(feature), status=402)
            return view(request, *args, **kwargs)

        return wrapped

    return decorate


def can_publish_portfolio(user_id: int) -> bool:
    """Coaching plan, or one of the users who had a live portfolio before it became paid."""
    if not billing_configured():
        return True  # nothing to buy yet, so nothing is locked
    sub = get_subscription(user_id)
    return plan_for(user_id, sub) == PLAN_COACH or bool(sub and sub.get("portfolio_grandfathered"))


# ── Free-plan AI allowance ─────────────────────────────────────────────────


def usage_counts(user_id: int) -> dict[str, int]:
    db = _db()
    doc = db.ai_usage.find_one({"user_id": int(user_id), "month": _month_key()}) if db is not None else None
    counts = (doc or {}).get("counts") or {}
    return {g: int(counts.get(g, 0)) for g in LIMITED_GROUPS}


def check_ai_allowance(user_id: int, group: str) -> dict | None:
    """None if the user may use `group` now, else the 402 payload explaining the limit.

    Checked before the AI call and counted after it succeeds (record_ai_use), so a
    failed call never costs a credit. Two simultaneous requests can overshoot by
    one, which is cheaper than holding a lock.
    """
    # Until the Lemon Squeezy keys are set there's no way to upgrade, so don't limit.
    if not billing_configured() or plan_for(user_id) != PLAN_FREE:
        return None
    limit = settings.FREE_AI_MONTHLY_LIMIT
    used = usage_counts(user_id).get(group, 0)
    if used < limit:
        return None
    return {
        "error": f"{_LIMIT_MESSAGES.get(group, 'You have reached this month’s free limit.')} "
        "Upgrade to Pro for unlimited use.",
        "code": "ai_limit_reached",
        "group": group,
        "limit": limit,
        "used": used,
        "upgrade_url": f"{settings.SITE_URL}/pricing",
    }


def record_ai_use(user_id: int, group: str, request_hash: str | None = None) -> None:
    """Count one use. Paid plans are counted too (handy for stats), never limited.

    request_hash: the same request repeated (e.g. the builder re-scoring an unchanged
    resume each time the review step opens) is not counted twice in a row.
    """
    db = _db()
    if db is None:
        return
    key = {"user_id": int(user_id), "month": _month_key()}
    try:
        if request_hash:
            doc = db.ai_usage.find_one(key, {"last": 1})
            if ((doc or {}).get("last") or {}).get(group) == request_hash:
                return
        update: dict[str, Any] = {"$inc": {f"counts.{group}": 1}, "$set": {"updated_at": _now()}}
        if request_hash:
            update["$set"][f"last.{group}"] = request_hash
        db.ai_usage.update_one(key, update, upsert=True)
    except Exception as e:  # counting must never break the feature itself
        logger.error("record_ai_use failed for user %s/%s: %s", user_id, group, e)


DEDUPE_BODY = "__body__"


def _request_hash(request, dedupe: str | None) -> str | None:
    if not dedupe:
        return None
    try:
        if dedupe == DEDUPE_BODY:
            # JSON bodies only: Django caches the body, so DRF can still parse it.
            raw = request.body or b""
        else:
            value = (request.data or {}).get(dedupe)
            raw = json.dumps(value, sort_keys=True, default=str).encode()
        return hashlib.sha256(raw).hexdigest()
    except Exception:
        return None


def ai_allowance(group: str, dedupe: str | None = DEDUPE_BODY):
    """Decorator for DRF views: 402 when a free user has no uses left this month.

    dedupe decides when a call repeats the previous one and isn't counted again:
      DEDUPE_BODY  the whole JSON body
      "<field>"    only that request field (the score request also carries the last
                   score, which varies between runs)
      None         never (file uploads: reading .body would trip Django's 2.5 MB cap)
    """
    from functools import wraps

    from rest_framework.response import Response

    def decorate(view):
        @wraps(view)
        def wrapped(request, *args, **kwargs):
            user_id = getattr(request.user, "id", None)
            if user_id is not None:
                blocked = check_ai_allowance(user_id, group)
                if blocked:
                    return Response(blocked, status=402)
            body_hash = _request_hash(request, dedupe)
            response = view(request, *args, **kwargs)
            if user_id is not None and 200 <= getattr(response, "status_code", 500) < 300:
                record_ai_use(user_id, group, body_hash)
            return response

        return wrapped

    return decorate


def billing_status(user_id: int) -> dict:
    sub = get_subscription(user_id)
    plan = plan_for(user_id, sub)
    counts = usage_counts(user_id)
    limit = settings.FREE_AI_MONTHLY_LIMIT if billing_configured() else None
    return {
        "plan": plan,
        "status": (sub or {}).get("status") if plan != PLAN_FREE else None,
        "renews_at": (sub or {}).get("renews_at") if plan != PLAN_FREE else None,
        "ends_at": (sub or {}).get("ends_at") if plan != PLAN_FREE else None,
        "portal_url": (sub or {}).get("portal_url") if sub else None,
        "portfolio_allowed": can_publish_portfolio(user_id),
        "pro_features": has_pro(user_id, sub),
        "usage": {
            g: {"used": counts[g], "limit": None if plan != PLAN_FREE else limit} for g in LIMITED_GROUPS
        },
        "checkout_available": billing_configured(),
    }


# ── Lemon Squeezy ──────────────────────────────────────────────────────────


def billing_configured() -> bool:
    return all(
        [
            settings.LEMONSQUEEZY_API_KEY,
            settings.LEMONSQUEEZY_STORE_ID,
            settings.LEMONSQUEEZY_VARIANT_PRO,
            settings.LEMONSQUEEZY_VARIANT_COACH,
        ]
    )


def _variant_for(plan: str) -> str:
    return {
        PLAN_PRO: settings.LEMONSQUEEZY_VARIANT_PRO,
        PLAN_COACH: settings.LEMONSQUEEZY_VARIANT_COACH,
    }.get(plan, "")


def _plan_for_variant(variant_id: Any) -> str | None:
    v = str(variant_id or "")
    if v and v == settings.LEMONSQUEEZY_VARIANT_COACH:
        return PLAN_COACH
    if v and v == settings.LEMONSQUEEZY_VARIANT_PRO:
        return PLAN_PRO
    return None


class BillingError(Exception):
    pass


def create_checkout_url(user, plan: str) -> str:
    """A hosted Lemon Squeezy checkout for `plan`, tied to this user via custom data."""
    variant = _variant_for(plan)
    if not variant or not billing_configured():
        raise BillingError("Checkout is not available yet.")
    body = {
        "data": {
            "type": "checkouts",
            "attributes": {
                "checkout_data": {
                    "email": user.email or "",
                    "name": (f"{user.first_name} {user.last_name}".strip() or None),
                    "custom": {"user_id": str(user.id), "plan": plan},
                },
                "product_options": {
                    "redirect_url": f"{settings.SITE_URL}/billing/success?plan={plan}",
                },
            },
            "relationships": {
                "store": {"data": {"type": "stores", "id": str(settings.LEMONSQUEEZY_STORE_ID)}},
                "variant": {"data": {"type": "variants", "id": str(variant)}},
            },
        }
    }
    try:
        resp = requests.post(
            f"{LS_API}/checkouts",
            json=body,
            headers={
                "Authorization": f"Bearer {settings.LEMONSQUEEZY_API_KEY}",
                "Accept": "application/vnd.api+json",
                "Content-Type": "application/vnd.api+json",
            },
            timeout=15,
        )
    except requests.RequestException as e:
        raise BillingError(f"Could not reach the payment provider: {e}") from e
    if resp.status_code >= 300:
        logger.error("Lemon Squeezy checkout failed %s: %s", resp.status_code, resp.text[:500])
        raise BillingError("The payment provider rejected the checkout.")
    url = (((resp.json() or {}).get("data") or {}).get("attributes") or {}).get("url")
    if not url:
        raise BillingError("The payment provider returned no checkout link.")
    return url


def verify_webhook_signature(raw_body: bytes, signature: str) -> bool:
    secret = settings.LEMONSQUEEZY_WEBHOOK_SECRET
    if not secret or not signature:
        return False
    digest = hmac.new(secret.encode(), raw_body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(digest, signature.strip())


_SUBSCRIPTION_EVENTS = {
    "subscription_created",
    "subscription_updated",
    "subscription_cancelled",
    "subscription_resumed",
    "subscription_expired",
    "subscription_paused",
    "subscription_unpaused",
    "subscription_plan_changed",
}


def handle_webhook(payload: dict) -> str:
    """Apply one Lemon Squeezy event. Returns a short note for the log."""
    meta = payload.get("meta") or {}
    event = meta.get("event_name") or ""
    if event not in _SUBSCRIPTION_EVENTS:
        return f"ignored {event}"

    data = payload.get("data") or {}
    attrs = data.get("attributes") or {}
    custom = meta.get("custom_data") or {}
    db = _db()
    if db is None:
        raise BillingError("database unavailable")

    sub_id = str(data.get("id") or "")
    user_id = custom.get("user_id")
    if user_id is None:
        # Renewals/updates may arrive without custom data: find the user by subscription id.
        existing = db.subscriptions.find_one({"ls_subscription_id": sub_id}) if sub_id else None
        user_id = existing and existing.get("user_id")
    if user_id is None:
        return f"{event}: no user for subscription {sub_id}"
    user_id = int(user_id)

    plan = _plan_for_variant(attrs.get("variant_id")) or custom.get("plan")
    if plan not in PAID_PLANS:
        return f"{event}: unknown variant {attrs.get('variant_id')}"

    previous = db.subscriptions.find_one({"user_id": user_id}) or {}
    had_coach = plan_for(user_id, previous) == PLAN_COACH
    urls = attrs.get("urls") or {}
    update = {
        "user_id": user_id,
        "plan": plan,
        "status": attrs.get("status"),
        "ls_subscription_id": sub_id,
        "ls_customer_id": str(attrs.get("customer_id") or ""),
        "ls_variant_id": str(attrs.get("variant_id") or ""),
        "renews_at": attrs.get("renews_at"),
        "ends_at": attrs.get("ends_at"),
        "portal_url": urls.get("customer_portal"),
        "email": attrs.get("user_email"),
        "name": attrs.get("user_name"),
        "updated_at": _now(),
    }
    db.subscriptions.update_one(
        {"user_id": user_id},
        {"$set": update, "$setOnInsert": {"created_at": _now()}},
        upsert=True,
    )

    now_coach = plan_for(user_id, update) == PLAN_COACH
    if now_coach and not had_coach:
        notify_new_coaching_client(update)
    if had_coach and not now_coach and not previous.get("portfolio_grandfathered"):
        # Coaching ended: take the portfolio page offline.
        db.resumes.update_many(
            {"user_id": user_id, "public_profile_enabled": True},
            {"$set": {"public_profile_enabled": False, "updated_at": datetime.utcnow()}},
        )
    return f"{event}: user {user_id} → {plan_for(user_id, update)} ({update['status']})"


# ── Coaching alert ─────────────────────────────────────────────────────────


def _send_coaching_alert(sub: dict) -> None:
    from api.email_verification import _send_with_mailgun

    recipient = getattr(settings, "ADMIN_NOTIFICATION_EMAIL", "")
    if not recipient:
        return
    name = sub.get("name") or "A new client"
    email = sub.get("email") or "(no email)"
    subject = f"New coaching client: {name}"
    plain = (
        f"{name} <{email}> just subscribed to Pro + Coaching (€29.99/month).\n\n"
        "Email them within 24 hours to schedule the first weekly call.\n"
    )
    html = (
        f"<p><b>{escape(name)}</b> &lt;{escape(email)}&gt; just subscribed to <b>Pro + Coaching</b> (€29.99/month).</p>"
        "<p>Email them within 24 hours to schedule the first weekly call.</p>"
    )
    try:
        _send_with_mailgun(subject=subject, plain_message=plain, html_message=html, to_email=recipient, reply_to=email)
    except Exception as e:
        logger.error("Coaching alert email failed: %s", e)


def notify_new_coaching_client(sub: dict) -> None:
    threading.Thread(target=_send_coaching_alert, args=(dict(sub),), daemon=True).start()
