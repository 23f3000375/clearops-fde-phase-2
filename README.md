# ClearOps Phase 2 — Rapid Prototyping: AI Invoice Extraction & Deterministic Validation App

[![FDE Phase](https://img.shields.io/badge/FDE_Track-Phase_2_Rapid_Prototype_Complete-2D5A4C?style=flat-square)](https://github.com/23f3000375/clearops-fde)
[![Live Workbench](https://img.shields.io/badge/GitHub_Pages-Live_Phase_2_Workbench-235E45?style=flat-square)](https://23f3000375.github.io/clearops-fde-phase-2/)
[![Phase 1 Discovery](https://img.shields.io/badge/Phase_1_Repo-Customer_Discovery_Specs-39546B?style=flat-square)](https://github.com/23f3000375/clearops-fde)
[![Pytest](https://img.shields.io/badge/Pytest-10%2F10_Passing-2D5A4C?style=flat-square)](backend/tests/test_phase2.py)
[![Benchmark](https://img.shields.io/badge/Routing_Benchmark-24%2F24_(100%25)-8C5E1A?style=flat-square)](backend/scripts/run_benchmark.py)
[![License: MIT](https://img.shields.io/badge/License-MIT-4D5954?style=flat-square)](LICENSE)

> **Enterprise AI Forward Deployed Engineering (FDE) — Phase 2 of 7**
>
> - **Live Phase 2 Invoice Copilot App (GitHub Pages):** [**`https://23f3000375.github.io/clearops-fde-phase-2/`**](https://23f3000375.github.io/clearops-fde-phase-2/)
> - **Phase 1 Customer Discovery Repository & Portal:** [**`github.com/23f3000375/clearops-fde`**](https://github.com/23f3000375/clearops-fde) · [**`23f3000375.github.io/clearops-fde`**](https://23f3000375.github.io/clearops-fde/)

![ClearOps Phase 2 Deterministic Routing & Confidence Benchmark](docs/assets/phase2_validation_benchmark.png)

---

## 1. Executive Summary

**ClearOps Phase 2** implements the core **AI Invoice & Document Processing Application** specified during Phase 1 Customer Discovery. Built for small businesses, agencies, and startups handling messy Indian GST and multi-currency supplier bills, it enforces strict architectural separation between **probabilistic multimodal extraction** and **zero-trust pure-Python financial validation**:

1. **Multimodal Extraction + Graceful Failover (`backend/app/extractor.py`)**
   - Primary VLM: **Google Gemini (`gemini-2.5-flash`)** extracts structured fields and per-field confidence scores `[0.0–1.0]` directly from raw `PDF`, `PNG`, `JPG`, and `WEBP` bytes using `responseMimeType="application/json"` and untrusted-document prompt-injection isolation.
   - Failover & Text-Mode: Automatic fallback to **Groq (`llama-3.3-70b-versatile` via `pypdf` text extraction / Llama-4-Scout vision)** on rate limits (`HTTP 429`) or timeouts.
   - Zero-Key **`DEMO_MODE=true`**: Out-of-the-box deterministic local parser + realistic messy fixtures so anyone can test file uploads, validation rules, and routing before configuring API keys.

2. **Deterministic Financial & Tax-ID Validation (`backend/app/validator.py`)**
   - **Never trusts LLM arithmetic**: Pure Python recomputes `quantity × unit_price == line.amount`, `sum(line_items) == subtotal`, and `subtotal + tax_amount == total_amount` within a strict `±0.05` rounding tolerance.
   - **15-Character Indian GSTIN Gate**: Validates `INR` invoices against official state-code + PAN + entity + check-digit regex (`^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$`) **plus** modulo-36 check-character verification, flagging missing GSTINs whenever tax is charged (protecting `GSTR-2B` Input Tax Credit).
   - **Interactive Reviewer Correction (`POST /api/v1/validate`)**: Reviewers can edit extracted fields live in the split-pane UI and re-run deterministic checks in `< 5 ms`.

3. **Split-Pane Reviewer Workbench (`frontend/` & root `index.html`)**
   - Soft, eye-soothing warm linen (`#F5F4EE`) and forest-sage (`#2D5A4C`) operational UI matching Phase 1.
   - Drag-and-drop invoice upload (`<= 5 MB`), 3 one-click messy sample invoices + blank/reject gate test, configurable **Backend API URL** (defaults to `http://localhost:8000` with seamless client-side fallback on GitHub Pages), per-field confidence badges, expected-vs-actual validation error diffs, and **Copy CSV / Download JSON** exports.

---

## 2. Architecture & Deterministic Routing Flow

```mermaid
flowchart LR
    U["Split-Pane Frontend (Drag & Drop PDF/PNG/JPG/WEBP or 1-Click Sample)"] --> G["FastAPI Intake Guard (Magic-Byte Signature + <= 5 MB Cap)"]
    G --> E["Multimodal Extractor (Gemini 2.5 Flash -> Groq Failover -> DEMO_MODE)"]
    E --> P["Strict Pydantic v2 Schema (InvoiceData + Clamped Field Confidences)"]
    P --> V["Pure-Python Validator (Line Math, Subtotal+Tax=Total ±0.05, 15-Char GSTIN + Mod-36)"]
    V --> R{"Deterministic Router"}
    R -->|"Missing vendor_name AND total_amount"| REJ["REJECTED"]
    R -->|"Any ERROR Flag OR overall_confidence < 0.75"| REV["NEEDS_REVIEW"]
    R -->|"0 ERROR Flags AND overall_confidence >= 0.85"| APP["AUTO_APPROVE"]
```

### Deterministic Rule & Routing Matrix

| Validation Rule Code | Severity | Exact Trigger Condition | Routing Impact |
| :--- | :---: | :--- | :--- |
| `UNREADABLE_DOCUMENT` | `ERROR` | Missing **both** `vendor_name` AND `total_amount` | Immediate **`REJECTED`** |
| `LINE_ITEM_MATH_MISMATCH` | `ERROR` | `abs(quantity * unit_price - amount) > 0.05` on any line item | Forces **`NEEDS_REVIEW`** |
| `SUBTOTAL_MISMATCH` | `ERROR` | `abs(sum(line_items) - subtotal) > 0.05` | Forces **`NEEDS_REVIEW`** |
| `TOTAL_MATH_MISMATCH` | `ERROR` | `abs((subtotal + tax_amount) - total_amount) > 0.05` | Forces **`NEEDS_REVIEW`** |
| `MISSING_GSTIN` | `ERROR` / `WARNING` | `currency == "INR"` and `vendor_tax_id` missing (`ERROR` if `tax_amount > 0`) | Forces **`NEEDS_REVIEW`** when tax > 0 |
| `MALFORMED_GSTIN` | `ERROR` | `currency == "INR"` and `vendor_tax_id` fails 15-char GSTIN regex | Forces **`NEEDS_REVIEW`** |
| `GSTIN_CHECKSUM_WARNING` | `WARNING` | Matches 15-char regex but fails modulo-36 check digit (OCR typo guard) | Surfaces warning to reviewer |
| `LOW_OVERALL_CONFIDENCE` | `WARNING` | Weighted `overall_confidence < 0.75` | Forces **`NEEDS_REVIEW`** |
| **Clean High-Confidence Pass** | `PASS` | **Zero `ERROR` flags** AND **`overall_confidence >= 0.85`** | Routes to **`AUTO_APPROVE`** |

---

## 3. Repository Structure

```text
clearops-fde-phase-2/
├── README.md                                  # Architecture, API spec, local setup & free-tier deploy guide
├── index.html                                 # Root GitHub Pages entry point for Phase 2 Workbench
├── frontend/
│   ├── index.html                             # Modular split-pane Invoice Extraction & Validation UI
│   ├── styles.css                             # Soft muted linen & forest-sage operational stylesheet
│   └── app.js                                 # API client, editable field re-validator & CSV/JSON exporter
├── backend/
│   ├── app/
│   │   ├── __init__.py
│   │   ├── main.py                            # FastAPI app: CORS, /health, /api/v1/extract, /samples, /validate
│   │   ├── schemas.py                         # Strict Pydantic v2 models (InvoiceData, ExtractionResponse)
│   │   ├── extractor.py                       # Gemini 2.5 Flash VLM + Groq fallback + safe JSON parser
│   │   ├── validator.py                       # Pure-Python math (±0.05), GSTIN regex/mod-36 & routing engine
│   │   └── samples.py                         # 3 realistic messy sample invoices
│   ├── scripts/
│   │   └── run_benchmark.py                   # 24-case deterministic routing benchmark & chart generator
│   ├── tests/
│   │   └── test_phase2.py                     # 10 automated unit & API integration tests
│   ├── requirements.txt
│   ├── .env.example
│   └── Dockerfile                             # Non-root UID 1000 image for Render & Hugging Face Spaces
├── sample_invoices/                           # 3 real uploadable PDF test bills
│   ├── 01_apex_clean_gst_invoice.pdf
│   ├── 02_pixelforge_math_mismatch.pdf
│   └── 03_srisai_missing_gstin_scan.pdf
└── docs/
    └── assets/
        └── phase2_validation_benchmark.png    # Measured 24-bill routing & confidence scatter plot
```

---

## 4. API Reference (`FastAPI`)

| Method & Endpoint | Description | Status Codes |
| :--- | :--- | :--- |
| `GET /health` | Service liveness, configured provider flags (`gemini`, `groq`), `demo_mode`, and 5 MB upload cap | `200 OK` |
| `GET /api/v1/samples` | Returns metadata & preview lines for the 3 built-in messy sample scenarios | `200 OK` |
| `POST /api/v1/samples/{sample_id}` | Runs live `validator.py` on `sample_clean_gst`, `sample_math_mismatch`, or `sample_missing_gstin` | `200 OK`, `404` |
| `POST /api/v1/extract` | Multipart upload (`file` + `provider=auto\|gemini\|groq\|demo`); validates magic bytes & `<= 5 MB` | `200 OK`, `400`, `413`, `415`, `422`, `429`, `502` |
| `POST /api/v1/validate` | Re-evaluates edited `InvoiceData` JSON after human reviewer fixes a math/tax field | `200 OK`, `422` |

---

## 5. Quickstart: Run Locally in 60 Seconds

### 1. Start the FastAPI Backend (`http://localhost:8000`)

```bash
cd backend
python -m venv .venv
# Windows PowerShell: .\.venv\Scripts\Activate.ps1
# macOS / Linux:      source .venv/bin/activate

pip install -r requirements.txt
cp .env.example .env
# Optional: set GEMINI_API_KEY and/or GROQ_API_KEY in .env
# Out of the box, DEMO_MODE=true lets you test every endpoint without API keys!

uvicorn app.main:app --reload --port 8000
```

- Interactive OpenAPI Docs: `http://localhost:8000/docs`

### 2. Run Automated Tests & 24-Bill Benchmark

```bash
cd backend
pytest -v
python scripts/run_benchmark.py
```

### 3. Open the Split-Pane Frontend Workbench

Open `frontend/index.html` directly in your browser, or run a local static server from the repo root:

```bash
python -m http.server 3000
# Open http://localhost:3000/frontend/
```

Try dragging any of the 3 PDFs from `sample_invoices/` into the upload zone, or click **2. Math-Mismatch Bill**, change `Subtotal` to `62500.00` and `Grand Total` to `74200.00`, and click **Re-Run Validator** to watch `NEEDS_REVIEW` flip live to `AUTO_APPROVE`.

---

## 6. Free-Tier Cloud Deployment Guide

### Backend: Hugging Face Spaces (Docker) or Render Free Web Service

1. **Hugging Face Spaces (Zero-Sleep Free Tier)**:
   - Create a new Docker Space (`Blank`), upload the `backend/` folder contents (`Dockerfile` uses non-root `uid 1000` and exposes port `7860`), and set Secrets:
     - `GEMINI_API_KEY` (Google AI Studio free tier)
     - `GROQ_API_KEY` (optional Groq Cloud failover key)
     - `DEMO_MODE=true`
     - `CORS_ORIGINS=*`
2. **Render Free Web Service**:
   - Connect `23f3000375/clearops-fde-phase-2`, set **Root Directory** to `backend`, **Runtime** to `Docker`, and add `GEMINI_API_KEY`, `GROQ_API_KEY`, and `DEMO_MODE=true`.

### Frontend: GitHub Pages or Vercel

- Enabled automatically from `main` (`/ (root)`): [**`https://23f3000375.github.io/clearops-fde-phase-2/`**](https://23f3000375.github.io/clearops-fde-phase-2/) (also accessible at `/frontend/`).
- Paste your deployed Render or Hugging Face Space URL into the **Backend API** bar at the top of the UI and click **Check `/health`** to connect live cloud multimodal OCR.

---

## 7. 7-Phase FDE Program Tracker

- [x] **Phase 1 (Week 1):** Customer Discovery & Operational Spec — [`23f3000375/clearops-fde`](https://github.com/23f3000375/clearops-fde)
- [x] **Phase 2 (Week 2):** Rapid Prototyping — AI Invoice Extraction & Deterministic Validator *(This Repository)*
- [ ] **Phase 3 (Week 3):** Role-Scoped Expense & Procurement Policy RAG (`pgvector` + Clause Grounding)
- [ ] **Phase 4 (Week 4):** Stateful `LangGraph` HITL Approval Gates & Multi-Role RBAC
- [ ] **Phase 5 (Week 5):** 100-Doc Golden Evaluation Suite, Red-Teaming & `Langfuse` Telemetry
- [ ] **Phase 6 (Week 6):** Next.js Production Workbench & Zoho / Tally / QuickBooks Exports
- [ ] **Phase 7 (Week 7):** Production Hardening, CI/CD Regression Gate & Full Cloud Deployment

---

## License

Released under the [MIT License](LICENSE).
