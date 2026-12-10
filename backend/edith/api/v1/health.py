"""
Health and readiness probes for EDITH backend.
"""

from __future__ import annotations
from typing import Dict, Any
from fastapi import APIRouter
from edith.config import settings
from edith.providers.hardware import HardwareProfiler
from edith.providers.manager import model_manager, internet_available

router = APIRouter(prefix="/health", tags=["Health"])


@router.get("", response_model=Dict[str, Any])
async def health_check() -> Dict[str, Any]:
    """Basic health check probe for Tauri sidecar and frontend."""
    hardware = HardwareProfiler.detect_capabilities()
    local_model = await model_manager.resolve_local_model()
    if model_manager._manual_override:
        active = model_manager.active_model_name
    else:
        active = local_model or model_manager.active_model_name
    return {
        "status": "healthy",
        "name": settings.name,
        "version": settings.version,
        "environment": settings.environment,
        "hardware": hardware,
        "models": {
            "primary_provider": settings.models.primary_provider,
            "active_model": active,
            "routing_model": local_model or settings.models.local.routing_model,
            "complex_model": settings.models.local.complex_model,
            "routing_mode": model_manager.routing_mode,
            "local_engine": local_model is not None,
            "internet": await internet_available(),
        },
    }

