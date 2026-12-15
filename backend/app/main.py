"""FastAPI application entry point for ClearOps Phase 2 Invoice & Document Processing."""

from __future__ import annotations

import os
import time
import uuid
from typing import Dict, List

from dotenv import load_dotenv
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware

from . import __version__
from .extractor import (
    UpstreamExtractionError,
    extract_invoice_payload,
    is_demo_mode_enabled,
)
from .samples import get_sample_payload, list_sample_summaries
from .schemas import ExtractionResponse, RevalidateRequest, SampleSummary
from .validator import validate_and_route_invoice

load_dotenv()

MAX_UPLOAD_BYTES = 5 * 1024 * 1024  # Strict 5 MB ceiling

ALLOWED_EXTENSIONS: Dict[str, str] = {
    ".pdf": "application/pdf",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
}

ALLOWED_MIME_TYPES = set(ALLOWED_EXTENSIONS.values())


def _parse_cors_origins() -> List[str]:
    raw = os.getenv("CORS_ORIGINS", "*").strip()
    if not raw or raw == "*":
        return ["*"]
    return [origin.strip() for origin in raw.split(",") if origin.strip()]


app = FastAPI(
    title="ClearOps Phase 2 — AI Invoice Extraction & Validation API",
    description=(
        "Enterprise AI Invoice Copilot backend combining Gemini 2.5 Flash multimodal "
        "extraction (+ Groq fallback) with deterministic Python math, Indian GSTIN validation, "
        "and confidence-gated routing."
    ),
    version=__version__,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=_parse_cors_origins(),
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
)


def _verify_file_signature(file_bytes: bytes, resolved_mime: str) -> bool:
    """Validate magic file header bytes so disguised binaries cannot bypass extension checks."""
    if resolved_mime == "application/pdf":
        return file_bytes.startswith(b"%PDF-")
    if resolved_mime == "image/png":
        return file_bytes.startswith(b"\x89PNG\r\n\x1a\n")
    if resolved_mime == "image/jpeg":
        return file_bytes.startswith(b"\xff\xd8\xff")
    if resolved_mime == "image/webp":
        return len(file_bytes) >= 12 and file_bytes[:4] == b"RIFF" and file_bytes[8:12] == b"WEBP"
    return False


def _resolve_upload_mime(filename: str, content_type: str) -> str:
    ext = os.path.splitext((filename or "").lower())[1]
    cleaned_ct = (content_type or "").split(";")[0].strip().lower()
    if cleaned_ct in ALLOWED_MIME_TYPES:
        return cleaned_ct
    if ext in ALLOWED_EXTENSIONS:
        return ALLOWED_EXTENSIONS[ext]
    raise HTTPException(
        status_code=415,
        detail=(
            f"Unsupported file format '{filename}' ({cleaned_ct or 'unknown'}). "
            "Accepted formats: PDF, PNG, JPG/JPEG, WEBP."
        ),
    )


@app.get("/health")
async def health_check() -> Dict[str, object]:
    """Liveness & provider configuration probe for Render / Hugging Face Spaces / Frontend UI."""
    return {
        "status": "ok",
        "service": "clearops-phase2-api",
        "version": __version__,
        "demo_mode": is_demo_mode_enabled(),
        "providers_configured": {
            "gemini": bool(os.getenv("GEMINI_API_KEY", "").strip()),
            "groq": bool(os.getenv("GROQ_API_KEY", "").strip()),
        },
        "max_upload_bytes": MAX_UPLOAD_BYTES,
    }


@app.get("/api/v1/samples", response_model=List[SampleSummary])
async def get_samples() -> List[SampleSummary]:
    """List the 3 built-in realistic messy invoice samples for one-click workbench testing."""
    return list_sample_summaries()


@app.post("/api/v1/samples/{sample_id}", response_model=ExtractionResponse)
@app.get("/api/v1/samples/{sample_id}", response_model=ExtractionResponse)
async def evaluate_sample_invoice(sample_id: str) -> ExtractionResponse:
    """Run the live deterministic validator & confidence router on a sample invoice scenario."""
    t0 = time.perf_counter()
    try:
        summary, raw_payload = get_sample_payload(sample_id)
    except KeyError as exc:
        raise HTTPException(
            status_code=404,
            detail=f"Sample '{sample_id}' not found. Valid IDs: sample_clean_gst, sample_math_mismatch, sample_missing_gstin.",
        ) from exc

    confidences, overall_conf, flags, decision, reason = validate_and_route_invoice(
        raw_payload.invoice,
        raw_payload.field_confidences,
    )
    elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 2)

    return ExtractionResponse(
        document_id=f"doc_{uuid.uuid4().hex[:10]}",
        filename=f"{summary.id}.pdf",
        mime_type="application/pdf",
        provider_used="sample-fixture + deterministic-validator",
        demo_mode=True,
        invoice=raw_payload.invoice,
        field_confidences=confidences,
        overall_confidence=overall_conf,
        validation_flags=flags,
        routing_decision=decision,
        routing_reason=reason,
        processing_time_ms=elapsed_ms,
    )


@app.post("/api/v1/validate", response_model=ExtractionResponse)
async def revalidate_edited_invoice(req: RevalidateRequest) -> ExtractionResponse:
    """Re-run pure-Python deterministic financial checks after human reviewer edits."""
    t0 = time.perf_counter()
    confidences, overall_conf, flags, decision, reason = validate_and_route_invoice(
        req.invoice,
        req.field_confidences,
    )
    elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 2)
    return ExtractionResponse(
        document_id=req.document_id or f"doc_{uuid.uuid4().hex[:10]}",
        filename=req.filename,
        mime_type=req.mime_type,
        provider_used="human-edit + deterministic-validator",
        demo_mode=False,
        invoice=req.invoice,
        field_confidences=confidences,
        overall_confidence=overall_conf,
        validation_flags=flags,
        routing_decision=decision,
        routing_reason=reason,
        processing_time_ms=elapsed_ms,
    )


@app.post("/api/v1/extract", response_model=ExtractionResponse)
async def extract_invoice(
    file: UploadFile = File(..., description="Invoice PDF, PNG, JPG, or WEBP (max 5 MB)"),
    provider: str = Form(default="auto", description="auto | gemini | groq | demo"),
) -> ExtractionResponse:
    """Extract structured invoice JSON from an uploaded file and run deterministic validation."""
    t0 = time.perf_counter()

    filename = file.filename or "uploaded_invoice"
    resolved_mime = _resolve_upload_mime(filename, file.content_type or "")

    file_bytes = await file.read(MAX_UPLOAD_BYTES + 1)
    if not file_bytes:
        raise HTTPException(status_code=400, detail="Uploaded file is empty (0 bytes).")
    if len(file_bytes) > MAX_UPLOAD_BYTES:
        raise HTTPException(
            status_code=413,
            detail="File exceeds maximum allowed upload size of 5 MB.",
        )
    if not _verify_file_signature(file_bytes, resolved_mime):
        raise HTTPException(
            status_code=422,
            detail=f"File binary signature does not match declared MIME type '{resolved_mime}'.",
        )

    normalized_provider = (provider or "auto").strip().lower()
    if normalized_provider not in ("auto", "gemini", "groq", "demo"):
        raise HTTPException(
            status_code=400,
            detail="Invalid provider selection. Choose one of: auto, gemini, groq, demo.",
        )

    try:
        raw_payload, provider_used, used_demo = await extract_invoice_payload(
            filename=filename,
            file_bytes=file_bytes,
            mime_type=resolved_mime,
            preferred_provider=normalized_provider,
        )
    except UpstreamExtractionError as err:
        raise HTTPException(status_code=err.status_code, detail=err.message) from err

    confidences, overall_conf, flags, decision, reason = validate_and_route_invoice(
        raw_payload.invoice,
        raw_payload.field_confidences,
    )
    elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 2)

    return ExtractionResponse(
        document_id=f"doc_{uuid.uuid4().hex[:10]}",
        filename=filename,
        mime_type=resolved_mime,
        provider_used=provider_used,
        demo_mode=used_demo,
        invoice=raw_payload.invoice,
        field_confidences=confidences,
        overall_confidence=overall_conf,
        validation_flags=flags,
        routing_decision=decision,
        routing_reason=reason,
        processing_time_ms=elapsed_ms,
    )
