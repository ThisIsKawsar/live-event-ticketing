from django.urls import include, path, re_path
from rest_framework_simplejwt.views import TokenObtainPairView
from app.frontend import frontend
from app.views import HoldView, PaymentWebhookView


urlpatterns = [
    path("api/token/", TokenObtainPairView.as_view(), name="token_obtain_pair"),
    path("api/", include("app.urls")),
    re_path(r"^holds/?$", HoldView.as_view(), name="holds-root"),
    re_path(
        r"^webhooks/payment/?$",
        PaymentWebhookView.as_view(),
        name="payment-webhook-root",
    ),
    re_path(r"^(?!api/|ws/|assets/).*$", frontend, name="frontend"),
]
