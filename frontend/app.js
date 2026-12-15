/* ClearOps Phase 2 Frontend Controller (app.js)
 * Connects to FastAPI (/health, /api/v1/extract, /api/v1/samples/{id}, /api/v1/validate)
 * with automatic deterministic client-side DEMO_MODE fallback when hosted
 * statically on GitHub Pages without a running local backend.
 */
(function () {
  "use strict";

  var MAX_FILE_BYTES = 5 * 1024 * 1024;
  var ALLOWED_MIMES = ["application/pdf", "image/png", "image/jpeg", "image/webp"];
  var ALLOWED_EXTS = [".pdf", ".png", ".jpg", ".jpeg", ".webp"];
  var ROUNDING_TOLERANCE = 0.05;
  var GSTIN_REGEX = /^(0[1-9]|[12][0-9]|3[0-8]|97|99)[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
  var GST_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";

  var LOCAL_SAMPLES = {
    sample_clean_gst: {
      title: "1. Clean Indian GST SaaS & Cloud Invoice",
      previewLines: [
        "TAX INVOICE  |  APEX CLOUDWORKS PRIVATE LIMITED",
        "GSTIN: 29AABCA8472K1Z8  |  State: 29-Karnataka",
        "Invoice No: ACW/2026-27/0418   |  Date: 2026-12-04   |  Due: 2027-01-03",
        "-----------------------------------------------------------------------",
        "1. Managed Kubernetes Production Cluster (2 Nodes x 32,500.00)  65,000.00",
        "2. Langfuse & Postgres Backup Retention Add-on (1 x 20,000.00)  20,000.00",
        "-----------------------------------------------------------------------",
        "Subtotal (INR): 85,000.00  |  CGST 9%: 7,650.00  |  SGST 9%: 7,650.00",
        "GRAND TOTAL (INR): 100,300.00"
      ],
      invoice: {
        vendor_name: "Apex CloudWorks Private Limited",
        vendor_tax_id: "29AABCA8472K1Z8",
        invoice_number: "ACW/2026-27/0418",
        invoice_date: "2026-12-04",
        due_date: "2027-01-03",
        currency: "INR",
        line_items: [
          { description: "Managed Kubernetes Production Cluster (Multi-AZ)", quantity: 2, unit_price: 32500.0, amount: 65000.0 },
          { description: "Langfuse & Managed PostgreSQL Backup Retention Add-on", quantity: 1, unit_price: 20000.0, amount: 20000.0 }
        ],
        subtotal: 85000.0,
        tax_amount: 15300.0,
        total_amount: 100300.0
      },
      field_confidences: {
        vendor_name: 0.99, vendor_tax_id: 0.98, invoice_number: 0.99, invoice_date: 0.97,
        due_date: 0.96, currency: 0.99, line_items: 0.96, subtotal: 0.98, tax_amount: 0.97, total_amount: 0.99
      }
    },
    sample_math_mismatch: {
      title: "2. Math-Mismatch Agency Production Bill",
      previewLines: [
        "TAX INVOICE  |  PIXELFORGE DIGITAL MEDIA LLP (Pune, MH)",
        "GSTIN: 27AAJFP3319M1ZV  |  Invoice No: PFM-26-119",
        "Invoice Date: 2026-12-09       |  Due Date: 2026-12-24",
        "-----------------------------------------------------------------------",
        "1. Product Launch Motion Reel Edit (1 x 35,000.00)             35,000.00",
        "2. Paid Social Static Banner Variants (10 x 1,750.00)          17,500.00",
        "3. Voiceover Studio Licensing & Mix (1 x 10,000.00)            10,000.00",
        "-----------------------------------------------------------------------",
        "Printed Subtotal: 65,000.00 [!]   |  IGST (18%): 11,700.00",
        "Printed GRAND TOTAL (INR): 78,200.00 [!]  (Line sum is actually 62,500)"
      ],
      invoice: {
        vendor_name: "PixelForge Digital Media LLP",
        vendor_tax_id: "27AAJFP3319M1ZV",
        invoice_number: "PFM-26-119",
        invoice_date: "2026-12-09",
        due_date: "2026-12-24",
        currency: "INR",
        line_items: [
          { description: "Product Launch Motion Reel Edit (60s Master)", quantity: 1, unit_price: 35000.0, amount: 35000.0 },
          { description: "Paid Social Static Banner Variants", quantity: 10, unit_price: 1750.0, amount: 17500.0 },
          { description: "Voiceover Studio Licensing & Final Audio Mix", quantity: 1, unit_price: 10000.0, amount: 10000.0 }
        ],
        subtotal: 65000.0,
        tax_amount: 11700.0,
        total_amount: 78200.0
      },
      field_confidences: {
        vendor_name: 0.96, vendor_tax_id: 0.95, invoice_number: 0.97, invoice_date: 0.94,
        due_date: 0.92, currency: 0.99, line_items: 0.93, subtotal: 0.91, tax_amount: 0.90, total_amount: 0.92
      }
    },
    sample_missing_gstin: {
      title: "3. Blurred WhatsApp Scan (Missing GSTIN & Low Confidence)",
      previewLines: [
        "[MOBILE CAMERA SCAN - SKEWED 115 DPI JPEG]",
        "SRI SAI EVENT PRINT & LOGISTICS  (Indiranagar, Bengaluru)",
        "GSTIN: [NOT PRINTED / BLANK]   |  Bill No: 409-B (handwritten)",
        "Date: 11/12/2026               |  Due: --",
        "-----------------------------------------------------------------------",
        "1. Conference Backdrop Flex + Standee Framing (4 x 2,800)      11,200.00",
        "2. Same-Day Venue Tempo Transport                              2,300.00",
        "-----------------------------------------------------------------------",
        "Subtotal: 13,500.00  |  Add GST 10%(?): 1,350.00 [smudged]",
        "TOTAL PAYABLE: Rs. 14,850/-"
      ],
      invoice: {
        vendor_name: "Sri Sai Event Print & Logistics",
        vendor_tax_id: null,
        invoice_number: "409-B",
        invoice_date: "2026-12-11",
        due_date: null,
        currency: "INR",
        line_items: [
          { description: "Conference Backdrop Flex + Standee Framing", quantity: 4, unit_price: 2800.0, amount: 11200.0 },
          { description: "Same-Day Venue Tempo Transport", quantity: 1, unit_price: 2300.0, amount: 2300.0 }
        ],
        subtotal: 13500.0,
        tax_amount: 1350.0,
        total_amount: 14850.0
      },
      field_confidences: {
        vendor_name: 0.78, vendor_tax_id: 0.15, invoice_number: 0.64, invoice_date: 0.74,
        due_date: 0.20, currency: 0.92, line_items: 0.68, subtotal: 0.72, tax_amount: 0.58, total_amount: 0.65
      }
    },
    sample_rejected_blank: {
      title: "Unreadable / Non-Invoice Scan (Rejection Gate)",
      previewLines: [
        "[UNREADABLE / CORRUPT BLANK RECEIPT SCAN]",
        "Vendor Name: [ILLEGIBLE / MISSING]",
        "Invoice No:  [MISSING]",
        "Total:       [MISSING]"
      ],
      invoice: {
        vendor_name: null,
        vendor_tax_id: null,
        invoice_number: null,
        invoice_date: null,
        due_date: null,
        currency: "INR",
        line_items: [],
        subtotal: null,
        tax_amount: null,
        total_amount: null
      },
      field_confidences: {
        vendor_name: 0.04, vendor_tax_id: 0.0, invoice_number: 0.0, invoice_date: 0.0,
        due_date: 0.0, currency: 0.50, line_items: 0.0, subtotal: 0.0, tax_amount: 0.0, total_amount: 0.02
      }
    }
  };

  var WEIGHTS = {
    vendor_name: 0.16,
    vendor_tax_id: 0.12,
    invoice_number: 0.14,
    invoice_date: 0.10,
    currency: 0.06,
    line_items: 0.12,
    subtotal: 0.10,
    tax_amount: 0.06,
    total_amount: 0.14
  };

  var state = {
    currentResult: null,
    previewImageUrl: null,
    previewLines: LOCAL_SAMPLES.sample_clean_gst.previewLines,
    activeSampleId: "sample_clean_gst"
  };

  function verifyGstinMod36(gst) {
    if (!gst || gst.length !== 15) return false;
    var factor = 1;
    var total = 0;
    for (var i = 0; i < 14; i++) {
      var cp = GST_CHARS.indexOf(gst.charAt(i));
      if (cp < 0) return false;
      var digit = factor * cp;
      factor = factor === 1 ? 2 : 1;
      digit = Math.floor(digit / 36) + (digit % 36);
      total += digit;
    }
    var checkCp = (36 - (total % 36)) % 36;
    return gst.charAt(14) === GST_CHARS.charAt(checkCp);
  }

  function runLocalDeterministicValidator(inv, confs, filename, mimeType, providerLabel) {
    var t0 = performance.now();
    var flags = [];
    var weighted = 0;
    var wTotal = 0;
    for (var k in WEIGHTS) {
      if (Object.prototype.hasOwnProperty.call(WEIGHTS, k)) {
        var cVal = typeof confs[k] === "number" ? confs[k] : 0.75;
        weighted += cVal * WEIGHTS[k];
        wTotal += WEIGHTS[k];
      }
    }
    var overall = Math.round((weighted / (wTotal || 1)) * 1000) / 1000;

    var missingVendor = !inv.vendor_name;
    var missingTotal = inv.total_amount === null || inv.total_amount === undefined;

    if (missingVendor && missingTotal) {
      flags.push({
        code: "UNREADABLE_DOCUMENT",
        field: "vendor_name,total_amount",
        severity: "ERROR",
        message: "Both vendor_name and total_amount are missing; document cannot be booked as a valid invoice.",
        expected: "Vendor + Total",
        actual: "Both NULL"
      });
      return {
        document_id: "doc_demo_" + Math.floor(100000 + Math.random() * 900000),
        filename: filename,
        mime_type: mimeType,
        provider_used: providerLabel,
        demo_mode: true,
        invoice: inv,
        field_confidences: confs,
        overall_confidence: overall,
        validation_flags: flags,
        routing_decision: "REJECTED",
        routing_reason: "Document rejected: both mandatory anchor fields (vendor_name and total_amount) could not be extracted.",
        processing_time_ms: Math.max(0.8, Math.round((performance.now() - t0) * 100) / 100)
      };
    }

    if (missingVendor) {
      flags.push({ code: "MISSING_VENDOR_NAME", field: "vendor_name", severity: "ERROR", message: "Vendor name is missing." });
    }
    if (missingTotal) {
      flags.push({ code: "MISSING_TOTAL_AMOUNT", field: "total_amount", severity: "ERROR", message: "Final total_amount is missing." });
    } else if (inv.total_amount <= 0) {
      flags.push({ code: "NON_POSITIVE_TOTAL", field: "total_amount", severity: "ERROR", message: "Total payable amount must be > 0." });
    }
    if (!inv.invoice_number) {
      flags.push({ code: "MISSING_INVOICE_NUMBER", field: "invoice_number", severity: "ERROR", message: "Invoice serial number is missing." });
    }
    if (!inv.due_date) {
      flags.push({ code: "MISSING_DUE_DATE", field: "due_date", severity: "WARNING", message: "Payment due_date not specified; Net-30 policy default applies." });
    }

    if (inv.line_items && inv.line_items.length > 0) {
      var lineSum = 0;
      for (var i = 0; i < inv.line_items.length; i++) {
        var li = inv.line_items[i];
        var expItem = Math.round(li.quantity * li.unit_price * 100) / 100;
        if (Math.abs(expItem - li.amount) > ROUNDING_TOLERANCE) {
          flags.push({
            code: "LINE_ITEM_MATH_MISMATCH",
            field: "line_items[" + i + "].amount",
            severity: "ERROR",
            message: "Line " + (i + 1) + " qty * unit_price (" + expItem.toFixed(2) + ") != printed amount (" + li.amount.toFixed(2) + ").",
            expected: expItem.toFixed(2),
            actual: li.amount.toFixed(2)
          });
        }
        lineSum += li.amount;
      }
      lineSum = Math.round(lineSum * 100) / 100;
      if (inv.subtotal !== null && inv.subtotal !== undefined && Math.abs(lineSum - inv.subtotal) > ROUNDING_TOLERANCE) {
        flags.push({
          code: "SUBTOTAL_MISMATCH",
          field: "subtotal",
          severity: "ERROR",
          message: "Sum of line items (" + lineSum.toFixed(2) + ") does not match printed subtotal (" + inv.subtotal.toFixed(2) + ").",
          expected: lineSum.toFixed(2),
          actual: inv.subtotal.toFixed(2)
        });
      }
    }

    if (inv.subtotal !== null && inv.subtotal !== undefined && !missingTotal) {
      var taxVal = inv.tax_amount || 0;
      var expTotal = Math.round((inv.subtotal + taxVal) * 100) / 100;
      if (Math.abs(expTotal - inv.total_amount) > ROUNDING_TOLERANCE) {
        flags.push({
          code: "TOTAL_MATH_MISMATCH",
          field: "total_amount",
          severity: "ERROR",
          message: "Recomputed subtotal + tax (" + expTotal.toFixed(2) + ") differs from printed total_amount (" + inv.total_amount.toFixed(2) + ").",
          expected: expTotal.toFixed(2),
          actual: inv.total_amount.toFixed(2)
        });
      }
    }

    if ((inv.currency || "INR").toUpperCase() === "INR") {
      var gst = (inv.vendor_tax_id || "").trim().toUpperCase().replace(/\s+/g, "");
      if (!gst) {
        var hasTax = (inv.tax_amount || 0) > 0;
        flags.push({
          code: "MISSING_GSTIN",
          field: "vendor_tax_id",
          severity: hasTax ? "ERROR" : "WARNING",
          message: hasTax
            ? "Indian INR invoice charges tax without a vendor GSTIN (disallows GSTR-2B Input Tax Credit)."
            : "Vendor GSTIN is missing on INR bill.",
          expected: "15-char Indian GSTIN",
          actual: "MISSING"
        });
      } else if (!GSTIN_REGEX.test(gst)) {
        flags.push({
          code: "MALFORMED_GSTIN",
          field: "vendor_tax_id",
          severity: "ERROR",
          message: "Vendor tax ID '" + gst + "' violates 15-character Indian GSTIN regex.",
          expected: "15-char alphanumeric GSTIN",
          actual: gst
        });
      } else if (!verifyGstinMod36(gst)) {
        flags.push({
          code: "GSTIN_CHECKSUM_WARNING",
          field: "vendor_tax_id",
          severity: "WARNING",
          message: "GSTIN '" + gst + "' matches 15-char pattern but failed modulo-36 check digit verification.",
          expected: "Valid modulo-36 check char",
          actual: gst
        });
      }
    }

    if (overall < 0.75) {
      flags.push({
        code: "LOW_OVERALL_CONFIDENCE",
        field: "overall_confidence",
        severity: "WARNING",
        message: "Overall document confidence (" + overall.toFixed(2) + ") is below 0.75 safety threshold.",
        expected: ">= 0.75",
        actual: overall.toFixed(2)
      });
    }

    var errCodes = [];
    for (var f = 0; f < flags.length; f++) {
      if (flags[f].severity === "ERROR") {
        errCodes.push(flags[f].code);
      }
    }

    var decision = "NEEDS_REVIEW";
    var reason = "";
    if (errCodes.length > 0) {
      decision = "NEEDS_REVIEW";
      reason = "Routed to human review due to " + errCodes.length + " deterministic ERROR flag(s): " + errCodes.join(", ") + ".";
    } else if (overall < 0.75) {
      decision = "NEEDS_REVIEW";
      reason = "Routed to human review: overall confidence (" + overall.toFixed(2) + ") is below 0.75 threshold.";
    } else if (overall >= 0.85) {
      decision = "AUTO_APPROVE";
      reason = "All deterministic math & tax checks passed with high confidence (" + overall.toFixed(2) + " >= 0.85).";
    } else {
      decision = "NEEDS_REVIEW";
      reason = "Zero math errors, but overall confidence (" + overall.toFixed(2) + ") is in caution band [0.75, 0.85).";
    }

    return {
      document_id: "doc_demo_" + Math.floor(100000 + Math.random() * 900000),
      filename: filename,
      mime_type: mimeType,
      provider_used: providerLabel,
      demo_mode: true,
      invoice: inv,
      field_confidences: confs,
      overall_confidence: overall,
      validation_flags: flags,
      routing_decision: decision,
      routing_reason: reason,
      processing_time_ms: Math.max(0.8, Math.round((performance.now() - t0) * 100) / 100)
    };
  }

  function showToast(msg, kind) {
    var el = document.getElementById("statusToast");
    el.className = "status-toast visible " + (kind || "info");
    el.textContent = msg;
  }

  function clearToast() {
    var el = document.getElementById("statusToast");
    el.className = "status-toast";
    el.textContent = "";
  }

  function getApiBase() {
    var raw = (document.getElementById("apiBaseInput").value || "").trim();
    return raw.replace(/\/+$/, "");
  }

  function canReachConfiguredBackend(apiBase) {
    if (!apiBase) return false;
    if (window.location.protocol === "https:" && apiBase.indexOf("http://") === 0 && window.location.hostname !== "localhost") {
      return false;
    }
    return /^https?:\/\//i.test(apiBase);
  }

  function formatMoney(val, currency) {
    if (val === null || val === undefined || isNaN(val)) return "MISSING";
    var sym = currency === "USD" ? "$" : currency === "EUR" ? "€" : currency === "GBP" ? "£" : "₹";
    return sym + Number(val).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function confClass(score) {
    if (score >= 0.85) return "conf-chip conf-high";
    if (score >= 0.75) return "conf-chip conf-mid";
    return "conf-chip conf-low";
  }

  function escapeHtml(str) {
    return String(str === null || str === undefined ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function renderResult(res) {
    state.currentResult = res;

    document.getElementById("docMimeBadge").textContent = res.mime_type || "application/pdf";
    document.getElementById("metaFilename").textContent = res.filename || "invoice.pdf";
    document.getElementById("metaProvider").textContent = res.provider_used || "deterministic";
    document.getElementById("metaLatency").textContent = Number(res.processing_time_ms || 0).toFixed(1) + " ms";

    var previewBox = document.getElementById("docPreviewBox");
    if (state.previewImageUrl) {
      previewBox.innerHTML = '<img class="preview-img" src="' + escapeHtml(state.previewImageUrl) + '" alt="Uploaded invoice preview" />';
    } else {
      var linesText = (state.previewLines || []).join("\n");
      previewBox.innerHTML = '<div class="doc-paper">' + escapeHtml(linesText) + "</div>";
    }

    var banner = document.getElementById("routingBanner");
    banner.className = "routing-banner route-" + res.routing_decision;
    var pct = Math.round((res.overall_confidence || 0) * 100);
    banner.innerHTML =
      "<div>" +
        '<div class="routing-decision-label">ROUTING: ' + escapeHtml(res.routing_decision) + "</div>" +
        '<div class="routing-reason-text">' + escapeHtml(res.routing_reason) + "</div>" +
      "</div>" +
      '<div style="text-align:right;">' +
        '<div style="font-family:var(--font-mono);font-size:18px;font-weight:800;">' + pct + "%</div>" +
        '<div style="font-size:11px;font-weight:600;">Overall Confidence</div>' +
      "</div>";

    var flagsEl = document.getElementById("flagsContainer");
    if (!res.validation_flags || res.validation_flags.length === 0) {
      flagsEl.innerHTML =
        '<div class="flag-item sev-PASS">' +
          '<div class="flag-top"><span>ALL_DETERMINISTIC_CHECKS_PASSED</span><span>PASS</span></div>' +
          "<div>Line-item arithmetic, subtotal + tax reconciliation (±0.05), mandatory fields, and 15-char Indian GSTIN checks passed.</div>" +
        "</div>";
    } else {
      var fHtml = "";
      for (var i = 0; i < res.validation_flags.length; i++) {
        var fl = res.validation_flags[i];
        var diffHtml = "";
        if (fl.expected || fl.actual) {
          diffHtml = '<div class="flag-diff">Expected: ' + escapeHtml(fl.expected || "-") + "  |  Actual: " + escapeHtml(fl.actual || "-") + "</div>";
        }
        fHtml +=
          '<div class="flag-item sev-' + escapeHtml(fl.severity) + '">' +
            '<div class="flag-top"><span>' + escapeHtml(fl.code) + (fl.field ? " · " + escapeHtml(fl.field) : "") + "</span><span>" + escapeHtml(fl.severity) + "</span></div>" +
            "<div>" + escapeHtml(fl.message) + "</div>" +
            diffHtml +
          "</div>";
      }
      flagsEl.innerHTML = fHtml;
    }

    var inv = res.invoice || {};
    var confs = res.field_confidences || {};
    var cur = inv.currency || "INR";
    var headerDefs = [
      { key: "vendor_name", label: "vendor_name", val: inv.vendor_name, placeholder: "Vendor legal name" },
      { key: "vendor_tax_id", label: "vendor_tax_id (GSTIN/VAT)", val: inv.vendor_tax_id, placeholder: "e.g. 29AABCA8472K1Z8" },
      { key: "invoice_number", label: "invoice_number", val: inv.invoice_number, placeholder: "INV-001" },
      { key: "invoice_date", label: "invoice_date", val: inv.invoice_date, placeholder: "YYYY-MM-DD" },
      { key: "due_date", label: "due_date", val: inv.due_date, placeholder: "YYYY-MM-DD" },
      { key: "currency", label: "currency", val: cur, placeholder: "INR / USD" }
    ];

    var gridHtml = "";
    for (var h = 0; h < headerDefs.length; h++) {
      var hd = headerDefs[h];
      var cScore = typeof confs[hd.key] === "number" ? confs[hd.key] : 0.0;
      var missing = hd.val === null || hd.val === undefined || hd.val === "";
      gridHtml +=
        '<div class="field-box">' +
          '<div class="field-box-top">' +
            '<label class="field-key" for="edit_' + hd.key + '">' + escapeHtml(hd.label) + "</label>" +
            '<span class="' + confClass(cScore) + '">' + Math.round(cScore * 100) + "%</span>" +
          "</div>" +
          '<input type="text" id="edit_' + hd.key + '" data-field="' + hd.key + '" class="field-edit-input' + (missing ? " is-missing" : "") + '" value="' + (missing ? "" : escapeHtml(hd.val)) + '" placeholder="' + escapeHtml(hd.placeholder) + '" />' +
        "</div>";
    }
    document.getElementById("headerFieldsGrid").innerHTML = gridHtml;

    var items = inv.line_items || [];
    var tbody = document.getElementById("lineItemsBody");
    var computedSum = 0;
    if (items.length === 0) {
      tbody.innerHTML = '<tr><td colspan="4" style="text-align:center;color:var(--text-muted);">No itemized line items extracted.</td></tr>';
    } else {
      var rows = "";
      for (var l = 0; l < items.length; l++) {
        var it = items[l];
        computedSum += Number(it.amount || 0);
        rows +=
          "<tr>" +
            "<td>" + escapeHtml(it.description) + "</td>" +
            '<td class="num">' + Number(it.quantity).toFixed(2) + "</td>" +
            '<td class="num">' + formatMoney(it.unit_price, cur) + "</td>" +
            '<td class="num"><strong>' + formatMoney(it.amount, cur) + "</strong></td>" +
          "</tr>";
      }
      tbody.innerHTML = rows;
    }
    document.getElementById("computedLineSumLabel").textContent = "Computed Line Sum: " + formatMoney(computedSum, cur);

    var totalsDefs = [
      { key: "subtotal", label: "Subtotal", val: inv.subtotal },
      { key: "tax_amount", label: "Tax Amount", val: inv.tax_amount },
      { key: "total_amount", label: "Grand Total", val: inv.total_amount }
    ];
    var tHtml = "";
    for (var t = 0; t < totalsDefs.length; t++) {
      var td = totalsDefs[t];
      var tc = typeof confs[td.key] === "number" ? confs[td.key] : 0.0;
      var tMiss = td.val === null || td.val === undefined;
      tHtml +=
        '<div class="field-box">' +
          '<div class="field-box-top">' +
            '<label class="field-key" for="edit_' + td.key + '">' + escapeHtml(td.label) + " (" + escapeHtml(cur) + ")</label>" +
            '<span class="' + confClass(tc) + '">' + Math.round(tc * 100) + "%</span>" +
          "</div>" +
          '<input type="number" step="0.01" id="edit_' + td.key + '" data-num-field="' + td.key + '" class="field-edit-input' + (tMiss ? " is-missing" : "") + '" value="' + (tMiss ? "" : Number(td.val).toFixed(2)) + '" placeholder="0.00" />' +
        "</div>";
    }
    document.getElementById("totalsStrip").innerHTML = tHtml;
  }

  async function revalidateCurrentFields() {
    if (!state.currentResult) return;
    var base = state.currentResult;
    var editedInv = JSON.parse(JSON.stringify(base.invoice || {}));
    var editedConfs = JSON.parse(JSON.stringify(base.field_confidences || {}));

    var strKeys = ["vendor_name", "vendor_tax_id", "invoice_number", "invoice_date", "due_date", "currency"];
    for (var i = 0; i < strKeys.length; i++) {
      var k = strKeys[i];
      var inp = document.getElementById("edit_" + k);
      if (inp) {
        var v = inp.value.trim();
        var nextVal = v === "" ? null : v;
        if (nextVal !== editedInv[k]) {
          editedInv[k] = nextVal;
          if (nextVal !== null) editedConfs[k] = 0.99;
        }
      }
    }
    if (!editedInv.currency) editedInv.currency = "INR";

    var numKeys = ["subtotal", "tax_amount", "total_amount"];
    for (var n = 0; n < numKeys.length; n++) {
      var nk = numKeys[n];
      var ninp = document.getElementById("edit_" + nk);
      if (ninp) {
        var rawNum = ninp.value.trim();
        var parsedNum = rawNum === "" ? null : parseFloat(rawNum);
        if (parsedNum !== null && isNaN(parsedNum)) parsedNum = null;
        if (parsedNum !== editedInv[nk]) {
          editedInv[nk] = parsedNum;
          if (parsedNum !== null) editedConfs[nk] = 0.99;
        }
      }
    }

    var apiBase = getApiBase();
    if (canReachConfiguredBackend(apiBase)) {
      try {
        var resp = await fetch(apiBase + "/api/v1/validate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            document_id: base.document_id,
            filename: base.filename,
            mime_type: base.mime_type,
            invoice: editedInv,
            field_confidences: editedConfs
          })
        });
        if (resp.ok) {
          var updated = await resp.json();
          showToast("Re-validated edited fields via FastAPI /api/v1/validate -> " + updated.routing_decision, "info");
          renderResult(updated);
          return;
        }
      } catch (_ignore) {}
    }

    var localUpdated = runLocalDeterministicValidator(
      editedInv,
      editedConfs,
      base.filename,
      base.mime_type,
      "human-edit + deterministic-validator"
    );
    showToast("Re-validated edited fields deterministically -> " + localUpdated.routing_decision, "info");
    renderResult(localUpdated);
  }

  async function checkBackendHealth() {
    var badge = document.getElementById("connStatusBadge");
    var apiBase = getApiBase();
    if (!canReachConfiguredBackend(apiBase)) {
      badge.className = "badge badge-amber";
      badge.textContent = "Client Demo Fallback";
      showToast("Running in client-side deterministic Demo Mode (point Backend API to a live FastAPI URL for Gemini/Groq VLM).", "info");
      return;
    }
    badge.className = "badge badge-slate";
    badge.textContent = "Checking...";
    try {
      var resp = await fetch(apiBase + "/health", { method: "GET" });
      if (!resp.ok) throw new Error("HTTP " + resp.status);
      var data = await resp.json();
      badge.className = "badge badge-green";
      badge.textContent = "API Live (v" + (data.version || "0.2") + ")";
      showToast(
        "Connected to FastAPI (" + apiBase + "). Gemini key: " +
        (data.providers_configured && data.providers_configured.gemini ? "Yes" : "No") +
        " · DEMO_MODE: " + (data.demo_mode ? "ON" : "OFF"),
        "info"
      );
    } catch (_err) {
      badge.className = "badge badge-amber";
      badge.textContent = "Offline -> Demo Mode";
      showToast("Backend at " + apiBase + " is unreachable; running built-in deterministic Demo Mode automatically.", "info");
    }
  }

  async function loadSampleScenario(sampleId) {
    clearToast();
    state.activeSampleId = sampleId;
    if (state.previewImageUrl) {
      URL.revokeObjectURL(state.previewImageUrl);
      state.previewImageUrl = null;
    }

    var chips = document.querySelectorAll(".sample-chip");
    for (var i = 0; i < chips.length; i++) {
      chips[i].classList.toggle("active", chips[i].getAttribute("data-sample-id") === sampleId);
    }

    var localDef = LOCAL_SAMPLES[sampleId] || LOCAL_SAMPLES.sample_clean_gst;
    state.previewLines = localDef.previewLines;

    var apiBase = getApiBase();
    if (sampleId !== "sample_rejected_blank" && canReachConfiguredBackend(apiBase)) {
      try {
        var resp = await fetch(apiBase + "/api/v1/samples/" + encodeURIComponent(sampleId), { method: "POST" });
        if (resp.ok) {
          var payload = await resp.json();
          document.getElementById("connStatusBadge").className = "badge badge-green";
          document.getElementById("connStatusBadge").textContent = "API Live";
          renderResult(payload);
          return;
        }
      } catch (_err) {
        document.getElementById("connStatusBadge").className = "badge badge-amber";
        document.getElementById("connStatusBadge").textContent = "Offline -> Demo Mode";
      }
    }

    var fallbackRes = runLocalDeterministicValidator(
      JSON.parse(JSON.stringify(localDef.invoice)),
      JSON.parse(JSON.stringify(localDef.field_confidences)),
      sampleId + ".pdf",
      "application/pdf",
      "client-deterministic-validator"
    );
    renderResult(fallbackRes);
  }

  async function handleFileUpload(file) {
    clearToast();
    if (!file) return;

    var lower = (file.name || "").toLowerCase();
    var extOk = false;
    for (var e = 0; e < ALLOWED_EXTS.length; e++) {
      if (lower.slice(-ALLOWED_EXTS[e].length) === ALLOWED_EXTS[e]) {
        extOk = true;
        break;
      }
    }
    var mimeOk = ALLOWED_MIMES.indexOf(file.type) !== -1 || extOk;
    if (!mimeOk) {
      showToast("Unsupported file format '" + file.name + "'. Accepted: PDF, PNG, JPG, WEBP.", "error");
      return;
    }
    if (file.size === 0) {
      showToast("Uploaded file is empty (0 bytes).", "error");
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      showToast("File exceeds the 5 MB security ceiling (" + (file.size / (1024 * 1024)).toFixed(2) + " MB).", "error");
      return;
    }

    if (state.previewImageUrl) {
      URL.revokeObjectURL(state.previewImageUrl);
      state.previewImageUrl = null;
    }
    if (file.type && file.type.indexOf("image/") === 0) {
      state.previewImageUrl = URL.createObjectURL(file);
    } else {
      state.previewLines = [
        "[UPLOADED PDF DOCUMENT]",
        "Filename: " + file.name,
        "Size:     " + (file.size / 1024).toFixed(1) + " KB",
        "MIME:     " + (file.type || "application/pdf"),
        "-----------------------------------------------------------------------",
        "Extracting structured fields & validating arithmetic..."
      ];
    }

    document.getElementById("dropzoneTitle").textContent = "Selected: " + file.name + " (" + (file.size / 1024).toFixed(1) + " KB)";

    var apiBase = getApiBase();
    var provider = document.getElementById("providerSelect").value || "auto";

    if (canReachConfiguredBackend(apiBase)) {
      try {
        var formData = new FormData();
        formData.append("file", file);
        formData.append("provider", provider);
        var resp = await fetch(apiBase + "/api/v1/extract", {
          method: "POST",
          body: formData
        });
        if (!resp.ok) {
          var errBody = {};
          try { errBody = await resp.json(); } catch (_ignore) {}
          showToast("Backend HTTP " + resp.status + ": " + (errBody.detail || "Extraction failed."), "error");
          return;
        }
        var apiResult = await resp.json();
        if (!state.previewImageUrl) {
          var invObj = apiResult.invoice || {};
          state.previewLines = [
            "UPLOADED DOCUMENT EXTRACTED VIA " + (apiResult.provider_used || "API").toUpperCase(),
            "File: " + file.name + " (" + (file.size / 1024).toFixed(1) + " KB)",
            "-----------------------------------------------------------------------",
            "Vendor:      " + (invObj.vendor_name || "[NULL]"),
            "Tax ID:      " + (invObj.vendor_tax_id || "[NULL]"),
            "Invoice No:  " + (invObj.invoice_number || "[NULL]"),
            "Date / Due:  " + (invObj.invoice_date || "--") + " / " + (invObj.due_date || "--"),
            "Subtotal:    " + (invObj.subtotal !== null ? invObj.subtotal : "--") + " " + (invObj.currency || "INR"),
            "Tax Amount:  " + (invObj.tax_amount !== null ? invObj.tax_amount : "--") + " " + (invObj.currency || "INR"),
            "Grand Total: " + (invObj.total_amount !== null ? invObj.total_amount : "--") + " " + (invObj.currency || "INR")
          ];
        }
        document.getElementById("connStatusBadge").className = "badge badge-green";
        document.getElementById("connStatusBadge").textContent = "API Live";
        renderResult(apiResult);
        return;
      } catch (_netErr) {
        document.getElementById("connStatusBadge").className = "badge badge-amber";
        document.getElementById("connStatusBadge").textContent = "Offline -> Demo Mode";
      }
    }

    var pickKey = "sample_clean_gst";
    if (/blank|reject|corrupt/i.test(lower)) pickKey = "sample_rejected_blank";
    else if (/mismatch|error|wrong|pixelforge/i.test(lower)) pickKey = "sample_math_mismatch";
    else if (/blur|missing|whatsapp|scan|thermal|srisai/i.test(lower)) pickKey = "sample_missing_gstin";

    var picked = LOCAL_SAMPLES[pickKey];
    var clonedInv = JSON.parse(JSON.stringify(picked.invoice));
    if (clonedInv.invoice_number && pickKey === "sample_clean_gst" && lower.indexOf("apex") === -1) {
      clonedInv.invoice_number = "UPL-" + Math.floor(1000 + Math.random() * 9000);
    }
    if (!state.previewImageUrl) {
      state.previewLines = [
        "[CLIENT DEMO_MODE EXTRACTION — BACKEND OFFLINE]",
        "Uploaded File: " + file.name + " (" + (file.size / 1024).toFixed(1) + " KB)",
        "Start FastAPI (uvicorn app.main:app --port 8000) for live Gemini 2.5 Flash VLM OCR.",
        "-----------------------------------------------------------------------"
      ].concat(picked.previewLines.slice(0, 6));
    }
    var localRes = runLocalDeterministicValidator(
      clonedInv,
      JSON.parse(JSON.stringify(picked.field_confidences)),
      file.name,
      file.type || "application/pdf",
      "client-demo-fallback"
    );
    showToast("Evaluated '" + file.name + "' via built-in deterministic DEMO_MODE validator.", "info");
    renderResult(localRes);
  }

  function downloadJson() {
    if (!state.currentResult) return;
    var jsonStr = JSON.stringify(state.currentResult, null, 2);
    var blob = new Blob([jsonStr], { type: "application/json" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    var invNo = ((state.currentResult.invoice || {}).invoice_number || "invoice").replace(/[^a-zA-Z0-9_-]/g, "_");
    a.href = url;
    a.download = invNo + "_clearops_extraction.json";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  function copyCsv() {
    if (!state.currentResult) return;
    var r = state.currentResult;
    var inv = r.invoice || {};
    var headers = [
      "document_id", "filename", "routing_decision", "overall_confidence",
      "vendor_name", "vendor_tax_id", "invoice_number", "invoice_date",
      "due_date", "currency", "subtotal", "tax_amount", "total_amount", "error_flags"
    ];
    var errCodes = (r.validation_flags || []).map(function (f) { return f.code; }).join(";");
    function csvCell(v) {
      var s = v === null || v === undefined ? "" : String(v);
      return '"' + s.replace(/"/g, '""') + '"';
    }
    var row = [
      r.document_id, r.filename, r.routing_decision, r.overall_confidence,
      inv.vendor_name, inv.vendor_tax_id, inv.invoice_number, inv.invoice_date,
      inv.due_date, inv.currency, inv.subtotal, inv.tax_amount, inv.total_amount, errCodes
    ].map(csvCell).join(",");
    var csvText = headers.join(",") + "\n" + row;

    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(csvText).then(function () {
        showToast("Copied accounting-ready CSV row to clipboard!", "info");
      }).catch(function () {
        fallbackCopyText(csvText);
      });
    } else {
      fallbackCopyText(csvText);
    }
  }

  function fallbackCopyText(text) {
    var ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand("copy");
      showToast("Copied accounting-ready CSV row to clipboard!", "info");
    } catch (_e) {
      showToast("Could not copy automatically; please use Download JSON.", "error");
    }
    document.body.removeChild(ta);
  }

  function init() {
    document.getElementById("pingHealthBtn").addEventListener("click", checkBackendHealth);
    document.getElementById("revalidateBtn").addEventListener("click", revalidateCurrentFields);
    document.getElementById("downloadJsonBtn").addEventListener("click", downloadJson);
    document.getElementById("copyCsvBtn").addEventListener("click", copyCsv);

    var sampleBtns = document.querySelectorAll(".sample-chip");
    for (var i = 0; i < sampleBtns.length; i++) {
      sampleBtns[i].addEventListener("click", function (e) {
        var sid = e.currentTarget.getAttribute("data-sample-id");
        if (sid) loadSampleScenario(sid);
      });
    }

    document.getElementById("testRejectBtn").addEventListener("click", function () {
      loadSampleScenario("sample_rejected_blank");
    });

    var dropzone = document.getElementById("dropzone");
    var fileInput = document.getElementById("fileInput");

    dropzone.addEventListener("click", function () {
      fileInput.click();
    });
    dropzone.addEventListener("keydown", function (e) {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        fileInput.click();
      }
    });
    fileInput.addEventListener("change", function (e) {
      if (e.target.files && e.target.files[0]) {
        handleFileUpload(e.target.files[0]);
      }
    });

    dropzone.addEventListener("dragover", function (e) {
      e.preventDefault();
      dropzone.classList.add("dragover");
    });
    dropzone.addEventListener("dragleave", function () {
      dropzone.classList.remove("dragover");
    });
    dropzone.addEventListener("drop", function (e) {
      e.preventDefault();
      dropzone.classList.remove("dragover");
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]) {
        handleFileUpload(e.dataTransfer.files[0]);
      }
    });

    loadSampleScenario("sample_clean_gst");
  }

  init();
})();
