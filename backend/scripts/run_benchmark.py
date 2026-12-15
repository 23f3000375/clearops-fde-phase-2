"""Run a 24-case deterministic validation & routing benchmark on ClearOps Phase 2
and plot real measured confidence vs. routing gate performance (220 DPI).
"""

from __future__ import annotations

import os
import sys
import time
from typing import Dict, List, Tuple

import matplotlib.pyplot as plt
import numpy as np

BACKEND_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
REPO_DIR = os.path.abspath(os.path.join(BACKEND_DIR, ".."))
sys.path.insert(0, BACKEND_DIR)

from app.samples import CLEAN_VENDOR_GSTIN, MISMATCH_VENDOR_GSTIN  # noqa: E402
from app.schemas import InvoiceData, LineItem  # noqa: E402
from app.validator import validate_and_route_invoice  # noqa: E402


def build_benchmark_suite() -> List[Tuple[str, str, InvoiceData, Dict[str, float], str]]:
    """Return 24 labeled invoice cases: (case_id, category, invoice, confs, expected_route)."""
    high_conf = {
        "vendor_name": 0.98, "vendor_tax_id": 0.97, "invoice_number": 0.98,
        "invoice_date": 0.96, "due_date": 0.95, "currency": 0.99,
        "line_items": 0.95, "subtotal": 0.97, "tax_amount": 0.96, "total_amount": 0.98,
    }
    cases: List[Tuple[str, str, InvoiceData, Dict[str, float], str]] = []

    # Category A: 8 Clean GST & Multi-Currency Invoices -> AUTO_APPROVE
    for i, (amt, cur, gst) in enumerate([
        (50000.0, "INR", CLEAN_VENDOR_GSTIN),
        (85000.0, "INR", CLEAN_VENDOR_GSTIN),
        (12000.0, "INR", MISMATCH_VENDOR_GSTIN),
        (400.0, "USD", "EIN-94-3829102"),
        (1250.0, "USD", "EIN-88-1029384"),
        (780.0, "EUR", "DE298374651"),
        (29999.98, "INR", CLEAN_VENDOR_GSTIN),
        (640.0, "GBP", "GB991827364"),
    ], start=1):
        tax = round(amt * 0.18, 2) if cur == "INR" else 0.0
        inv = InvoiceData(
            vendor_name=f"Verified Supplier {i} Ltd",
            vendor_tax_id=gst,
            invoice_number=f"CLEAN-26-{100 + i}",
            invoice_date="2026-12-05",
            due_date="2027-01-04",
            currency=cur,
            line_items=[LineItem(description="Cloud / Ops Retainer", quantity=1.0, unit_price=amt, amount=amt)],
            subtotal=amt,
            tax_amount=tax,
            total_amount=round(amt + tax, 2),
        )
        c = {k: round(v - (i % 3) * 0.02, 3) for k, v in high_conf.items()}
        cases.append((f"C-{i:02d}", "Clean Invoices", inv, c, "AUTO_APPROVE"))

    # Category B: 6 Arithmetic Mismatch Invoices -> NEEDS_REVIEW
    for i, (line_amt, sub_amt, tax_amt, tot_amt) in enumerate([
        (40000.0, 42000.0, 7560.0, 49560.0),   # Subtotal overstated
        (25000.0, 25000.0, 4500.0, 31500.0),   # Total overstated
        (15000.0, 15000.0, 2700.0, 17700.25),  # > 0.05 rounding breach
        (10000.0, 9500.0, 1710.0, 11210.0),    # Subtotal understated
        (30000.0, 30000.0, 5400.0, 35000.0),   # Missing Rs 400 in total
        (18000.0, 18500.0, 3330.0, 22400.0),   # Both subtotal & total wrong
    ], start=1):
        inv = InvoiceData(
            vendor_name=f"Agency Production {i} LLP",
            vendor_tax_id=MISMATCH_VENDOR_GSTIN,
            invoice_number=f"MATH-26-{200 + i}",
            invoice_date="2026-12-08",
            due_date="2026-12-28",
            currency="INR",
            line_items=[LineItem(description="Deliverable Milestone", quantity=1.0, unit_price=line_amt, amount=line_amt)],
            subtotal=sub_amt,
            tax_amount=tax_amt,
            total_amount=tot_amt,
        )
        cases.append((f"M-{i:02d}", "Math Mismatch", inv, dict(high_conf), "NEEDS_REVIEW"))

    # Category C: 6 Missing/Malformed GSTIN & Blurred Low-Confidence Scans -> NEEDS_REVIEW
    for i, (bad_gst, conf_level) in enumerate([
        (None, 0.66),
        ("29INVALIDGST", 0.91),
        ("99BADFORMAT1234", 0.89),
        (CLEAN_VENDOR_GSTIN, 0.62),
        (None, 0.58),
        (CLEAN_VENDOR_GSTIN, 0.71),
    ], start=1):
        inv = InvoiceData(
            vendor_name=f"Local Print & Cab Vendor {i}",
            vendor_tax_id=bad_gst,
            invoice_number=f"SCAN-{300 + i}",
            invoice_date="2026-12-11",
            due_date=None,
            currency="INR",
            line_items=[LineItem(description="On-site Logistics", quantity=1.0, unit_price=8000.0, amount=8000.0)],
            subtotal=8000.0,
            tax_amount=1440.0,
            total_amount=9440.0,
        )
        c = {k: conf_level for k in high_conf}
        cases.append((f"G-{i:02d}", "GSTIN / Low-Conf", inv, c, "NEEDS_REVIEW"))

    # Category D: 4 Unreadable / Missing Anchor Documents -> REJECTED
    for i in range(1, 5):
        inv = InvoiceData(
            vendor_name=None,
            vendor_tax_id=None,
            invoice_number=None if i % 2 == 0 else f"FRAG-{i}",
            currency="INR",
            subtotal=None,
            tax_amount=None,
            total_amount=None,
        )
        c = {k: round(0.05 * i, 2) for k in high_conf}
        cases.append((f"R-{i:02d}", "Unreadable / Blank", inv, c, "REJECTED"))

    return cases


def main() -> None:
    suite = build_benchmark_suite()
    results = []
    for cid, cat, inv, confs, expected in suite:
        t0 = time.perf_counter()
        _, overall, flags, actual_route, _ = validate_and_route_invoice(inv, confs)
        dt_ms = (time.perf_counter() - t0) * 1000.0
        err_count = sum(1 for f in flags if f.severity == "ERROR")
        matched = actual_route == expected
        assert matched, f"Case {cid} failed: expected {expected}, got {actual_route}"
        results.append({
            "id": cid,
            "cat": cat,
            "overall": overall,
            "err_count": err_count,
            "route": actual_route,
            "dt_ms": dt_ms,
        })

    print(f"Benchmark PASSED: {len(results)}/{len(results)} deterministic routing accuracy (100.0%).")

    # Plot 2-panel quantitative benchmark chart
    plt.rcParams["font.sans-serif"] = "DejaVu Sans"
    plt.rcParams["font.size"] = 10

    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(10.2, 4.2), dpi=220, constrained_layout=True)
    fig.patch.set_facecolor("#F5F4EE")

    # Panel 1: Routing Outcome Counts by Input Category
    categories = ["Clean Invoices\n(n=8)", "Math Mismatch\n(n=6)", "GSTIN / Low-Conf\n(n=6)", "Unreadable / Blank\n(n=4)"]
    cat_keys = ["Clean Invoices", "Math Mismatch", "GSTIN / Low-Conf", "Unreadable / Blank"]
    auto_counts = [sum(1 for r in results if r["cat"] == ck and r["route"] == "AUTO_APPROVE") for ck in cat_keys]
    rev_counts = [sum(1 for r in results if r["cat"] == ck and r["route"] == "NEEDS_REVIEW") for ck in cat_keys]
    rej_counts = [sum(1 for r in results if r["cat"] == ck and r["route"] == "REJECTED") for ck in cat_keys]

    x = np.arange(len(categories))
    ax1.set_facecolor("#FCFBF8")
    b1 = ax1.bar(x, auto_counts, width=0.52, label="AUTO_APPROVE", color="#2D5A4C")
    b2 = ax1.bar(x, rev_counts, width=0.52, bottom=auto_counts, label="NEEDS_REVIEW", color="#C98A2C")
    bottoms_rej = [a + b for a, b in zip(auto_counts, rev_counts)]
    b3 = ax1.bar(x, rej_counts, width=0.52, bottom=bottoms_rej, label="REJECTED", color="#A9443A")

    ax1.set_title("Deterministic Routing Accuracy Across 24 Benchmark Bills", fontweight="bold", fontsize=11, color="#1E2623")
    ax1.set_ylabel("Invoice Count", fontweight="bold", color="#1E2623")
    ax1.set_xticks(x)
    ax1.set_xticklabels(categories, fontsize=9)
    ax1.set_ylim(0, 9.8)
    ax1.grid(axis="y", linestyle="--", alpha=0.35, color="#9CA3AF")
    ax1.legend(loc="upper right", frameon=True, facecolor="#FCFBF8", edgecolor="#DDDAD0", fontsize=8.5)

    for idx, tot in enumerate([8, 6, 6, 4]):
        ax1.text(idx, tot + 0.25, f"{tot}/{tot} (100%)", ha="center", va="bottom", fontsize=8.8, fontweight="bold", color="#1E2623")

    # Panel 2: Overall Confidence vs Deterministic Error Count Scatter
    ax2.set_facecolor("#FCFBF8")
    route_colors = {"AUTO_APPROVE": "#2D5A4C", "NEEDS_REVIEW": "#C98A2C", "REJECTED": "#A9443A"}
    route_markers = {"AUTO_APPROVE": "o", "NEEDS_REVIEW": "s", "REJECTED": "X"}

    for route_name in ("AUTO_APPROVE", "NEEDS_REVIEW", "REJECTED"):
        pts = [r for r in results if r["route"] == route_name]
        xs = [p["overall"] for p in pts]
        ys = [p["err_count"] + (idx * 0.03 - 0.04) for idx, p in enumerate(pts)]
        ax2.scatter(
            xs, ys,
            s=68,
            c=route_colors[route_name],
            marker=route_markers[route_name],
            label=route_name,
            edgecolors="#FFFFFF",
            linewidth=0.8,
            alpha=0.92,
        )

    ax2.axvline(0.85, color="#2D5A4C", linestyle="--", linewidth=1.2, label="Auto-Approve Floor (0.85)")
    ax2.axvline(0.75, color="#A9443A", linestyle=":", linewidth=1.2, label="Low-Conf Gate (0.75)")
    ax2.set_title("Confidence Score vs. Deterministic Error Flags", fontweight="bold", fontsize=11, color="#1E2623")
    ax2.set_xlabel("Weighted Overall Confidence [0.0 - 1.0]", fontweight="bold", color="#1E2623")
    ax2.set_ylabel("Deterministic ERROR Flag Count", fontweight="bold", color="#1E2623")
    ax2.set_xlim(0.0, 1.05)
    ax2.set_ylim(-0.3, 3.2)
    ax2.set_yticks([0, 1, 2, 3])
    ax2.grid(True, linestyle="--", alpha=0.35, color="#9CA3AF")
    ax2.legend(loc="upper left", frameon=True, facecolor="#FCFBF8", edgecolor="#DDDAD0", fontsize=8)

    out_png = os.path.join(REPO_DIR, "docs", "assets", "phase2_validation_benchmark.png")
    os.makedirs(os.path.dirname(out_png), exist_ok=True)
    fig.savefig(out_png, dpi=220, facecolor=fig.get_facecolor())
    print("Saved chart:", out_png)


if __name__ == "__main__":
    main()
