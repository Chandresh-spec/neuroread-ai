import uuid
import django.db.models.deletion
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("storage", "0003_book_badge_book_rent_price_book_section"),
    ]

    operations = [
        migrations.CreateModel(
            name="BookComment",
            fields=[
                ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ("user_uuid", models.UUIDField(db_index=True)),
                ("author_name", models.CharField(max_length=120)),
                ("rating", models.PositiveSmallIntegerField(blank=True, null=True)),
                ("body", models.TextField(max_length=2000)),
                ("is_verified_purchase", models.BooleanField(default=False)),
                ("created_at", models.DateTimeField(auto_now_add=True, db_index=True)),
                (
                    "book",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="comments",
                        to="storage.book",
                    ),
                ),
            ],
            options={
                "db_table": "bookstore_book_comments",
                "ordering": ["-created_at"],
                "indexes": [
                    models.Index(fields=["book", "-created_at"], name="bookstore_b_book_id_c59a24_idx"),
                ],
            },
        ),
    ]
