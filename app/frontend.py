from django.conf import settings
from django.http import HttpResponse
from django.views.decorators.http import require_safe


@require_safe
def frontend(request):
    index = settings.FRONTEND_DIST / "index.html"
    if not index.is_file():
        return HttpResponse(
            "The frontend is not built. Run: cd frontend && npm install && npm run build",
            content_type="text/plain",
            status=503,
        )
    response = HttpResponse(index.read_bytes())
    response["Cache-Control"] = "no-cache"
    return response
