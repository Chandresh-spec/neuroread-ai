from django.contrib import admin
from storage.models import (
    Book,
    BookAccess,
    BookActivityLog,
    BookCategory,
    BookComment,
    Bookmark,
    Document,
    FileAuditLog,
    OutboxEvent,
    ReadingProgress,
    StorageAccount,
    StoragePlan,
    Subscription,
    UploadSession,
)


@admin.register(Book)
class BookAdmin(admin.ModelAdmin):
    list_display = ("title", "author", "category", "status", "is_free", "price", "section", "popularity_score", "created_at")
    list_filter = ("status", "is_free", "is_featured", "section", "category")
    search_fields = ("title", "author", "slug", "isbn")
    readonly_fields = ("id", "created_at", "updated_at", "published_at")
    ordering = ("-created_at",)


@admin.register(BookAccess)
class BookAccessAdmin(admin.ModelAdmin):
    list_display = ("user_uuid", "book", "access_type", "granted_at")
    list_filter = ("access_type", "granted_at")
    search_fields = ("user_uuid", "book__title")
    readonly_fields = ("id", "granted_at")


@admin.register(BookActivityLog)
class BookActivityLogAdmin(admin.ModelAdmin):
    list_display = ("book", "action", "actor_uuid", "created_at")
    list_filter = ("action", "created_at")
    search_fields = ("book__title", "actor_uuid", "note")
    readonly_fields = ("id", "created_at")


@admin.register(BookComment)
class BookCommentAdmin(admin.ModelAdmin):
    list_display = ("book", "author_name", "rating", "is_verified_purchase", "user_uuid", "created_at")
    list_filter = ("is_verified_purchase", "rating", "created_at")
    search_fields = ("book__title", "author_name", "body", "user_uuid")
    readonly_fields = ("id", "created_at")


admin.site.register(BookCategory)

admin.site.register(StoragePlan)
admin.site.register(StorageAccount)
admin.site.register(Subscription)
admin.site.register(Document)
admin.site.register(UploadSession)
admin.site.register(ReadingProgress)
admin.site.register(Bookmark)
admin.site.register(FileAuditLog)
admin.site.register(OutboxEvent)
