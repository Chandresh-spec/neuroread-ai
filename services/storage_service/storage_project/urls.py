from django.conf import settings
from django.contrib import admin
from django.urls import include, path
from drf_spectacular.views import SpectacularAPIView, SpectacularSwaggerView
from storage.views.health_views import HealthLiveView, HealthReadyView

admin.site.site_header = "NeuroReader Operations Admin"
admin.site.site_title = "NeuroReader Admin"
admin.site.index_title = "Platform Administration"

_BLOCKED_ADMIN_SLUGS = {"admin", "django-admin", "wp-admin", "administrator"}
_admin_slug = (getattr(settings, "DJANGO_ADMIN_URL", "") or "").strip("/")

urlpatterns = [
    path("health/live/", HealthLiveView.as_view(), name="storage-health-live"),
    path("health/ready/", HealthReadyView.as_view(), name="storage-health-ready"),
    path("api/storage/schema/", SpectacularAPIView.as_view(), name="storage-schema"),
    path("api/storage/docs/", SpectacularSwaggerView.as_view(url_name="storage-schema"), name="storage-docs"),
    path("api/v1/", include("payments.urls")),
    path("api/", include("storage.urls")),
]

# Only expose Django Admin when a non-guessable DJANGO_ADMIN_URL is explicitly configured.
if _admin_slug and _admin_slug.lower() not in _BLOCKED_ADMIN_SLUGS:
    urlpatterns.insert(0, path(f"{_admin_slug}/", admin.site.urls))
