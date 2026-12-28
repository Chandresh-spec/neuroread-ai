import logging
from typing import Optional

import boto3
from botocore.exceptions import BotoCoreError, ClientError
from django.conf import settings

logger = logging.getLogger(__name__)


class StorageEmailService:
    """AWS SES email sender for subscription confirmations & welcome emails.

    Uses EC2 IAM Role automatically when AWS_ACCESS_KEY_ID/SECRET are blank.
    Falls back to console logging when EMAIL_PROVIDER=console.
    """

    def __init__(self) -> None:
        self._client = None

    def _get_client(self):
        if self._client is None:
            kwargs = {"region_name": settings.AWS_REGION}
            if settings.AWS_ACCESS_KEY_ID and settings.AWS_SECRET_ACCESS_KEY:
                kwargs["aws_access_key_id"] = settings.AWS_ACCESS_KEY_ID
                kwargs["aws_secret_access_key"] = settings.AWS_SECRET_ACCESS_KEY
            self._client = boto3.client("ses", **kwargs)
        return self._client

    def send_subscription_welcome_email(
        self,
        *,
        recipient: str,
        plan_name: str,
        storage_quota_bytes: int,
        billing_interval: str = "MONTHLY",
    ) -> bool:
        if not recipient or "@" not in recipient:
            return False

        provider = (getattr(settings, "EMAIL_PROVIDER", "console") or "console").lower()
        sender = getattr(settings, "EMAIL_FROM_ADDRESS", "noreply@neuroreader.in")
        storage_gb = max(1, round(storage_quota_bytes / (1024 ** 3))) if storage_quota_bytes >= 1024 ** 3 else round(storage_quota_bytes / (1024 ** 2))
        storage_label = f"{storage_gb} GB" if storage_quota_bytes >= 1024 ** 3 else f"{storage_gb} MB"
        cycle_label = "Yearly" if str(billing_interval).upper() == "YEARLY" else "Monthly"
        subject = f"Welcome to NeuroReader {plan_name}!"

        html_body = f"""
        <!DOCTYPE html>
        <html>
        <head>
          <meta charset="utf-8">
          <style>
            body {{ font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #F8F9FA; padding: 24px; color: #141416; }}
            .card {{ max-width: 500px; margin: 0 auto; background: #FFFFFF; border-radius: 16px; padding: 32px; border: 1px solid #ECE8F4; }}
            .logo {{ font-size: 20px; font-weight: 800; color: #141416; margin-bottom: 20px; }}
            .logo-accent {{ color: #4B3AE8; }}
            .box {{ background: #F5F3FA; border: 1px solid #E2DDF3; border-radius: 12px; padding: 16px; margin: 20px 0; font-size: 14px; color: #27272A; }}
            .cta {{ display: inline-block; background: #4B3AE8; color: #FFFFFF !important; text-decoration: none; font-weight: 700; font-size: 14px; padding: 12px 24px; border-radius: 9999px; margin-top: 8px; }}
            .footer {{ font-size: 12px; color: #71717A; margin-top: 24px; border-top: 1px solid #F4F4F5; padding-top: 16px; }}
          </style>
        </head>
        <body>
          <div class="card">
            <div class="logo">Neuro<span class="logo-accent">Reader</span></div>
            <h2 style="font-size: 20px; font-weight: 800; margin: 0 0 8px;">Welcome to {plan_name}!</h2>
            <p style="font-size: 14px; color: #52525B; line-height: 1.5; margin: 0;">
              Thank you for subscribing to NeuroReader. Your upgraded storage and AI reading companion are now active.
            </p>
            <div class="box">
              <div><strong>Plan:</strong> {plan_name} ({cycle_label})</div>
              <div style="margin-top: 6px;"><strong>Cloud PDF Storage:</strong> {storage_label}</div>
              <div style="margin-top: 6px;"><strong>Status:</strong> Active</div>
            </div>
            <a class="cta" href="https://neuroreader.in">Start reading &rarr;</a>
            <div class="footer">NeuroReader &middot; Inclusive Digital Library &middot; https://neuroreader.in</div>
          </div>
        </body>
        </html>
        """

        text_body = (
            f"Welcome to NeuroReader {plan_name}!\n\n"
            f"Thank you for subscribing. Your upgraded features are now active:\n"
            f"- Plan: {plan_name} ({cycle_label})\n"
            f"- Cloud PDF Storage: {storage_label}\n\n"
            "Start reading at https://neuroreader.in"
        )

        if provider == "ses":
            try:
                self._get_client().send_email(
                    Source=sender,
                    Destination={"ToAddresses": [recipient]},
                    Message={
                        "Subject": {"Data": subject, "Charset": "UTF-8"},
                        "Body": {
                            "Text": {"Data": text_body, "Charset": "UTF-8"},
                            "Html": {"Data": html_body, "Charset": "UTF-8"},
                        },
                    },
                )
                logger.info("SES welcome email sent for plan=%s", plan_name)
                return True
            except (BotoCoreError, ClientError) as exc:
                logger.error("SES welcome email failed: %s", type(exc).__name__)
                return False

        logger.info("[DEV EMAIL] To=%s Subject=%s", recipient, subject)
        return True


email_service = StorageEmailService()
