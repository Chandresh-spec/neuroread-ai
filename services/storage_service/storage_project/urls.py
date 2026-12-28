from django.contrib import admin
from django.urls import include, path
from drf_spectacular.views import SpectacularAPIView, SpectacularSwaggerView
from storage.views.health_views import HealthLiveView, HealthReadyView

urlpatterns = [
    path("admin/", admin.site.urls),
    path("health/live/", HealthLiveView.as_view(), name="storage-health-live"),
    path("health/ready/", HealthReadyView.as_view(), name="storage-health-ready"),
    path("api/storage/schema/", SpectacularAPIView.as_view(), name="storage-schema"),
    path("api/storage/docs/", SpectacularSwaggerView.as_view(url_name="storage-schema"), name="storage-docs"),
    path("api/v1/", include("payments.urls")),
    path("api/", include("storage.urls")),
]
