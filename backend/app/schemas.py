"""Strict Pydantic v2 schemas for ClearOps Phase 2 Invoice Extraction & Routing."""

from __future__ import annotations

from typing import Dict, List, Literal, Optional
from pydantic import BaseModel, ConfigDict, Field, field_validator


SeverityType = Literal["ERROR", "WARNING"]
RoutingDecision = Literal["AUTO_APPROVE", "NEEDS_REVIEW", "REJECTED"]

KEY_CONFIDENCE_FIELDS = (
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


class LineItem(BaseModel):
    """Single invoice line item."""

    model_config = ConfigDict(extra="ignore", str_strip_whitespace=True)

    description: str = Field(default="Unspecified Item", min_length=1)
    quantity: float = Field(default=1.0)
    unit_price: float = Field(default=0.0)
    amount: float = Field(default=0.0)


class InvoiceData(BaseModel):
    """Canonical structured invoice fields extracted from PDF or raster image."""

    model_config = ConfigDict(extra="ignore", str_strip_whitespace=True)

    vendor_name: Optional[str] = Field(default=None, description="Legal or trade name of issuing vendor")
    vendor_tax_id: Optional[str] = Field(
        default=None,
        description="15-char Indian GSTIN, EU VAT ID, or US EIN",
    )
    invoice_number: Optional[str] = Field(default=None, description="Printed invoice serial number")
    invoice_date: Optional[str] = Field(default=None, description="ISO YYYY-MM-DD or printed invoice date")
    due_date: Optional[str] = Field(default=None, description="ISO YYYY-MM-DD payment due date if present")
    currency: str = Field(default="INR", description="3-letter ISO-4217 currency code (INR, USD, EUR, GBP)")
    line_items: List[LineItem] = Field(default_factory=list)
    subtotal: Optional[float] = Field(default=None, description="Pre-tax subtotal amount")
    tax_amount: Optional[float] = Field(default=None, description="Total tax amount (CGST+SGST, IGST, or VAT)")
    total_amount: Optional[float] = Field(default=None, description="Final payable grand total")

    @field_validator("currency", mode="before")
    @classmethod
    def normalize_currency(cls, value: Optional[str]) -> str:
        if not value or not str(value).strip():
            return "INR"
        cleaned = str(value).strip().upper()
        symbol_map = {
            "₹": "INR",
            "RS": "INR",
            "RS.": "INR",
            "$": "USD",
            "US$": "USD",
            "€": "EUR",
            "£": "GBP",
        }
        return symbol_map.get(cleaned, cleaned[:3])

    @field_validator("vendor_name", "vendor_tax_id", "invoice_number", "invoice_date", "due_date", mode="before")
    @classmethod
    def empty_string_to_none(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = str(value).strip()
        return cleaned if cleaned else None


class ValidationFlag(BaseModel):
    """Deterministic validation alert emitted by pure-Python business rules."""

    model_config = ConfigDict(extra="ignore")

    code: str = Field(..., description="Machine-readable rule identifier")
    field: Optional[str] = Field(default=None, description="Target schema field if applicable")
    severity: SeverityType = Field(..., description="ERROR blocks AUTO_APPROVE; WARNING informs reviewer")
    message: str = Field(..., description="Human-readable operational explanation")
    expected: Optional[str] = Field(default=None, description="Deterministically computed expected value")
    actual: Optional[str] = Field(default=None, description="Printed / extracted value found on document")


class RawLLMExtractionPayload(BaseModel):
    """Intermediate envelope parsed from Gemini / Groq structured JSON output."""

    model_config = ConfigDict(extra="ignore")

    invoice: InvoiceData
    field_confidences: Dict[str, float] = Field(default_factory=dict)
    extraction_notes: Optional[str] = Field(default=None)

    @field_validator("field_confidences", mode="before")
    @classmethod
    def clamp_confidences(cls, value: object) -> Dict[str, float]:
        if not isinstance(value, dict):
            return {}
        normalized: Dict[str, float] = {}
        for k, v in value.items():
            try:
                num = float(v)
                normalized[str(k)] = round(max(0.0, min(1.0, num)), 3)
            except (TypeError, ValueError):
                continue
        return normalized


class RevalidateRequest(BaseModel):
    """Payload for re-running deterministic validation after human reviewer edits."""

    model_config = ConfigDict(extra="ignore")

    document_id: str = Field(default="doc_manual_edit")
    filename: str = Field(default="edited_invoice.pdf")
    mime_type: str = Field(default="application/pdf")
    invoice: InvoiceData
    field_confidences: Dict[str, float] = Field(default_factory=dict)


class ExtractionResponse(BaseModel):
    """Complete API response returned by /api/v1/extract, /api/v1/samples/{id}, and /api/v1/validate."""

    model_config = ConfigDict(extra="ignore")

    document_id: str
    filename: str
    mime_type: str
    provider_used: str
    demo_mode: bool = False
    invoice: InvoiceData
    field_confidences: Dict[str, float]
    overall_confidence: float = Field(..., ge=0.0, le=1.0)
    validation_flags: List[ValidationFlag] = Field(default_factory=list)
    routing_decision: RoutingDecision
    routing_reason: str
    processing_time_ms: float = Field(..., ge=0.0)


class SampleSummary(BaseModel):
    """Metadata descriptor for one-click sample invoice scenarios."""

    id: str
    title: str
    subtitle: str
    expected_route: RoutingDecision
    scenario_tag: str
    document_preview_lines: List[str]
