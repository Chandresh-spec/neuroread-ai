import boto3
from botocore.exceptions import BotoCoreError, ClientError
from app.core.config import settings
from app.core.logging import logger

class EmailService:
    def __init__(self):
        self.provider = settings.EMAIL_PROVIDER.lower()
        self.region = settings.AWS_REGION
        self.sender = settings.EMAIL_FROM_ADDRESS
        self._ses_client = None

    def _get_ses_client(self):
        if self._ses_client is None:
            self._ses_client = boto3.client(
                "ses",
                region_name=self.region,
                aws_access_key_id=settings.AWS_ACCESS_KEY_ID,
                aws_secret_access_key=settings.AWS_SECRET_ACCESS_KEY,
            )
        return self._ses_client

    async def send_otp_email(self, recipient: str, otp: str, purpose: str = "verification") -> bool:
        subject = "Your NeuroRead Verification Code" if purpose == "verification" else "NeuroRead Password Reset Code"
        action_text = "verify your email address" if purpose == "verification" else "reset your password"

        html_body = f"""
        <!DOCTYPE html>
        <html>
        <head>
          <meta charset="utf-8">
          <style>
            body {{ font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #F8F9FA; padding: 24px; color: #141416; }}
            .card {{ max-width: 480px; margin: 0 auto; background: #FFFFFF; border-radius: 16px; padding: 32px; border: 1px solid #ECE8F4; box-shadow: 0 4px 12px rgba(0,0,0,0.04); }}
            .logo {{ font-size: 20px; font-weight: 800; color: #141416; margin-bottom: 24px; }}
            .logo-accent {{ color: #4B3AE8; }}
            .code-box {{ font-size: 32px; font-weight: 800; letter-spacing: 6px; color: #4B3AE8; background: #EFEBFD; border-radius: 12px; padding: 16px; text-align: center; margin: 24px 0; }}
            .footer {{ font-size: 12px; color: #71717A; margin-top: 24px; border-top: 1px solid #F4F4F5; padding-top: 16px; line-height: 1.5; }}
          </style>
        </head>
        <body>
          <div class="card">
            <div class="logo">Neuro<span class="logo-accent">Reader</span></div>
            <h2 style="font-size: 18px; font-weight: 700; margin-bottom: 8px;">Verification Code</h2>
            <p style="font-size: 14px; color: #52525B; line-height: 1.5;">Please use the following 6-digit code to {action_text}. This code expires in 5 minutes.</p>
            <div class="code-box">{otp}</div>
            <p style="font-size: 13px; color: #71717A;">If you did not request this verification code, you can safely ignore this email.</p>
            <div class="footer">NeuroReader · Accessible Reading for Dyslexia & Neurodivergent Learners</div>
          </div>
        </body>
        </html>
        """

        text_body = f"Your NeuroRead code to {action_text} is: {otp}\nExpires in 5 minutes. If you did not request this, please ignore."

        if self.provider == "ses":
            try:
                client = self._get_ses_client()
                client.send_email(
                    Source=self.sender,
                    Destination={"ToAddresses": [recipient]},
                    Message={
                        "Subject": {"Data": subject, "Charset": "UTF-8"},
                        "Body": {
                            "Text": {"Data": text_body, "Charset": "UTF-8"},
                            "Html": {"Data": html_body, "Charset": "UTF-8"},
                        },
                    },
                )
                logger.info("ses_email_sent", recipient=recipient, purpose=purpose)
                return True
            except (BotoCoreError, ClientError) as e:
                logger.error("ses_email_send_failed", error=str(e), recipient=recipient)
                return False
        else:
            # Safe local development provider (logs email to console without leaking OTP in prod logs)
            print(f"\n==================== [DEV EMAIL PROVIDER] ====================")
            print(f"To: {recipient}")
            print(f"Subject: {subject}")
            print(f"Code: {otp}")
            print(f"==============================================================\n")
            logger.info("dev_console_email_sent", recipient=recipient, purpose=purpose)
            return True

email_service = EmailService()
