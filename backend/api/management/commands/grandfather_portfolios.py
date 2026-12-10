"""
Keep portfolio pages that were live before they became part of the Pro + Coaching plan.

Marks every user who has a public portfolio right now with
subscriptions.portfolio_grandfathered = true, so they can keep (and re-publish)
it without the plan. Safe to run more than once.

    python manage.py grandfather_portfolios            # apply
    python manage.py grandfather_portfolios --dry-run  # only list
"""
from datetime import datetime, timezone

from django.core.management.base import BaseCommand

from api.billing import _db


class Command(BaseCommand):
    help = "Grandfather users who already have a live portfolio page."

    def add_arguments(self, parser):
        parser.add_argument("--dry-run", action="store_true")

    def handle(self, *args, **opts):
        db = _db()
        user_ids = sorted(
            {int(u) for u in db.resumes.distinct("user_id", {"public_profile_enabled": True}) if u is not None}
        )
        self.stdout.write(f"{len(user_ids)} user(s) with a live portfolio: {user_ids}")
        if opts["dry_run"]:
            return
        now = datetime.now(timezone.utc)
        for uid in user_ids:
            db.subscriptions.update_one(
                {"user_id": uid},
                {
                    "$set": {"portfolio_grandfathered": True, "updated_at": now},
                    "$setOnInsert": {"plan": "free", "created_at": now},
                },
                upsert=True,
            )
        self.stdout.write(self.style.SUCCESS(f"Grandfathered {len(user_ids)} user(s)."))
