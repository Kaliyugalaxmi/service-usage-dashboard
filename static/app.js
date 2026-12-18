// Vanilla JavaScript controller for the Service Operations Monitoring Dashboard.
// All metrics and charts are derived directly from FastAPI /api/services and /api/usage.

const state = {
  selectedService: "",
  payload: null,
  allRecordsPayload: null,
  comparisonSort: "total_requests",
  thresholds: {
    errorRatePct: 1.0,
    p95Ms: 500,
  },
  sortKey: "date",
  sortDir: "asc",
  tableFilters: {
    search: "",
    service: "",
    region: "",
    dateStart: "",
    dateEnd: "",
  },
  page: 1,
  pageSize: 15,
  requestId: 0,
};

const els = {
  serviceFilter: document.getElementById("service-filter"),
  trendServiceFilter: document.getElementById("trend-service-filter"),
  refreshBtn: document.getElementById("refresh-btn"),
  loadingIndicator: document.getElementById("loading-indicator"),
  dateRangeSubtitle: document.getElementById("date-range-subtitle"),
  scopePill: document.getElementById("scope-pill"),
  trendScopeSub: document.getElementById("trend-scope-sub"),
  errorBanner: document.getElementById("error-banner"),
  kpiRequests: document.getElementById("kpi-requests"),
  kpiRequestsSub: document.getElementById("kpi-requests-sub"),
  kpiErrors: document.getElementById("kpi-errors"),
  kpiErrorsSub: document.getElementById("kpi-errors-sub"),
  kpiErrorRate: document.getElementById("kpi-error-rate"),
  kpiErrorRateSub: document.getElementById("kpi-error-rate-sub"),
  kpiP95: document.getElementById("kpi-p95"),
  kpiP95Sub: document.getElementById("kpi-p95-sub"),
  kpiSpend: document.getElementById("kpi-spend"),
  kpiSpendSub: document.getElementById("kpi-spend-sub"),
  opsAnswersGrid: document.getElementById("ops-answers-grid"),
  alertStatusBadge: document.getElementById("alert-status-badge"),
  alertsList: document.getElementById("alerts-list"),
  highlightsList: document.getElementById("highlights-list"),
  chartDailyRequests: document.getElementById("chart-daily-requests"),
  chartDailyErrorRate: document.getElementById("chart-daily-error-rate"),
  chartDailyLatency: document.getElementById("chart-daily-latency"),
  chartSvcRequests: document.getElementById("chart-svc-requests"),
  chartSvcErrorRate: document.getElementById("chart-svc-error-rate"),
  chartSvcCost: document.getElementById("chart-svc-cost"),
  chartTooltip: document.getElementById("chart-tooltip"),
  threshErr: document.getElementById("thresh-err"),
  threshP95: document.getElementById("thresh-p95"),
  comparisonSort: document.getElementById("comparison-sort"),
  healthTbody: document.getElementById("health-tbody"),
  qualityCounts: document.getElementById("quality-counts"),
  qualityViewSummary: document.getElementById("quality-view-summary"),
  qualityGrid: document.getElementById("quality-grid"),
  tableCountSub: document.getElementById("table-count-sub"),
  tableSearch: document.getElementById("table-search"),
  tableServiceFilter: document.getElementById("table-service-filter"),
  tableRegionFilter: document.getElementById("table-region-filter"),
  tableDateStart: document.getElementById("table-date-start"),
  tableDateEnd: document.getElementById("table-date-end"),
  tableResetBtn: document.getElementById("table-reset-btn"),
  usageTbody: document.getElementById("usage-tbody"),
  sortableHeaders: document.querySelectorAll("th.sortable"),
  pageSizeSelect: document.getElementById("page-size-select"),
  pageRangeText: document.getElementById("page-range-text"),
  pageNumberText: document.getElementById("page-number-text"),
  prevPageBtn: document.getElementById("prev-page-btn"),
  nextPageBtn: document.getElementById("next-page-btn"),
};

function formatInt(value) {
  return Number(value).toLocaleString("en-US");
}

function formatCompactInt(value) {
  const num = Number(value);
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1)}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(0)}k`;
  return String(num);
}

function formatCurrency(value) {
  const num = Number(value);
  const absFormatted = Math.abs(num).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return num < 0 ? `-$${absFormatted}` : `$${absFormatted}`;
}

function createBadge(text, variantClass, titleText = "") {
  const span = document.createElement("span");
  span.className = `badge ${variantClass}`;
  span.textContent = text;
  if (titleText) span.title = titleText;
  return span;
}

function showError(message) {
  els.errorBanner.textContent = message;
  els.errorBanner.classList.remove("hidden");
}

function clearError() {
  els.errorBanner.textContent = "";
  els.errorBanner.classList.add("hidden");
}

function setLoading(isLoading) {
  els.loadingIndicator.classList.toggle("hidden", !isLoading);
  els.refreshBtn.disabled = isLoading;
  els.serviceFilter.disabled = isLoading;
  els.trendServiceFilter.disabled = isLoading;
  const mainEl = document.querySelector("main");
  if (mainEl) mainEl.setAttribute("aria-busy", String(isLoading));
}

function populateServiceSelect(selectEl, services, defaultLabel, selectedValue) {
  selectEl.innerHTML = "";
  const allOpt = document.createElement("option");
  allOpt.value = "";
  allOpt.textContent = defaultLabel;
  selectEl.appendChild(allOpt);

  for (const serviceName of services) {
    const opt = document.createElement("option");
    opt.value = serviceName;
    opt.textContent = serviceName;
    selectEl.appendChild(opt);
  }
  selectEl.value = selectedValue;
}

async function fetchServices() {
  const response = await fetch("/api/services");
  if (!response.ok) {
    throw new Error(`Failed to load services (${response.status})`);
  }
  const data = await response.json();
  const services = data.services || [];
  populateServiceSelect(els.serviceFilter, services, "All Services", state.selectedService);
  populateServiceSelect(els.trendServiceFilter, services, "All Services", state.selectedService);
}

async function fetchUsage(serviceName) {
  const url = serviceName
    ? `/api/usage?service=${encodeURIComponent(serviceName)}`
    : "/api/usage";
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to load usage data (${response.status})`);
  }
  return response.json();
}

function computeServiceMetrics(records) {
  // Group strictly by exact service name without merging casing variants.
  const groups = new Map();
  for (const row of records) {
    if (!groups.has(row.service)) {
      groups.set(row.service, []);
    }
    groups.get(row.service).push(row);
  }

  const summaries = [];
  for (const [serviceName, rows] of groups.entries()) {
    const totalRequests = rows.reduce((sum, r) => sum + r.requests, 0);
    const totalErrors = rows.reduce((sum, r) => sum + r.errors, 0);
    const weightedErrorRate = totalRequests > 0 ? (totalErrors / totalRequests) * 100 : 0;
    const validP95 = rows.map((r) => r.p95_ms).filter((v) => v !== null);
    const avgP95 =
      validP95.length > 0
        ? validP95.reduce((sum, v) => sum + v, 0) / validP95.length
        : null;
    const validSpend = rows
      .filter((r) => r.cost_usd >= 0)
      .reduce((sum, r) => sum + r.cost_usd, 0);
    const negativeCost = rows
      .filter((r) => r.cost_usd < 0)
      .reduce((sum, r) => sum + r.cost_usd, 0);

    summaries.push({
      service: serviceName,
      record_count: rows.length,
      total_requests: totalRequests,
      total_errors: totalErrors,
      weighted_error_rate_pct: Number(weightedErrorRate.toFixed(2)),
      avg_p95_ms: avgP95 === null ? null : Number(avgP95.toFixed(2)),
      valid_spend_usd: Number(validSpend.toFixed(2)),
      negative_cost_usd: Number(negativeCost.toFixed(2)),
      hasCasingConflict: rows.some(
        (r) => r.flags && r.flags.includes("service_casing_conflict")
      ),
    });
  }
  return summaries;
}

function renderExecutiveOverview(payload) {
  const s = payload.summary;
  const scopeLabel = payload.service_filter || "All Services";
  els.scopePill.textContent = `Scope: ${scopeLabel}`;

  if (s.date_range) {
    els.dateRangeSubtitle.textContent = `${scopeLabel} · ${s.date_range.start} to ${s.date_range.end} (${formatInt(s.record_count)} records)`;
  } else {
    els.dateRangeSubtitle.textContent = `${scopeLabel} · No records`;
  }

  els.kpiRequests.textContent = formatInt(s.total_requests);
  els.kpiRequestsSub.textContent = `Sum across ${formatInt(s.record_count)} record(s)`;

  els.kpiErrors.textContent = formatInt(s.total_errors);
  els.kpiErrorsSub.textContent = `Failed requests in selected scope`;

  els.kpiErrorRate.textContent = `${s.weighted_error_rate_pct.toFixed(2)}%`;
  els.kpiErrorRateSub.textContent = `Weighted by total request volume`;

  els.kpiP95.textContent = s.avg_p95_ms === null ? "N/A" : `${s.avg_p95_ms.toFixed(1)} ms`;
  els.kpiP95Sub.textContent =
    s.missing_p95_count > 0
      ? `Per-record mean (excludes ${s.missing_p95_count} null; not global P95)`
      : "Mean of per-record p95_ms (not global P95)";

  els.kpiSpend.textContent = formatCurrency(s.valid_spend_usd);
  if (s.negative_cost_count > 0) {
    els.kpiSpendSub.textContent = `Excludes ${s.negative_cost_count} negative cost (${formatCurrency(
      s.negative_cost_usd
    )}) · Net ${formatCurrency(s.net_cost_usd)}`;
  } else {
    els.kpiSpendSub.textContent = "Non-negative spend across scope";
  }

  renderOpsManagerAnswers(payload);
}

function renderOpsManagerAnswers(payload) {
  els.opsAnswersGrid.innerHTML = "";
  const allPayload = state.allRecordsPayload || payload;
  const rows = computeServiceMetrics(allPayload.records || []);
  if (rows.length === 0) return;

  const topTraffic = [...rows].sort((a, b) => b.total_requests - a.total_requests)[0];
  const topErrors = [...rows].sort((a, b) => b.total_errors - a.total_errors)[0];
  const topCost = [...rows].sort((a, b) => b.valid_spend_usd - a.valid_spend_usd)[0];
  const alerts = (allPayload.trends && allPayload.trends.degradation_alerts) || [];
  const primaryAlert = alerts[0] || null;

  const cards = [
    {
      q: "Most Traffic",
      a: topTraffic.service,
      meta: `${formatInt(topTraffic.total_requests)} requests`,
      critical: false,
    },
    {
      q: "Most Errors",
      a: topErrors.service,
      meta: `${formatInt(topErrors.total_errors)} errors (${topErrors.weighted_error_rate_pct.toFixed(2)}%)`,
      critical: false,
    },
    {
      q: "Becoming Slower",
      a: primaryAlert ? primaryAlert.service : "None flagged",
      meta: primaryAlert
        ? `${primaryAlert.baseline_avg_p95_ms} → ${primaryAlert.recent_avg_p95_ms} ms avg p95`
        : "No >2x latency trend",
      critical: Boolean(primaryAlert),
    },
    {
      q: "Highest Spend",
      a: topCost.service,
      meta: `${formatCurrency(topCost.valid_spend_usd)} valid spend`,
      critical: false,
    },
    {
      q: "Investigate First",
      a: primaryAlert ? primaryAlert.service : topErrors.service,
      meta: primaryAlert
        ? `Peak ${primaryAlert.peak_error_rate_pct}% err on ${primaryAlert.peak_date}`
        : `Highest error volume`,
      critical: Boolean(primaryAlert),
    },
  ];

  for (const c of cards) {
    const div = document.createElement("div");
    div.className = `ops-answer-card ${c.critical ? "ops-critical" : ""}`.trim();
    const q = document.createElement("div");
    q.className = "ops-answer-q";
    q.textContent = c.q;
    const a = document.createElement("div");
    a.className = "ops-answer-a";
    a.textContent = c.a;
    const m = document.createElement("div");
    m.className = "ops-answer-meta";
    m.textContent = c.meta;
    div.append(q, a, m);
    els.opsAnswersGrid.appendChild(div);
  }
}

function formatDeltaText(baselineVal, recentVal, unit) {
  const diff = recentVal - baselineVal;
  const sign = diff >= 0 ? "+" : "";
  const absStr = `${sign}${diff.toFixed(2)} ${unit}`;
  if (baselineVal > 0) {
    const pct = (diff / baselineVal) * 100;
    const pctSign = pct >= 0 ? "+" : "";
    return `${absStr} (${pctSign}${pct.toFixed(1)}%)`;
  }
  return absStr;
}

function renderOperationalAlerts(payload) {
  els.alertsList.innerHTML = "";
  els.highlightsList.innerHTML = "";

  const trends = payload.trends || {};
  const alerts = trends.degradation_alerts || [];
  const highlights = trends.highlights || [];

  if (alerts.length === 0) {
    els.alertStatusBadge.className = "badge badge-ok";
    els.alertStatusBadge.textContent = "No Active Degradation Alerts";

    const okCard = document.createElement("div");
    okCard.className = "alert-card";
    const title = document.createElement("div");
    title.className = "alert-title";
    title.textContent = "No Abnormal Degradation Trend Detected";
    title.appendChild(createBadge("Healthy Trend", "badge-ok"));

    const detail = document.createElement("div");
    detail.className = "alert-detail";
    detail.textContent = payload.service_filter
      ? `No >2x error-rate or latency degradation trend detected for ${payload.service_filter}.`
      : "No service triggered a degradation trend alert.";

    okCard.append(title, detail);
    els.alertsList.appendChild(okCard);
  } else {
    els.alertStatusBadge.className = "badge badge-danger";
    els.alertStatusBadge.textContent = `${alerts.length} Critical Alert(s)`;

    for (const alert of alerts) {
      const card = document.createElement("div");
      card.className = "alert-card alert-danger";

      const title = document.createElement("div");
      title.className = "alert-title";
      const titleText = document.createElement("span");
      titleText.textContent = `Service: ${alert.service} — Sustained Error & Latency Spike`;

      const badgeGroup = document.createElement("div");
      badgeGroup.className = "alert-title-badges";
      badgeGroup.append(
        createBadge("Severity: CRITICAL", "badge-danger"),
        createBadge(`Peak: ${alert.peak_date}`, "badge-warn")
      );
      title.append(titleText, badgeGroup);

      const metrics = document.createElement("div");
      metrics.className = "alert-metrics-4";

      const addBox = (label, value) => {
        const box = document.createElement("div");
        box.className = "alert-metric-box";
        const l = document.createElement("div");
        l.className = "metric-box-label";
        l.textContent = label;
        const v = document.createElement("div");
        v.className = "metric-box-val";
        v.textContent = value;
        box.append(l, v);
        metrics.appendChild(box);
      };

      addBox(
        "Error Rate (Baseline → Recent)",
        `${alert.baseline_error_rate_pct}% → ${alert.recent_error_rate_pct}% (${formatDeltaText(
          alert.baseline_error_rate_pct,
          alert.recent_error_rate_pct,
          "pp"
        )})`
      );
      addBox(
        "Recorded P95 (Baseline → Recent)",
        `${alert.baseline_avg_p95_ms} ms → ${alert.recent_avg_p95_ms} ms (${formatDeltaText(
          alert.baseline_avg_p95_ms,
          alert.recent_avg_p95_ms,
          "ms"
        )})`
      );
      addBox("Peak Degradation Date", alert.peak_date);
      addBox(
        "Peak Day Observed",
        `${alert.peak_error_rate_pct}% err · ${
          alert.peak_p95_ms === null ? "N/A" : `${alert.peak_p95_ms} ms p95`
        }`
      );

      const detail = document.createElement("div");
      detail.className = "alert-detail";
      detail.textContent =
        `Recent 10-day error rate and average recorded P95 latency both more than doubled compared with the earlier baseline period, peaking on ${alert.peak_date}.`;

      const note = document.createElement("div");
      note.className = "alert-note";
      note.textContent =
        "Important: This dashboard detects abnormal performance trends from telemetry data; it does not determine the underlying root cause. Engineering investigation is required.";

      card.append(title, metrics, detail, note);
      els.alertsList.appendChild(card);
    }
  }

  for (const item of highlights) {
    if (item.type === "warning" && alerts.length > 0) continue;
    const card = document.createElement("div");
    card.className = "alert-card alert-info";
    const title = document.createElement("div");
    title.className = "alert-title";
    title.textContent = item.title;
    const detail = document.createElement("div");
    detail.className = "alert-detail";
    detail.textContent = item.detail;
    card.append(title, detail);
    els.highlightsList.appendChild(card);
  }
}

function positionTooltip(event, hostPanel) {
  const panelRect = hostPanel.getBoundingClientRect();
  const x = event.clientX - panelRect.left + 12;
  const y = event.clientY - panelRect.top - 12;
  const maxX = Math.max(8, panelRect.width - 210);
  els.chartTooltip.style.left = `${Math.max(8, Math.min(x, maxX))}px`;
  els.chartTooltip.style.top = `${Math.max(y, 8)}px`;
}

function showChartTooltip(event, lines) {
  const hostPanel = els.chartTooltip.parentElement;
  els.chartTooltip.innerHTML = "";
  lines.forEach((text, idx) => {
    const div = document.createElement("div");
    if (idx === 0) div.style.fontWeight = "700";
    div.textContent = text;
    els.chartTooltip.appendChild(div);
  });
  els.chartTooltip.classList.remove("hidden");
  positionTooltip(event, hostPanel);
}

function hideChartTooltip() {
  els.chartTooltip.classList.add("hidden");
}

function createSvgSkeleton(container, ariaLabel, yAxisColor, yAxisTitle, leftPad = 56) {
  container.innerHTML = "";
  const width = 440;
  const height = 220;
  const pad = { top: 18, right: 16, bottom: 38, left: leftPad };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const svgNS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(svgNS, "svg");
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  svg.setAttribute("class", "chart-svg");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", ariaLabel);

  const axisLabel = document.createElementNS(svgNS, "text");
  axisLabel.setAttribute("transform", `translate(13, ${pad.top + plotH / 2}) rotate(-90)`);
  axisLabel.setAttribute("text-anchor", "middle");
  axisLabel.setAttribute("font-size", "10");
  axisLabel.setAttribute("font-weight", "600");
  axisLabel.setAttribute("fill", yAxisColor);
  axisLabel.textContent = yAxisTitle;
  svg.appendChild(axisLabel);

  return { svg, svgNS, width, height, pad, plotW, plotH };
}

function renderDailyRequestsChart(series) {
  if (series.length === 0) {
    els.chartDailyRequests.innerHTML = '<p class="empty-state">No data available.</p>';
    return;
  }

  const { svg, svgNS, pad, plotW, plotH } = createSvgSkeleton(
    els.chartDailyRequests,
    "Daily request volume chart",
    "#2563eb",
    "Requests",
    58
  );

  const maxReq = Math.max(...series.map((d) => d.requests), 1);
  for (let i = 0; i <= 4; i++) {
    const ratio = i / 4;
    const y = pad.top + plotH - ratio * plotH;

    const line = document.createElementNS(svgNS, "line");
    line.setAttribute("x1", pad.left);
    line.setAttribute("x2", pad.left + plotW);
    line.setAttribute("y1", y);
    line.setAttribute("y2", y);
    line.setAttribute("stroke", "#e2e8f0");
    svg.appendChild(line);

    const lbl = document.createElementNS(svgNS, "text");
    lbl.setAttribute("x", pad.left - 6);
    lbl.setAttribute("y", y + 3.5);
    lbl.setAttribute("text-anchor", "end");
    lbl.setAttribute("font-size", "9.5");
    lbl.setAttribute("fill", "#64748b");
    lbl.textContent = formatCompactInt(Math.round(maxReq * ratio));
    svg.appendChild(lbl);
  }

  const slotW = plotW / series.length;
  const barW = Math.max(4, Math.min(18, slotW * 0.65));

  series.forEach((day, idx) => {
    const cx = pad.left + idx * slotW + slotW / 2;
    const barH = (day.requests / maxReq) * plotH;
    const barY = pad.top + plotH - barH;

    const rect = document.createElementNS(svgNS, "rect");
    rect.setAttribute("x", cx - barW / 2);
    rect.setAttribute("y", barY);
    rect.setAttribute("width", barW);
    rect.setAttribute("height", Math.max(barH, 1));
    rect.setAttribute("rx", "2");
    rect.setAttribute("fill", "#3b82f6");
    svg.appendChild(rect);

    const step = series.length <= 8 ? 1 : Math.ceil(series.length / 5);
    if (idx % step === 0 || idx === series.length - 1) {
      const xLbl = document.createElementNS(svgNS, "text");
      xLbl.setAttribute("x", cx);
      xLbl.setAttribute("y", pad.top + plotH + 16);
      xLbl.setAttribute("text-anchor", "middle");
      xLbl.setAttribute("font-size", "9.5");
      xLbl.setAttribute("fill", "#64748b");
      xLbl.textContent = day.date.slice(5);
      svg.appendChild(xLbl);
    }

    const hit = document.createElementNS(svgNS, "rect");
    hit.setAttribute("x", pad.left + idx * slotW);
    hit.setAttribute("y", pad.top);
    hit.setAttribute("width", slotW);
    hit.setAttribute("height", plotH);
    hit.setAttribute("fill", "transparent");
    hit.style.cursor = "crosshair";
    hit.addEventListener("mouseenter", (e) =>
      showChartTooltip(e, [
        day.date,
        `Requests: ${formatInt(day.requests)}`,
        `Errors: ${formatInt(day.errors)}`,
      ])
    );
    hit.addEventListener("mousemove", (e) =>
      positionTooltip(e, els.chartTooltip.parentElement)
    );
    hit.addEventListener("mouseleave", hideChartTooltip);
    svg.appendChild(hit);
  });

  els.chartDailyRequests.appendChild(svg);
}

function renderDailyErrorRateChart(series) {
  if (series.length === 0) {
    els.chartDailyErrorRate.innerHTML = '<p class="empty-state">No data available.</p>';
    return;
  }

  const { svg, svgNS, pad, plotW, plotH } = createSvgSkeleton(
    els.chartDailyErrorRate,
    "Daily weighted error rate chart",
    "#dc2626",
    "Error Rate (%)",
    56
  );

  const maxErr = Math.max(...series.map((d) => d.error_rate_pct), 0.5);
  for (let i = 0; i <= 4; i++) {
    const ratio = i / 4;
    const y = pad.top + plotH - ratio * plotH;

    const line = document.createElementNS(svgNS, "line");
    line.setAttribute("x1", pad.left);
    line.setAttribute("x2", pad.left + plotW);
    line.setAttribute("y1", y);
    line.setAttribute("y2", y);
    line.setAttribute("stroke", "#e2e8f0");
    svg.appendChild(line);

    const lbl = document.createElementNS(svgNS, "text");
    lbl.setAttribute("x", pad.left - 6);
    lbl.setAttribute("y", y + 3.5);
    lbl.setAttribute("text-anchor", "end");
    lbl.setAttribute("font-size", "9.5");
    lbl.setAttribute("fill", "#64748b");
    lbl.textContent = `${(maxErr * ratio).toFixed(2)}%`;
    svg.appendChild(lbl);
  }

  const slotW = plotW / series.length;
  const points = [];
  series.forEach((day, idx) => {
    const cx = pad.left + idx * slotW + slotW / 2;
    const y = pad.top + plotH - (day.error_rate_pct / maxErr) * plotH;
    points.push(`${cx},${y}`);

    const step = series.length <= 8 ? 1 : Math.ceil(series.length / 5);
    if (idx % step === 0 || idx === series.length - 1) {
      const xLbl = document.createElementNS(svgNS, "text");
      xLbl.setAttribute("x", cx);
      xLbl.setAttribute("y", pad.top + plotH + 16);
      xLbl.setAttribute("text-anchor", "middle");
      xLbl.setAttribute("font-size", "9.5");
      xLbl.setAttribute("fill", "#64748b");
      xLbl.textContent = day.date.slice(5);
      svg.appendChild(xLbl);
    }
  });

  if (points.length > 1) {
    const polyline = document.createElementNS(svgNS, "polyline");
    polyline.setAttribute("fill", "none");
    polyline.setAttribute("stroke", "#dc2626");
    polyline.setAttribute("stroke-width", "2.1");
    polyline.setAttribute("points", points.join(" "));
    svg.appendChild(polyline);
  }

  series.forEach((day, idx) => {
    const cx = pad.left + idx * slotW + slotW / 2;
    const y = pad.top + plotH - (day.error_rate_pct / maxErr) * plotH;

    const dot = document.createElementNS(svgNS, "circle");
    dot.setAttribute("cx", cx);
    dot.setAttribute("cy", y);
    dot.setAttribute("r", "2.8");
    dot.setAttribute("fill", "#dc2626");
    dot.setAttribute("stroke", "#ffffff");
    dot.setAttribute("stroke-width", "1");
    svg.appendChild(dot);

    const hit = document.createElementNS(svgNS, "rect");
    hit.setAttribute("x", pad.left + idx * slotW);
    hit.setAttribute("y", pad.top);
    hit.setAttribute("width", slotW);
    hit.setAttribute("height", plotH);
    hit.setAttribute("fill", "transparent");
    hit.style.cursor = "crosshair";
    hit.addEventListener("mouseenter", (e) =>
      showChartTooltip(e, [
        day.date,
        `Weighted Error Rate: ${day.error_rate_pct.toFixed(2)}%`,
        `Errors: ${formatInt(day.errors)} / ${formatInt(day.requests)}`,
      ])
    );
    hit.addEventListener("mousemove", (e) =>
      positionTooltip(e, els.chartTooltip.parentElement)
    );
    hit.addEventListener("mouseleave", hideChartTooltip);
    svg.appendChild(hit);
  });

  els.chartDailyErrorRate.appendChild(svg);
}

function renderDailyLatencyChart(series) {
  const validVals = series.map((d) => d.avg_p95_ms).filter((v) => v !== null);
  if (series.length === 0 || validVals.length === 0) {
    els.chartDailyLatency.innerHTML =
      '<p class="empty-state">No non-null recorded p95_ms data.</p>';
    return;
  }

  const { svg, svgNS, pad, plotW, plotH } = createSvgSkeleton(
    els.chartDailyLatency,
    "Daily average recorded p95 latency chart",
    "#d97706",
    "Avg Rec. P95 (ms)",
    58
  );

  const maxP95 = Math.max(...validVals, 50);
  for (let i = 0; i <= 4; i++) {
    const ratio = i / 4;
    const y = pad.top + plotH - ratio * plotH;

    const line = document.createElementNS(svgNS, "line");
    line.setAttribute("x1", pad.left);
    line.setAttribute("x2", pad.left + plotW);
    line.setAttribute("y1", y);
    line.setAttribute("y2", y);
    line.setAttribute("stroke", "#e2e8f0");
    svg.appendChild(line);

    const lbl = document.createElementNS(svgNS, "text");
    lbl.setAttribute("x", pad.left - 6);
    lbl.setAttribute("y", y + 3.5);
    lbl.setAttribute("text-anchor", "end");
    lbl.setAttribute("font-size", "9.5");
    lbl.setAttribute("fill", "#64748b");
    lbl.textContent = `${Math.round(maxP95 * ratio)}`;
    svg.appendChild(lbl);
  }

  const slotW = plotW / series.length;
  const segments = [];
  let currentSeg = [];

  series.forEach((day, idx) => {
    const cx = pad.left + idx * slotW + slotW / 2;
    if (day.avg_p95_ms !== null) {
      const y = pad.top + plotH - (day.avg_p95_ms / maxP95) * plotH;
      currentSeg.push(`${cx},${y}`);
    } else if (currentSeg.length > 0) {
      segments.push(currentSeg);
      currentSeg = [];
    }

    const step = series.length <= 8 ? 1 : Math.ceil(series.length / 5);
    if (idx % step === 0 || idx === series.length - 1) {
      const xLbl = document.createElementNS(svgNS, "text");
      xLbl.setAttribute("x", cx);
      xLbl.setAttribute("y", pad.top + plotH + 16);
      xLbl.setAttribute("text-anchor", "middle");
      xLbl.setAttribute("font-size", "9.5");
      xLbl.setAttribute("fill", "#64748b");
      xLbl.textContent = day.date.slice(5);
      svg.appendChild(xLbl);
    }
  });
  if (currentSeg.length > 0) segments.push(currentSeg);

  for (const seg of segments) {
    if (seg.length > 1) {
      const polyline = document.createElementNS(svgNS, "polyline");
      polyline.setAttribute("fill", "none");
      polyline.setAttribute("stroke", "#d97706");
      polyline.setAttribute("stroke-width", "2.1");
      polyline.setAttribute("points", seg.join(" "));
      svg.appendChild(polyline);
    }
  }

  series.forEach((day, idx) => {
    const cx = pad.left + idx * slotW + slotW / 2;
    if (day.avg_p95_ms !== null) {
      const y = pad.top + plotH - (day.avg_p95_ms / maxP95) * plotH;
      const dot = document.createElementNS(svgNS, "circle");
      dot.setAttribute("cx", cx);
      dot.setAttribute("cy", y);
      dot.setAttribute("r", "2.8");
      dot.setAttribute("fill", "#d97706");
      dot.setAttribute("stroke", "#ffffff");
      dot.setAttribute("stroke-width", "1");
      svg.appendChild(dot);
    }

    const hit = document.createElementNS(svgNS, "rect");
    hit.setAttribute("x", pad.left + idx * slotW);
    hit.setAttribute("y", pad.top);
    hit.setAttribute("width", slotW);
    hit.setAttribute("height", plotH);
    hit.setAttribute("fill", "transparent");
    hit.style.cursor = "crosshair";
    const p95Text =
      day.avg_p95_ms === null ? "null (missing p95_ms)" : `${day.avg_p95_ms.toFixed(1)} ms`;
    hit.addEventListener("mouseenter", (e) =>
      showChartTooltip(e, [
        day.date,
        `Avg Recorded P95: ${p95Text}`,
        `Requests: ${formatInt(day.requests)}`,
      ])
    );
    hit.addEventListener("mousemove", (e) =>
      positionTooltip(e, els.chartTooltip.parentElement)
    );
    hit.addEventListener("mouseleave", hideChartTooltip);
    svg.appendChild(hit);
  });

  els.chartDailyLatency.appendChild(svg);
}

function renderHorizontalComparisonChart(container, rows, metricKey, fillClass, formatter) {
  container.innerHTML = "";
  if (rows.length === 0) {
    container.innerHTML = '<p class="empty-state">No service data.</p>';
    return;
  }

  const sorted = [...rows].sort((a, b) => b[metricKey] - a[metricKey]);
  const maxVal = Math.max(...sorted.map((r) => r[metricKey]), 1);

  for (const item of sorted) {
    const row = document.createElement("div");
    row.className = "hbar-item";
    if (state.selectedService === item.service) {
      row.classList.add("hbar-active");
    } else if (state.selectedService) {
      row.classList.add("hbar-dimmed");
    }
    row.title = `${item.service}: ${formatter(item[metricKey])} (click to filter)`;
    row.addEventListener("click", () => {
      setServiceScope(state.selectedService === item.service ? "" : item.service);
    });

    const name = document.createElement("div");
    name.className = "hbar-name";
    name.textContent = item.service;

    const track = document.createElement("div");
    track.className = "hbar-track";
    const fill = document.createElement("div");
    fill.className = `hbar-fill ${fillClass}`;
    fill.style.width = `${Math.max((item[metricKey] / maxVal) * 100, 2)}%`;
    track.appendChild(fill);

    const val = document.createElement("div");
    val.className = "hbar-val";
    val.textContent = formatter(item[metricKey]);

    row.append(name, track, val);
    container.appendChild(row);
  }
}

function renderVisualAnalytics(payload) {
  const scopeLabel = payload.service_filter || "All Services";
  els.trendScopeSub.textContent = `Daily trends scoped to: ${scopeLabel}. Service comparisons highlight active selection.`;
  hideChartTooltip();

  const series = (payload.trends && payload.trends.daily_series) || [];
  renderDailyRequestsChart(series);
  renderDailyErrorRateChart(series);
  renderDailyLatencyChart(series);

  const compPayload = state.allRecordsPayload || payload;
  const svcRows = computeServiceMetrics(compPayload.records || []);
  renderHorizontalComparisonChart(
    els.chartSvcRequests,
    svcRows,
    "total_requests",
    "fill-blue",
    (v) => formatCompactInt(v)
  );
  renderHorizontalComparisonChart(
    els.chartSvcErrorRate,
    svcRows,
    "weighted_error_rate_pct",
    "fill-red",
    (v) => `${v.toFixed(2)}%`
  );
  renderHorizontalComparisonChart(
    els.chartSvcCost,
    svcRows,
    "valid_spend_usd",
    "fill-green",
    (v) => formatCurrency(v)
  );
}

function getServiceHealthStatus(item, alertServices) {
  if (alertServices.has(item.service)) {
    return { label: "Critical (Trend Alert)", badgeClass: "badge-danger" };
  }
  const errAbove = item.weighted_error_rate_pct >= state.thresholds.errorRatePct;
  const p95Above =
    item.avg_p95_ms !== null && item.avg_p95_ms >= state.thresholds.p95Ms;
  if (errAbove || p95Above) {
    return { label: "Warning (Above Threshold)", badgeClass: "badge-warn" };
  }
  return { label: "Healthy", badgeClass: "badge-ok" };
}

function renderServiceHealthTable() {
  els.healthTbody.innerHTML = "";
  const allPayload = state.allRecordsPayload || state.payload;
  if (!allPayload || !allPayload.records || allPayload.records.length === 0) {
    els.healthTbody.innerHTML =
      '<tr><td colspan="8" class="empty-state">No service comparison data.</td></tr>';
    return;
  }

  const alertServices = new Set(
    ((allPayload.trends && allPayload.trends.degradation_alerts) || []).map(
      (a) => a.service
    )
  );

  const sortKey = state.comparisonSort;
  const rows = computeServiceMetrics(allPayload.records);
  rows.sort((a, b) => (b[sortKey] ?? -1) - (a[sortKey] ?? -1));

  rows.forEach((item, idx) => {
    const tr = document.createElement("tr");
    tr.className = "clickable-row";
    if (state.selectedService === item.service) {
      tr.classList.add("row-active");
    }
    tr.addEventListener("click", () => {
      setServiceScope(state.selectedService === item.service ? "" : item.service);
    });

    const addCell = (text, className = "") => {
      const td = document.createElement("td");
      if (className) td.className = className;
      td.textContent = text;
      tr.appendChild(td);
      return td;
    };

    addCell(`#${idx + 1}`);

    const nameTd = document.createElement("td");
    const nameStrong = document.createElement("strong");
    nameStrong.textContent = item.service;
    nameTd.appendChild(nameStrong);
    if (item.hasCasingConflict) {
      nameTd.appendChild(document.createTextNode(" "));
      nameTd.appendChild(
        createBadge("Casing Variant", "badge-info", "Preserved separately without merging.")
      );
    }
    tr.appendChild(nameTd);

    addCell(formatInt(item.total_requests), "num");
    addCell(formatInt(item.total_errors), "num");
    addCell(
      `${item.weighted_error_rate_pct.toFixed(2)}%`,
      item.weighted_error_rate_pct >= state.thresholds.errorRatePct
        ? "num cell-high-err"
        : "num"
    );
    addCell(
      item.avg_p95_ms === null ? "N/A" : `${item.avg_p95_ms.toFixed(1)} ms`,
      "num"
    );

    const costTd = addCell(formatCurrency(item.valid_spend_usd), "num");
    if (item.negative_cost_usd < 0) {
      costTd.appendChild(document.createTextNode(" "));
      costTd.appendChild(
        createBadge(
          `${formatCurrency(item.negative_cost_usd)} neg`,
          "badge-warn",
          "Negative cost preserved separately from valid spend."
        )
      );
    }

    const health = getServiceHealthStatus(item, alertServices);
    const statusTd = document.createElement("td");
    statusTd.appendChild(createBadge(health.label, health.badgeClass));
    tr.appendChild(statusTd);

    els.healthTbody.appendChild(tr);
  });
}

function renderDataQuality(payload) {
  const dq = payload.data_quality;
  const records = payload.records || [];
  const scopeLabel = payload.service_filter || "All Services";
  els.qualityCounts.innerHTML = "";
  els.qualityGrid.innerHTML = "";

  const viewNegCost = records.filter((r) => r.cost_usd < 0).length;
  const viewNullP95 = records.filter((r) => r.p95_ms === null).length;
  const viewCasingConflicts = records.filter(
    (r) => r.flags && r.flags.includes("service_casing_conflict")
  ).length;

  els.qualityViewSummary.textContent =
    `Current scope (${scopeLabel}, ${formatInt(records.length)} records): ` +
    `${viewNegCost} negative cost · ${viewNullP95} null p95_ms · ` +
    `${viewCasingConflicts} casing-conflict record(s).`;

  els.qualityCounts.append(
    createBadge(`${dq.exact_duplicates_removed_count} duplicate removed`, "badge-muted"),
    createBadge(`${dq.casing_conflicts.length} casing conflict`, "badge-info"),
    createBadge(`${dq.negative_cost_count} negative cost`, "badge-warn"),
    createBadge(`${dq.null_p95_count} null p95`, "badge-muted"),
    createBadge(`${dq.out_of_order_count} out-of-order sorted`, "badge-muted")
  );

  const dupSample = dq.exact_duplicates_removed[0];
  const conflictVariants = dq.casing_conflicts
    .map((c) => c.variants.join(" vs "))
    .join("; ");
  const negList = dq.negative_cost_records
    .map((r) => `${r.date} ${r.service} (${formatCurrency(r.cost_usd)})`)
    .join(", ");
  const nullList = dq.null_p95_records
    .map((r) => `${r.date} ${r.service}`)
    .join(", ");

  const qualityItems = [
    {
      title: "Exact Duplicates Removed",
      badge: createBadge(`${dq.exact_duplicates_removed_count}`, "badge-muted"),
      desc: dupSample
        ? `Skipped ${dq.exact_duplicates_removed_count} identical row (${dupSample.date} ${dupSample.service}) so traffic and spend are not double-counted.`
        : "No exact duplicate rows found.",
    },
    {
      title: "Service Casing Conflicts",
      badge: createBadge(`${dq.casing_conflicts.length}`, "badge-info"),
      desc: conflictVariants
        ? `Kept ${conflictVariants} separate without silently merging, so conflicting rows remain auditable.`
        : "No casing conflicts detected.",
    },
    {
      title: "Negative Cost Entries",
      badge: createBadge(`${dq.negative_cost_count}`, "badge-warn"),
      desc: negList
        ? `Preserved ${negList} on the record and reported separately from Valid Spend.`
        : "No negative cost entries found.",
    },
    {
      title: "Missing P95 Values",
      badge: createBadge(`${dq.null_p95_count}`, "badge-muted"),
      desc: nullList
        ? `Kept p95_ms as null on ${nullList} and excluded them from latency averages.`
        : "No missing p95_ms values found.",
    },
    {
      title: "Out-of-Order Records",
      badge: createBadge(`${dq.out_of_order_count}`, "badge-muted"),
      desc:
        dq.out_of_order_count > 0
          ? `Detected ${dq.out_of_order_count} out-of-order source row and sorted records chronologically for charts and tables.`
          : "All source rows were chronologically ordered.",
    },
  ];

  for (const item of qualityItems) {
    const card = document.createElement("div");
    card.className = "quality-item-card";
    const top = document.createElement("div");
    top.className = "quality-item-top";
    const t = document.createElement("div");
    t.className = "quality-item-title";
    t.textContent = item.title;
    top.append(t, item.badge);
    const desc = document.createElement("div");
    desc.className = "quality-item-desc";
    desc.textContent = item.desc;
    card.append(top, desc);
    els.qualityGrid.appendChild(card);
  }
}

function populateTableFilterOptions(records) {
  const services = [...new Set(records.map((r) => r.service))].sort(
    (a, b) => a.toLowerCase().localeCompare(b.toLowerCase()) || a.localeCompare(b)
  );
  const regions = [...new Set(records.map((r) => r.region))].sort();

  const curSvc = state.tableFilters.service;
  els.tableServiceFilter.innerHTML = "";
  const allSvc = document.createElement("option");
  allSvc.value = "";
  allSvc.textContent = "All in Scope";
  els.tableServiceFilter.appendChild(allSvc);
  for (const s of services) {
    const opt = document.createElement("option");
    opt.value = s;
    opt.textContent = s;
    els.tableServiceFilter.appendChild(opt);
  }
  els.tableServiceFilter.value = services.includes(curSvc) ? curSvc : "";

  const curReg = state.tableFilters.region;
  els.tableRegionFilter.innerHTML = "";
  const allReg = document.createElement("option");
  allReg.value = "";
  allReg.textContent = "All Regions";
  els.tableRegionFilter.appendChild(allReg);
  for (const reg of regions) {
    const opt = document.createElement("option");
    opt.value = reg;
    opt.textContent = reg;
    els.tableRegionFilter.appendChild(opt);
  }
  els.tableRegionFilter.value = regions.includes(curReg) ? curReg : "";
}

function getFilteredTableRecords(records) {
  const { search, service, region, dateStart, dateEnd } = state.tableFilters;
  const searchTerm = search.trim().toLowerCase();

  return records.filter((row) => {
    if (searchTerm && !row.service.toLowerCase().includes(searchTerm)) return false;
    if (service && row.service !== service) return false;
    if (region && row.region !== region) return false;
    if (dateStart && row.date < dateStart) return false;
    if (dateEnd && row.date > dateEnd) return false;
    return true;
  });
}

function sortRecords(records) {
  const key = state.sortKey;
  const dir = state.sortDir === "asc" ? 1 : -1;

  return [...records].sort((a, b) => {
    const valA = a[key];
    const valB = b[key];

    if (valA === null && valB === null) return 0;
    if (valA === null) return 1;
    if (valB === null) return -1;

    if (typeof valA === "number" && typeof valB === "number") {
      return (valA - valB) * dir;
    }
    return String(valA).localeCompare(String(valB)) * dir;
  });
}

function updateSortIndicators() {
  els.sortableHeaders.forEach((th) => {
    const ind = th.querySelector(".sort-ind");
    if (th.dataset.sort === state.sortKey) {
      ind.textContent = state.sortDir === "asc" ? "▲" : "▼";
    } else {
      ind.textContent = "";
    }
  });
}

function renderTable() {
  const rawRecords = (state.payload && state.payload.records) || [];
  const filtered = getFilteredTableRecords(rawRecords);
  const sorted = sortRecords(filtered);

  const total = sorted.length;
  const size = state.pageSize;
  const totalPages = size === 0 ? 1 : Math.max(1, Math.ceil(total / size));
  if (state.page > totalPages) state.page = totalPages;

  const startIdx = size === 0 ? 0 : (state.page - 1) * size;
  const endIdx = size === 0 ? total : Math.min(startIdx + size, total);
  const pageRows = sorted.slice(startIdx, endIdx);

  els.usageTbody.innerHTML = "";
  els.tableCountSub.textContent =
    total === rawRecords.length
      ? `Showing ${formatInt(total)} record(s)`
      : `Showing ${formatInt(total)} filtered of ${formatInt(rawRecords.length)} record(s)`;
  updateSortIndicators();

  els.pageRangeText.textContent =
    total === 0 ? "0–0 of 0" : `${startIdx + 1}–${endIdx} of ${formatInt(total)}`;
  els.pageNumberText.textContent = `Page ${state.page} of ${totalPages}`;
  els.prevPageBtn.disabled = state.page <= 1;
  els.nextPageBtn.disabled = state.page >= totalPages;

  if (pageRows.length === 0) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = 9;
    td.className = "empty-state";
    td.textContent = "No usage records match the current filters.";
    tr.appendChild(td);
    els.usageTbody.appendChild(tr);
    return;
  }

  for (const row of pageRows) {
    const tr = document.createElement("tr");
    if (row.cost_usd < 0) {
      tr.classList.add("row-negative");
    } else if (row.flags && row.flags.length > 0) {
      tr.classList.add("row-flagged");
    }

    const addCell = (text, className = "") => {
      const td = document.createElement("td");
      if (className) td.className = className;
      td.textContent = text;
      tr.appendChild(td);
    };

    addCell(row.date);
    addCell(row.service);
    addCell(row.region);
    addCell(formatInt(row.requests), "num");
    addCell(formatInt(row.errors), "num");
    addCell(
      `${row.error_rate_pct.toFixed(2)}%`,
      row.error_rate_pct >= 2.0 ? "num cell-high-err" : "num"
    );

    if (row.p95_ms === null) {
      const td = document.createElement("td");
      td.className = "num";
      td.appendChild(createBadge("null", "badge-muted", "Source p95_ms is null"));
      tr.appendChild(td);
    } else {
      addCell(formatInt(row.p95_ms), "num");
    }

    addCell(
      formatCurrency(row.cost_usd),
      row.cost_usd < 0 ? "num cell-negative" : "num"
    );

    const flagsTd = document.createElement("td");
    flagsTd.className = "flags-cell";
    const flags = row.flags || [];
    if (flags.length === 0) {
      const dash = document.createElement("span");
      dash.className = "cell-muted";
      dash.textContent = "—";
      flagsTd.appendChild(dash);
    } else {
      for (const flag of flags) {
        if (flag === "negative_cost") {
          flagsTd.appendChild(
            createBadge(
              "Negative Cost",
              "badge-warn",
              "Negative cost preserved separately from valid spend."
            )
          );
        } else if (flag === "service_casing_conflict") {
          flagsTd.appendChild(
            createBadge(
              "Casing Conflict",
              "badge-info",
              "Original service casing preserved without merging."
            )
          );
        } else if (flag === "missing_p95") {
          flagsTd.appendChild(
            createBadge(
              "Missing P95",
              "badge-muted",
              "p95_ms is null in source data and excluded from latency mean."
            )
          );
        } else {
          flagsTd.appendChild(createBadge(flag, "badge-muted"));
        }
      }
    }
    tr.appendChild(flagsTd);

    els.usageTbody.appendChild(tr);
  }
}

async function setServiceScope(serviceName) {
  state.selectedService = serviceName;
  els.serviceFilter.value = serviceName;
  els.trendServiceFilter.value = serviceName;
  state.tableFilters.service = "";
  state.page = 1;
  await loadDashboard();
}

async function loadDashboard() {
  const reqId = ++state.requestId;
  clearError();
  setLoading(true);

  try {
    const payload = await fetchUsage(state.selectedService);
    if (reqId !== state.requestId) return;

    state.payload = payload;
    if (!state.selectedService) {
      state.allRecordsPayload = payload;
    } else if (!state.allRecordsPayload) {
      state.allRecordsPayload = await fetchUsage("");
      if (reqId !== state.requestId) return;
    }

    renderExecutiveOverview(payload);
    renderOperationalAlerts(payload);
    renderVisualAnalytics(payload);
    renderServiceHealthTable();
    renderDataQuality(payload);
    populateTableFilterOptions(payload.records || []);
    renderTable();
  } catch (err) {
    if (reqId === state.requestId) {
      showError(err.message || "Unexpected error loading dashboard data.");
    }
  } finally {
    if (reqId === state.requestId) {
      setLoading(false);
    }
  }
}

function resetTableFilters() {
  state.tableFilters = {
    search: "",
    service: "",
    region: "",
    dateStart: "",
    dateEnd: "",
  };
  els.tableSearch.value = "";
  els.tableServiceFilter.value = "";
  els.tableRegionFilter.value = "";
  els.tableDateStart.value = "";
  els.tableDateEnd.value = "";
  state.page = 1;
  renderTable();
}

async function init() {
  els.serviceFilter.addEventListener("change", (e) => setServiceScope(e.target.value));
  els.trendServiceFilter.addEventListener("change", (e) => setServiceScope(e.target.value));

  els.refreshBtn.addEventListener("click", async () => {
    state.allRecordsPayload = null;
    setLoading(true);
    clearError();
    try {
      await fetchServices();
      await loadDashboard();
    } catch (err) {
      showError(err.message || "Failed to refresh dashboard.");
      setLoading(false);
    }
  });

  els.comparisonSort.addEventListener("change", (e) => {
    state.comparisonSort = e.target.value;
    renderServiceHealthTable();
  });

  els.threshErr.addEventListener("input", (e) => {
    const val = Number(e.target.value);
    state.thresholds.errorRatePct = Number.isFinite(val) && val >= 0 ? val : 1.0;
    renderServiceHealthTable();
  });

  els.threshP95.addEventListener("input", (e) => {
    const val = Number(e.target.value);
    state.thresholds.p95Ms = Number.isFinite(val) && val >= 0 ? val : 500;
    renderServiceHealthTable();
  });

  els.tableSearch.addEventListener("input", (e) => {
    state.tableFilters.search = e.target.value;
    state.page = 1;
    renderTable();
  });

  els.tableServiceFilter.addEventListener("change", (e) => {
    state.tableFilters.service = e.target.value;
    state.page = 1;
    renderTable();
  });

  els.tableRegionFilter.addEventListener("change", (e) => {
    state.tableFilters.region = e.target.value;
    state.page = 1;
    renderTable();
  });

  els.tableDateStart.addEventListener("change", (e) => {
    state.tableFilters.dateStart = e.target.value;
    state.page = 1;
    renderTable();
  });

  els.tableDateEnd.addEventListener("change", (e) => {
    state.tableFilters.dateEnd = e.target.value;
    state.page = 1;
    renderTable();
  });

  els.tableResetBtn.addEventListener("click", resetTableFilters);

  els.pageSizeSelect.addEventListener("change", (e) => {
    state.pageSize = Number(e.target.value);
    state.page = 1;
    renderTable();
  });

  els.prevPageBtn.addEventListener("click", () => {
    if (state.page > 1) {
      state.page -= 1;
      renderTable();
    }
  });

  els.nextPageBtn.addEventListener("click", () => {
    state.page += 1;
    renderTable();
  });

  els.sortableHeaders.forEach((th) => {
    th.addEventListener("click", () => {
      const key = th.dataset.sort;
      if (state.sortKey === key) {
        state.sortDir = state.sortDir === "asc" ? "desc" : "asc";
      } else {
        state.sortKey = key;
        state.sortDir =
          key === "date" || key === "service" || key === "region" ? "asc" : "desc";
      }
      state.page = 1;
      renderTable();
    });
  });

  setLoading(true);
  try {
    await fetchServices();
    await loadDashboard();
  } catch (err) {
    showError(err.message || "Failed to initialize dashboard.");
    setLoading(false);
  }
}

document.addEventListener("DOMContentLoaded", init);
