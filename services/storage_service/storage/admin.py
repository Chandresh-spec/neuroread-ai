from django.contrib import admin
from storage.models import (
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

admin.site.register(StoragePlan)
admin.site.register(StorageAccount)
admin.site.register(Subscription)
admin.site.register(Document)
admin.site.register(UploadSession)
admin.site.register(ReadingProgress)
admin.site.register(Bookmark)
admin.site.register(FileAuditLog)
admin.site.register(OutboxEvent)
