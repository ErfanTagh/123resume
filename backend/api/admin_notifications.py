"""
Admin alerts about activity on the site (currently: new user signups).

Mail goes to settings.ADMIN_NOTIFICATION_EMAIL (contact@123resume.de by default)
through the same Mailgun helper the user-facing emails use. Sending happens on a
background thread and never raises, so a mail outage can't slow down or break a
signup.
"""
import html
import logging
import threading

from django.conf import settings
from django.contrib.auth.models import User

from .email_verification import _send_with_mailgun

logger = logging.getLogger(__name__)


def _esc(value):
    """Escape user-controlled text before it goes into the HTML body."""
    return html.escape(str(value or ""))


def _build_new_user_email(user, provider, pending=False):
    """Return (subject, plain_text, html) for the new-signup alert."""
    full_name = f"{user.first_name} {user.last_name}".strip() or "-"
    joined = user.date_joined.strftime('%d %b %Y, %H:%M UTC') if user.date_joined else "-"
    status = "Waiting for email verification" if pending else "Active"

    try:
        total_users = User.objects.filter(is_active=True).count()
    except Exception:
        total_users = None

    subject = f"🎉 123Resume just got a new user: {user.username}"

    milestone = ""
    if total_users:
        milestone = f"\nThat makes {total_users} people building resumes with 123Resume."

    plain_message = f"""Great news - 123Resume just got a new user!

Username:   {user.username}
Name:       {full_name}
Email:      {user.email}
Signed up:  {provider}
Status:     {status}
Joined:     {joined}
{milestone}

Keep it up!

---
123Resume - Build Professional Resumes
https://123resume.de
"""

    total_block = ""
    if total_users:
        total_block = f"""
                            <table role="presentation" style="width: 100%; margin: 28px 0 8px;">
                                <tr>
                                    <td style="text-align: center; padding: 20px; background-color: #fdf2f6; border-radius: 12px;">
                                        <p style="margin: 0; font-size: 34px; font-weight: 800; color: #5b2a86;">{total_users}</p>
                                        <p style="margin: 4px 0 0; font-size: 14px; color: #c0265a;">people are now building resumes with 123Resume</p>
                                    </td>
                                </tr>
                            </table>"""

    html_message = f"""<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <meta http-equiv="Content-Type" content="text/html; charset=UTF-8">
    <title>New signup - 123Resume</title>
</head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif; line-height: 1.6; color: #333333; background-color: #f4f4f4; margin: 0; padding: 0;">
    <table role="presentation" style="width: 100%; border-collapse: collapse; background-color: #f4f4f4;">
        <tr>
            <td style="padding: 20px 0;">
                <table role="presentation" style="width: 600px; margin: 0 auto; background-color: #ffffff; border-radius: 12px; box-shadow: 0 2px 4px rgba(0,0,0,0.1);">
                    <tr>
                        <td style="padding: 32px 40px 24px; text-align: center; background-color: #ffffff; border-radius: 12px 12px 0 0;">
                            <a href="https://123resume.de" style="text-decoration: none;"><img src="https://123resume.de/logo.png" width="240" height="46" alt="123Resume" style="display: inline-block; width: 240px; height: auto; border: 0;"></a>
                        </td>
                    </tr>
                    <tr>
                        <td bgcolor="#8b2c74" style="padding: 32px 40px; text-align: center; background-color: #8b2c74; background-image: linear-gradient(90deg, #5b2a86, #ed2d5f);">
                            <p style="margin: 0 0 6px; font-size: 40px;">🎉</p>
                            <h1 style="color: #ffffff; margin: 0; font-size: 26px; font-weight: 700;">123Resume just got a new user!</h1>
                        </td>
                    </tr>
                    <tr>
                        <td style="padding: 30px 40px 10px;">
                            <p style="margin: 0 0 24px; font-size: 16px; color: #333333;">
                                Welcome aboard, <strong style="color: #5b2a86;">{_esc(user.username)}</strong> - the 123Resume community keeps growing.
                            </p>
                            <table role="presentation" style="width: 100%; border-collapse: collapse; font-size: 15px;">
                                <tr>
                                    <td style="padding: 10px 0; color: #666666; width: 130px;">Username</td>
                                    <td style="padding: 10px 0; color: #333333; font-weight: 600;">{_esc(user.username)}</td>
                                </tr>
                                <tr>
                                    <td style="padding: 10px 0; color: #666666; border-top: 1px solid #f1f1f1;">Name</td>
                                    <td style="padding: 10px 0; color: #333333; border-top: 1px solid #f1f1f1;">{_esc(full_name)}</td>
                                </tr>
                                <tr>
                                    <td style="padding: 10px 0; color: #666666; border-top: 1px solid #f1f1f1;">Email</td>
                                    <td style="padding: 10px 0; color: #333333; border-top: 1px solid #f1f1f1;">{_esc(user.email)}</td>
                                </tr>
                                <tr>
                                    <td style="padding: 10px 0; color: #666666; border-top: 1px solid #f1f1f1;">Signed up with</td>
                                    <td style="padding: 10px 0; color: #333333; border-top: 1px solid #f1f1f1;">{_esc(provider)}</td>
                                </tr>
                                <tr>
                                    <td style="padding: 10px 0; color: #666666; border-top: 1px solid #f1f1f1;">Status</td>
                                    <td style="padding: 10px 0; color: {'#b45309' if pending else '#5b2a86'}; font-weight: 600; border-top: 1px solid #f1f1f1;">{_esc(status)}</td>
                                </tr>
                                <tr>
                                    <td style="padding: 10px 0; color: #666666; border-top: 1px solid #f1f1f1;">Joined</td>
                                    <td style="padding: 10px 0; color: #333333; border-top: 1px solid #f1f1f1;">{_esc(joined)}</td>
                                </tr>
                            </table>{total_block}
                        </td>
                    </tr>
                    <tr>
                        <td style="padding: 20px 40px; background-color: #f8f9fa; border-top: 1px solid #e9ecef; border-radius: 0 0 12px 12px;">
                            <p style="margin: 0; font-size: 12px; color: #999999; text-align: center;">
                                Sent automatically by 123Resume<br><br>
                                <a href="https://123resume.de" style="color: #ed2d5f; text-decoration: none; font-size: 28px; font-weight: 800; letter-spacing: -0.3px;">123resume.de</a>
                            </p>
                        </td>
                    </tr>
                </table>
            </td>
        </tr>
    </table>
</body>
</html>
"""

    return subject, plain_message, html_message


def send_new_user_notification(user, provider='Email', pending=False):
    """
    Blocking send of the new-signup alert. Returns True on success.
    Use notify_new_user() from request paths instead.
    """
    recipient = getattr(settings, 'ADMIN_NOTIFICATION_EMAIL', '')
    if not recipient:
        logger.info("ADMIN_NOTIFICATION_EMAIL not set - skipping new-user notification")
        return False

    try:
        subject, plain_message, html_message = _build_new_user_email(user, provider, pending)
        # Sent from the default noreply@<mailgun domain> rather than contact@:
        # a From that equals the To address tends to get flagged as spam.
        return _send_with_mailgun(
            subject=subject,
            plain_message=plain_message,
            html_message=html_message,
            to_email=recipient,
        )
    except Exception as e:
        logger.error("New-user notification failed: %s", e)
        return False


def notify_new_user(user, provider='Email', pending=False):
    """
    Announce a new signup by email. Safe to call from a view: never raises,
    never blocks the response.

    pending=True means the account exists but the email isn't verified yet,
    which is the state every /register user starts in.
    """
    try:
        threading.Thread(
            target=send_new_user_notification,
            args=(user, provider, pending),
            daemon=True,
        ).start()
    except Exception as e:
        logger.error("Could not start new-user notification thread: %s", e)


def _build_verified_email(user):
    """Short follow-up once a pending signup confirms their address."""
    subject = f"✅ {user.username} verified their email"
    plain_message = (
        f"{user.username} ({user.email}) just verified their email address "
        f"and can now use 123Resume.\n\n---\n123Resume\nhttps://123resume.de\n"
    )
    html_message = f"""<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8"></head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif; background:#f4f4f4; margin:0; padding:0;">
  <table role="presentation" style="width:100%; background:#f4f4f4;"><tr><td style="padding:20px 0;">
    <table role="presentation" style="width:600px; margin:0 auto; background:#ffffff; border-radius:8px;">
      <tr><td style="padding:28px 40px; border-left:5px solid #10b981;">
        <p style="margin:0 0 8px; font-size:18px; color:#059669; font-weight:600;">✅ Email verified</p>
        <p style="margin:0; font-size:15px; color:#333333;">
          <strong>{_esc(user.username)}</strong> ({_esc(user.email)}) confirmed their address and can now use 123Resume.
        </p>
      </td></tr>
    </table>
  </td></tr></table>
</body></html>
"""
    return subject, plain_message, html_message


def notify_user_verified(user):
    """Follow-up alert when a pending registration completes verification."""
    recipient = getattr(settings, 'ADMIN_NOTIFICATION_EMAIL', '')
    if not recipient:
        return

    def _send():
        try:
            subject, plain_message, html_message = _build_verified_email(user)
            _send_with_mailgun(
                subject=subject,
                plain_message=plain_message,
                html_message=html_message,
                to_email=recipient,
            )
        except Exception as e:
            logger.error("Verified-user notification failed: %s", e)

    try:
        threading.Thread(target=_send, daemon=True).start()
    except Exception as e:
        logger.error("Could not start verified-user notification thread: %s", e)
