const MAX_SOURCE_LENGTH = 24_000;
const MAX_LABELS = 18;
const MAX_SERIES = 4;
const MAX_ABSOLUTE_VALUE = 1e15;

const clean = (value) => String(value ?? "").trim();
const boundedText = (value, max = 120) => clean(value).slice(0, max);

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character]);
}

function numericValue(value) {
  if (value === null || value === undefined || value === "" || typeof value === "boolean") return null;
  const number = Number(value);
  return Number.isFinite(number) && Math.abs(number) <= MAX_ABSOLUTE_VALUE ? number : null;
}

function compactNumber(value) {
  const absolute = Math.abs(value);
  if (absolute >= 1_000_000) return (value / 1_000_000).toFixed(1).replace(/\.0$/, "") + "M";
  if (absolute >= 1_000) return (value / 1_000).toFixed(1).replace(/\.0$/, "") + "K";
  return Number.isInteger(value) ? String(value) : Number(value).toFixed(1);
}

function pieSlicePath(cx, cy, outerRadius, innerRadius, startAngle, endAngle) {
  const span = endAngle - startAngle;
  const point = (radius, angle) => [cx + radius * Math.cos(angle), cy + radius * Math.sin(angle)];
  const [x1, y1] = point(outerRadius, startAngle);
  const [x2, y2] = point(outerRadius, endAngle);
  const largeArc = span > Math.PI ? 1 : 0;
  if (span >= Math.PI * 2 - 1e-5) {
    const middle = startAngle + Math.PI;
    const [xm, ym] = point(outerRadius, middle);
    if (innerRadius > 0) {
      const [ix1, iy1] = point(innerRadius, startAngle);
      const [ixm, iym] = point(innerRadius, middle);
      const [ix2, iy2] = point(innerRadius, endAngle);
      return `M ${x1} ${y1} A ${outerRadius} ${outerRadius} 0 1 1 ${xm} ${ym} A ${outerRadius} ${outerRadius} 0 1 1 ${x2} ${y2} L ${ix2} ${iy2} A ${innerRadius} ${innerRadius} 0 1 0 ${ixm} ${iym} A ${innerRadius} ${innerRadius} 0 1 0 ${ix1} ${iy1} Z`;
    }
    return `M ${cx} ${cy} L ${x1} ${y1} A ${outerRadius} ${outerRadius} 0 1 1 ${xm} ${ym} A ${outerRadius} ${outerRadius} 0 1 1 ${x2} ${y2} Z`;
  }
  if (innerRadius > 0) {
    const [ix2, iy2] = point(innerRadius, endAngle);
    const [ix1, iy1] = point(innerRadius, startAngle);
    return `M ${x1} ${y1} A ${outerRadius} ${outerRadius} 0 ${largeArc} 1 ${x2} ${y2} L ${ix2} ${iy2} A ${innerRadius} ${innerRadius} 0 ${largeArc} 0 ${ix1} ${iy1} Z`;
  }
  return `M ${cx} ${cy} L ${x1} ${y1} A ${outerRadius} ${outerRadius} 0 ${largeArc} 1 ${x2} ${y2} Z`;
}

export function parseChartSpec(source) {
  try {
    if (typeof source === "string" && source.length > MAX_SOURCE_LENGTH) return null;
    const raw = typeof source === "string" ? JSON.parse(source) : source;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;

    const rawType = clean(raw.type || raw.chartType || raw.graphType).toLowerCase();
    const normalizedType = rawType === "doughnut" ? "donut" : rawType;
    const type = ["bar", "line", "area", "pie", "donut"].includes(normalizedType) ? normalizedType : null;
    if (!type) return null;

    const dataRows = Array.isArray(raw.data) ? raw.data.slice(0, MAX_LABELS) : [];
    const xKey = clean(raw.xKey || raw.labelKey || "label");
    const sourceLabels = Array.isArray(raw.labels)
      ? raw.labels
      : dataRows.map((row, index) => row?.[xKey] ?? row?.label ?? row?.name ?? String(index + 1));
    const labels = sourceLabels.slice(0, MAX_LABELS).map((label, index) => boundedText(label ?? String(index + 1), 52));
    if (labels.length < 2 || labels.some((label) => !label)) return null;

    let sourceSeries = Array.isArray(raw.series) ? raw.series : [];
    if (!sourceSeries.length && Array.isArray(raw.values)) {
      sourceSeries = [{ name: raw.label || raw.seriesName || "Value", values: raw.values }];
    }
    sourceSeries = sourceSeries.slice(0, MAX_SERIES);
    if (!sourceSeries.length) return null;

    const series = sourceSeries.map((item, index) => {
      const values = Array.isArray(item?.values)
        ? item.values
        : item?.dataKey && dataRows.length
          ? dataRows.map((row) => row?.[item.dataKey])
          : [];
      if (values.length < labels.length) return null;
      const normalized = values.slice(0, labels.length).map(numericValue);
      if (normalized.some((value) => value === null)) return null;
      return {
        name: boundedText(item?.name || item?.label || item?.dataKey || ("Series " + (index + 1)), 48) || ("Series " + (index + 1)),
        values: normalized,
      };
    });
    if (series.some((item) => !item)) return null;
    if (type === "pie" || type === "donut") {
      const total = series.length === 1 ? series[0].values.reduce((sum, value) => sum + value, 0) : 0;
      if (series.length !== 1 || series[0].values.some((value) => value < 0) || !Number.isFinite(total) || total <= 0) return null;
    }

    const allValues = series.flatMap((item) => item.values);
    let min = Math.min(0, ...allValues);
    let max = Math.max(0, ...allValues);
    if (min === max) {
      min = min === 0 ? 0 : min - Math.abs(min) * 0.1;
      max = max === 0 ? 1 : max + Math.abs(max) * 0.1;
    } else {
      const pad = (max - min) * 0.06;
      min = min < 0 ? min - pad : 0;
      max += pad;
    }

    return {
      type,
      title: boundedText(raw.title || raw.name || "Chart", 120) || "Chart",
      description: boundedText(raw.description || raw.subtitle || "", 260),
      xAxisLabel: boundedText(raw.xAxisLabel || "", 56),
      yAxisLabel: boundedText(raw.yAxisLabel || raw.axisLabel || "", 56),
      valuePrefix: boundedText(raw.valuePrefix || "", 12),
      valueSuffix: boundedText(raw.valueSuffix || "", 12),
      labels,
      series,
      min,
      max,
    };
  } catch {
    return null;
  }
}

export function renderChartMarkup(spec) {
  if (!spec || !["bar", "line", "area", "pie", "donut"].includes(spec.type) ||
      !Array.isArray(spec.labels) || spec.labels.length < 2 ||
      !Array.isArray(spec.series) || !spec.series.length) return "";

  const width = 720;
  const height = 310;
  const left = 66;
  const right = 20;
  const top = 22;
  const bottom = spec.xAxisLabel ? 72 : 56;
  const plotWidth = width - left - right;
  const plotHeight = height - top - bottom;
  const range = Math.max(1e-9, spec.max - spec.min);
  const xFor = (index) => left + plotWidth * (index + 0.5) / spec.labels.length;
  const yFor = (value) => top + plotHeight - ((value - spec.min) / range) * plotHeight;
  const zeroY = yFor(0);
  const id = "forgelink-chart-" + (++renderChartMarkup.sequence);
  const colors = ["var(--fl-accent)", "var(--fl-info)", "var(--fl-success)", "var(--fl-warning)"];
  const parts = [
    '<figure class="content-block artifact-chart-card">',
    '<div class="artifact-chart-header"><div><div class="section-kicker">CHART</div>',
    '<h3>', escapeHtml(spec.title), '</h3>',
    spec.description ? '<p>' + escapeHtml(spec.description) + '</p>' : "",
    '</div><div class="chart-legend" aria-label="Chart legend">',
  ];

  if (spec.type === "pie" || spec.type === "donut") {
    const values = spec.series[0].values;
    const total = values.reduce((sum, value) => sum + value, 0);
    spec.labels.forEach((label, index) => {
      const percentage = values[index] / total * 100;
      parts.push('<span><i class="chart-swatch chart-swatch-', index % 4, '" aria-hidden="true"></i>',
        escapeHtml(label), ' · ', percentage.toFixed(1).replace(/\.0$/, ""), '%</span>');
    });
  } else {
    spec.series.forEach((series, index) => {
      parts.push('<span><i class="chart-swatch chart-swatch-', index, '" aria-hidden="true"></i>',
        escapeHtml(series.name), '</span>');
    });
  }
  parts.push('</div></div><svg class="artifact-chart" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ',
    width, ' ', height, '" role="img" aria-labelledby="', id, '-title ', id, '-description">',
    '<title id="', id, '-title">', escapeHtml(spec.title), '</title>',
    '<desc id="', id, '-description">', escapeHtml(spec.description || ("A " + spec.type + " chart with " + spec.labels.length + " categories and " + spec.series.length + " data series.")), '</desc>');

  if (spec.type === "pie" || spec.type === "donut") {
    const values = spec.series[0].values;
    const total = values.reduce((sum, value) => sum + value, 0);
    const cx = 360, cy = 154, radius = 112;
    const innerRadius = spec.type === "donut" ? 62 : 0;
    let angle = -Math.PI / 2;
    values.forEach((value, index) => {
      if (value <= 0) return;
      const nextAngle = angle + value / total * Math.PI * 2;
      const path = pieSlicePath(cx, cy, radius, innerRadius, angle, nextAngle);
      parts.push('<path class="chart-slice chart-slice-', index % 4, '" d="', path,
        '" stroke="var(--fl-surface-strong)" stroke-width="2"><title>',
        escapeHtml(spec.labels[index] + ": " + value + " (" + (value / total * 100).toFixed(1) + "%)"),
        '</title></path>');
      angle = nextAngle;
    });
    if (spec.type === "donut") {
      parts.push('<text class="chart-donut-kicker" x="', cx, '" y="', cy - 5,
        '" text-anchor="middle">TOTAL</text><text class="chart-donut-total" x="', cx, '" y="', cy + 20,
        '" text-anchor="middle">', escapeHtml(spec.valuePrefix + compactNumber(total) + spec.valueSuffix), '</text>');
    }
  } else {
    parts.push('<g class="chart-grid">');
  for (let tickIndex = 0; tickIndex <= 4; tickIndex += 1) {
    const ratio = tickIndex / 4;
    const y = top + plotHeight * ratio;
    const value = spec.max - range * ratio;
    parts.push('<line x1="', left, '" y1="', y, '" x2="', width - right,
      '" y2="', y, '"></line><text x="', left - 10, '" y="', y + 4,
      '" text-anchor="end">', escapeHtml(spec.valuePrefix + compactNumber(value) + spec.valueSuffix), '</text>');
  }
  parts.push('</g><line class="chart-axis" x1="', left, '" y1="', top,
    '" x2="', left, '" y2="', top + plotHeight, '"></line>');

  if (spec.type === "bar") {
    const groupWidth = (plotWidth / spec.labels.length) * 0.72;
    const barWidth = groupWidth / spec.series.length;
    spec.series.forEach((series, seriesIndex) => {
      series.values.forEach((value, valueIndex) => {
        const x = xFor(valueIndex) - groupWidth / 2 + seriesIndex * barWidth + 1;
        const valueY = yFor(value);
        const rectY = Math.min(valueY, zeroY);
        const rectHeight = Math.max(1, Math.abs(zeroY - valueY));
        parts.push('<rect class="chart-bar chart-series-', seriesIndex,
          '" x="', x, '" y="', rectY, '" width="', Math.max(1, barWidth - 2),
          '" height="', rectHeight, '" rx="3"><title>',
          escapeHtml(spec.labels[valueIndex] + " · " + series.name + ": " + value),
          '</title></rect>');
      });
    });
  } else {
    spec.series.forEach((series, seriesIndex) => {
      if (spec.type === "area") {
        const areaPoints = [xFor(0) + "," + zeroY,
          ...series.values.map((value, index) => xFor(index) + "," + yFor(value)),
          xFor(series.values.length - 1) + "," + zeroY].join(" ");
        parts.push('<polygon class="chart-area chart-series-', seriesIndex, '" points="', areaPoints, '"></polygon>');
      }
      const points = series.values.map((value, index) => xFor(index) + "," + yFor(value)).join(" ");
      parts.push('<polyline class="chart-line chart-series-', seriesIndex, '" points="', points, '"></polyline>');
      series.values.forEach((value, index) => {
        parts.push('<circle class="chart-point chart-series-', seriesIndex,
          '" cx="', xFor(index), '" cy="', yFor(value), '" r="4"><title>',
          escapeHtml(spec.labels[index] + " · " + series.name + ": " + value),
          '</title></circle>');
      });
    });
  }

  spec.labels.forEach((label, index) => {
    const shortLabel = label.length > 16 ? label.slice(0, 15) + "…" : label;
    parts.push('<text class="chart-axis-label" x="', xFor(index), '" y="', top + plotHeight + 20,
      '" text-anchor="middle"><title>', escapeHtml(label), '</title>',
      escapeHtml(shortLabel), '</text>');
  });
  if (spec.xAxisLabel) parts.push('<text class="chart-axis-label" x="', left + plotWidth / 2,
    '" y="', height - 8, '" text-anchor="middle">', escapeHtml(spec.xAxisLabel), '</text>');
  if (spec.yAxisLabel) parts.push('<text class="chart-axis-label" transform="translate(16 ',
    top + plotHeight / 2, ') rotate(-90)" text-anchor="middle">', escapeHtml(spec.yAxisLabel), '</text>');
  }
  parts.push('</svg>');

  const columnHeadings = ['Category', ...spec.series.map((item) => item.name)];
  parts.push('<details class="chart-data-details"><summary>View data table</summary><div class="table-scroll"><table><thead><tr>',
    columnHeadings.map((heading) => '<th>' + escapeHtml(heading) + '</th>').join(""),
    '</tr></thead><tbody>');
  spec.labels.forEach((label, index) => {
    parts.push('<tr><th scope="row">', escapeHtml(label), '</th>');
    spec.series.forEach((series) => parts.push('<td>', escapeHtml(spec.valuePrefix + String(series.values[index]) + spec.valueSuffix), '</td>'));
    parts.push('</tr>');
  });
  parts.push('</tbody></table></div></details></figure>');
  return parts.join("");
}
renderChartMarkup.sequence = 0;
