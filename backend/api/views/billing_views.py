"""Plan status, Lemon Squeezy checkout and its webhook."""
import json
import logging

from django.http import HttpResponse, JsonResponse
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_POST
from rest_framework import status
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from .. import billing

logger = logging.getLogger(__name__)


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def billing_status(request):
    """Current plan, this month's AI usage and the customer-portal link."""
    return Response(billing.billing_status(request.user.id))


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def billing_checkout(request):
    """Body: {"plan": "pro" | "coach"} → {"url": <hosted checkout>}."""
    plan = (request.data or {}).get("plan")
    if plan not in billing.PAID_PLANS:
        return Response({"error": "Unknown plan."}, status=status.HTTP_400_BAD_REQUEST)
    current = billing.plan_for(request.user.id)
    if current == plan:
        return Response(
            {"error": "You already have this plan.", "code": "already_subscribed"},
            status=status.HTTP_409_CONFLICT,
        )
    try:
        url = billing.create_checkout_url(request.user, plan)
    except billing.BillingError as e:
        return Response({"error": str(e)}, status=status.HTTP_503_SERVICE_UNAVAILABLE)
    return Response({"url": url})


@csrf_exempt
@require_POST
def lemonsqueezy_webhook(request):
    """Lemon Squeezy subscription events. Signed with LEMONSQUEEZY_WEBHOOK_SECRET."""
    raw = request.body
    if not billing.verify_webhook_signature(raw, request.headers.get("X-Signature", "")):
        logger.warning("Lemon Squeezy webhook with a bad signature")
        return HttpResponse(status=401)
    try:
        payload = json.loads(raw.decode("utf-8"))
    except (ValueError, UnicodeDecodeError):
        return HttpResponse(status=400)
    try:
        note = billing.handle_webhook(payload)
    except Exception:
        # 5xx makes Lemon Squeezy retry the event later.
        logger.exception("Lemon Squeezy webhook failed")
        return HttpResponse(status=500)
    logger.info("Lemon Squeezy webhook: %s", note)
    return JsonResponse({"ok": True})
