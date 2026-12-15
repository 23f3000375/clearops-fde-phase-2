"""Automated unit & API integration tests for ClearOps Phase 2."""

from __future__ import annotations

import io
import os
from fastapi.testclient import TestClient
from pypdf import PdfWriter

from app.extractor import safe_parse_llm_json
from app.main import app
from app.samples import CLEAN_VENDOR_GSTIN
from app.schemas import InvoiceData, LineItem
from app.validator import validate_and_route_invoice, verify_gstin_modulo36_checksum

client = TestClient(app)


def _make_minimal_pdf() -> bytes:
    writer = PdfWriter()
    writer.add_blank_page(width=300, height=300)
    buf = io.BytesIO()
    writer.write(buf)
    return buf.getvalue()


def test_health_endpoint() -> None:
    res = client.get("/health")
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "ok"
    assert body["max_upload_bytes"] == 5 * 1024 * 1024


def test_three_sample_scenarios() -> None:
    samples_res = client.get("/api/v1/samples")
    assert samples_res.status_code == 200
    items = samples_res.json()
    assert len(items) == 3

    r1 = client.post("/api/v1/samples/sample_clean_gst")
    assert r1.status_code == 200
    d1 = r1.json()
    assert d1["routing_decision"] == "AUTO_APPROVE"
    assert d1["overall_confidence"] >= 0.85
    assert all(f["severity"] != "ERROR" for f in d1["validation_flags"])

    r2 = client.post("/api/v1/samples/sample_math_mismatch")
    assert r2.status_code == 200
    d2 = r2.json()
    assert d2["routing_decision"] == "NEEDS_REVIEW"
    codes2 = {f["code"] for f in d2["validation_flags"]}
    assert "SUBTOTAL_MISMATCH" in codes2
    assert "TOTAL_MATH_MISMATCH" in codes2

    r3 = client.post("/api/v1/samples/sample_missing_gstin")
    assert r3.status_code == 200
    d3 = r3.json()
    assert d3["routing_decision"] == "NEEDS_REVIEW"
    assert d3["overall_confidence"] < 0.75
    codes3 = {f["code"] for f in d3["validation_flags"]}
    assert "MISSING_GSTIN" in codes3


def test_unknown_sample_returns_404() -> None:
    res = client.post("/api/v1/samples/non_existent_id")
    assert res.status_code == 404


def test_rejected_when_vendor_and_total_missing() -> None:
    inv = InvoiceData(vendor_name=None, total_amount=None, currency="INR")
    _, _, flags, decision, _ = validate_and_route_invoice(inv, {"vendor_name": 0.1, "total_amount": 0.0})
    assert decision == "REJECTED"
    assert any(f.code == "UNREADABLE_DOCUMENT" for f in flags)


def test_line_item_multiplication_mismatch() -> None:
    inv = InvoiceData(
        vendor_name="Studio X",
        vendor_tax_id=CLEAN_VENDOR_GSTIN,
        invoice_number="SX-10",
        invoice_date="2026-12-10",
        due_date="2026-12-25",
        currency="INR",
        line_items=[LineItem(description="Design Sprint", quantity=3.0, unit_price=10000.0, amount=35000.0)],
        subtotal=35000.0,
        tax_amount=6300.0,
        total_amount=41300.0,
    )
    _, _, flags, decision, _ = validate_and_route_invoice(inv, {})
    assert decision == "NEEDS_REVIEW"
    assert any(f.code == "LINE_ITEM_MATH_MISMATCH" for f in flags)


def test_rounding_tolerance_and_gstin_validation() -> None:
    assert verify_gstin_modulo36_checksum(CLEAN_VENDOR_GSTIN) is True

    inv_ok = InvoiceData(
        vendor_name="Tolerance Vendor Pvt Ltd",
        vendor_tax_id=CLEAN_VENDOR_GSTIN,
        invoice_number="TV-01",
        invoice_date="2026-12-10",
        due_date="2026-12-30",
        currency="INR",
        line_items=[LineItem(description="Consulting", quantity=1, unit_price=1000.00, amount=1000.00)],
        subtotal=1000.03,
        tax_amount=180.00,
        total_amount=1180.00,
    )
    _, overall, flags, decision, _ = validate_and_route_invoice(
        inv_ok,
        {
            k: 0.95
            for k in (
                "vendor_name",
                "vendor_tax_id",
                "invoice_number",
                "invoice_date",
                "due_date",
                "currency",
                "line_items",
                "subtotal",
                "tax_amount",
                "total_amount",
            )
        },
    )
    assert overall >= 0.85
    assert decision == "AUTO_APPROVE"
    assert not [f for f in flags if f.severity == "ERROR"]

    inv_bad_gst = inv_ok.model_copy(update={"vendor_tax_id": "INVALIDGST123"})
    _, _, flags_bad, decision_bad, _ = validate_and_route_invoice(inv_bad_gst, {})
    assert decision_bad == "NEEDS_REVIEW"
    assert any(f.code == "MALFORMED_GSTIN" for f in flags_bad)


def test_human_edit_revalidate_flips_needs_review_to_auto_approve() -> None:
    # Start from math-mismatch sample
    mismatch = client.post("/api/v1/samples/sample_math_mismatch").json()
    assert mismatch["routing_decision"] == "NEEDS_REVIEW"

    # Human reviewer corrects subtotal (62500.0) and total_amount (62500 + 11700 = 74200.0)
    edited_inv = mismatch["invoice"]
    edited_inv["subtotal"] = 62500.00
    edited_inv["total_amount"] = 74200.00

    reval = client.post(
        "/api/v1/validate",
        json={
            "document_id": mismatch["document_id"],
            "filename": mismatch["filename"],
            "mime_type": "application/pdf",
            "invoice": edited_inv,
            "field_confidences": mismatch["field_confidences"],
        },
    )
    assert reval.status_code == 200
    fixed = reval.json()
    assert fixed["routing_decision"] == "AUTO_APPROVE"
    assert not [f for f in fixed["validation_flags"] if f["severity"] == "ERROR"]


def test_malformed_llm_json_never_crashes() -> None:
    garbage = "```json\n{bad json: [unclosed\n```"
    parsed = safe_parse_llm_json(garbage)
    assert parsed.invoice.vendor_name is None
    assert parsed.invoice.total_amount is None


def test_disguised_binary_signature_rejected_with_422() -> None:
    fake_pdf = client.post(
        "/api/v1/extract",
        files={"file": ("fake.pdf", b"NOT_A_REAL_PDF_HEADER", "application/pdf")},
    )
    assert fake_pdf.status_code == 422


def test_upload_guards_and_real_sample_pdfs() -> None:
    bad_type = client.post(
        "/api/v1/extract",
        files={"file": ("virus.exe", b"MZ\x90\x00", "application/octet-stream")},
    )
    assert bad_type.status_code == 415

    oversized = b"%PDF-1.4\n" + (b"0" * (5 * 1024 * 1024 + 10))
    too_big = client.post(
        "/api/v1/extract",
        files={"file": ("huge.pdf", oversized, "application/pdf")},
    )
    assert too_big.status_code == 413

    valid_pdf = _make_minimal_pdf()
    rej_res = client.post(
        "/api/v1/extract",
        files={"file": ("blank_reject_scan.pdf", valid_pdf, "application/pdf")},
        data={"provider": "demo"},
    )
    assert rej_res.status_code == 200
    assert rej_res.json()["routing_decision"] == "REJECTED"

    sample_pdf_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "sample_invoices"))
    if os.path.isdir(sample_pdf_dir):
        for fname in sorted(os.listdir(sample_pdf_dir)):
            if fname.endswith(".pdf"):
                with open(os.path.join(sample_pdf_dir, fname), "rb") as fh:
                    resp = client.post(
                        "/api/v1/extract",
                        files={"file": (fname, fh.read(), "application/pdf")},
                        data={"provider": "demo"},
                    )
                assert resp.status_code == 200
