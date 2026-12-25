from django.contrib import admin
from storage.models import (
    Book,
    BookAccess,
    BookActivityLog,
    BookCategory,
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

admin.site.register(BookCategory)
admin.site.register(Book)
admin.site.register(BookActivityLog)
admin.site.register(BookAccess)

admin.site.register(StoragePlan)
admin.site.register(StorageAccount)
admin.site.register(Subscription)
admin.site.register(Document)
admin.site.register(UploadSession)
admin.site.register(ReadingProgress)
admin.site.register(Bookmark)
admin.site.register(FileAuditLog)
admin.site.register(OutboxEvent)
