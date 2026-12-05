import test from "node:test";
import assert from "node:assert/strict";
import { parseChartSpec, renderChartMarkup } from "./artifact-chart.mjs";

test("parses and renders a bounded multi-series bar chart", () => {
  const spec = parseChartSpec(JSON.stringify({
    type: "bar",
    title: "Quarterly revenue",
    description: "Revenue by quarter",
    labels: ["Q1", "Q2", "Q3"],
    series: [
      { name: "2025", values: [12, 18, 21] },
      { name: "2026", values: [14, 19, 24] },
    ],
  }));
  assert.equal(spec.type, "bar");
  const html = renderChartMarkup(spec);
  assert.match(html, /<svg/);
  assert.match(html, /role="img"/);
  assert.match(html, /Quarterly revenue/);
  assert.match(html, /chart-bar chart-series-0/);
  assert.match(html, /chart-series-1/);
  assert.match(html, /View data table/);
  assert.match(html, /Revenue by quarter/);
});

test("parses common chart data rows and renders a line chart", () => {
  const spec = parseChartSpec({
    chartType: "line",
    xKey: "month",
    series: [{ dataKey: "orders", label: "Orders" }],
    data: [{ month: "Jan", orders: 4 }, { month: "Feb", orders: 8 }, { month: "Mar", orders: 6 }],
  });
  assert.equal(spec.type, "line");
  assert.deepEqual(spec.labels, ["Jan", "Feb", "Mar"]);
  assert.deepEqual(spec.series[0].values, [4, 8, 6]);
  assert.match(renderChartMarkup(spec), /<polyline/);
  assert.match(renderChartMarkup(spec), /chart-point/);
});

test("renders area, pie, and donut charts with bounded values", () => {
  const area = parseChartSpec({ type: "area", labels: ["Jan", "Feb", "Mar"], series: [{ name: "Signups", values: [2, 5, 4] }] });
  assert.equal(area.type, "area");
  assert.match(renderChartMarkup(area), /chart-area/);

  const pie = parseChartSpec({ type: "pie", title: "Traffic sources", labels: ["Search", "Direct", "Referral"], values: [60, 25, 15] });
  assert.equal(pie.type, "pie");
  assert.match(renderChartMarkup(pie), /chart-slice-0/);
  assert.match(renderChartMarkup(pie), /Search/);
  assert.match(renderChartMarkup(pie), /60\.0%/);

  const donut = parseChartSpec({ type: "doughnut", title: "Share", labels: ["A", "B"], values: [3, 7] });
  assert.equal(donut.type, "donut");
  assert.match(renderChartMarkup(donut), /chart-donut-total/);
  assert.equal(parseChartSpec({ type: "pie", labels: ["A", "B"], values: [-1, 2] }), null);
  assert.equal(parseChartSpec({ type: "pie", labels: ["A", "B"], series: [{ values: [1, 2] }, { values: [3, 4] }] }), null);
});

test("rejects malformed, unsupported, non-finite, and mismatched chart specifications", () => {
  assert.equal(parseChartSpec("{"), null);
  assert.equal(parseChartSpec(JSON.stringify({ type: "radar", labels: ["a", "b"], values: [1, 2] })), null);
  assert.equal(parseChartSpec(JSON.stringify({ type: "bar", labels: ["a", "b"], values: [1, "nope"] })), null);
  assert.equal(parseChartSpec(JSON.stringify({ type: "line", labels: ["a", "b", "c"], series: [{ values: [1, 2] }] })), null);
  assert.equal(parseChartSpec("x".repeat(24_001)), null);
  assert.equal(renderChartMarkup(null), "");
});

test("escapes all user-controlled chart text rather than treating it as markup", () => {
  const spec = parseChartSpec({
    type: "bar",
    title: '<img src=x onerror="alert(1)">',
    labels: ["<script>", "safe"],
    series: [{ name: "<svg onload=alert(1)>", values: [1, 2] }],
  });
  const html = renderChartMarkup(spec);
  assert.match(html, /&lt;img/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /&lt;svg/);
  assert.doesNotMatch(html, /<script\b|<img\b|<svg\b[^>]*\bonload=/i);
});

test("caps category and series counts to a predictable rendering budget", () => {
  const labels = Array.from({ length: 30 }, (_, i) => "Label " + i);
  const series = Array.from({ length: 8 }, (_, i) => ({ name: "Series " + i, values: labels.map((_, j) => j + i) }));
  const spec = parseChartSpec({ type: "line", labels, series });
  assert.equal(spec.labels.length, 18);
  assert.equal(spec.series.length, 4);
});
