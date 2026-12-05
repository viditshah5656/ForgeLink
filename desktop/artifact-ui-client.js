import { App } from "@modelcontextprotocol/ext-apps";
import { jsPDF } from "jspdf";
import { marked } from "marked";
import { parseChartSpec as parseBoundedChartSpec, renderChartMarkup } from "./artifact-chart.mjs";
import { visibleArtifactMetadata } from "./artifact-metadata.mjs";

const root = document.getElementById("root");
let currentArtifact = null;
let currentArtifactIdentity = "";
let latestArtifactItem = null;
let latestArtifactPayload = null;
let latestArtifactMetadata = {};
let selectedArtifactRevision = null;
let selectedArtifactDocument = null;
let revisionActionActive = false;
let revisionActionError = "";
let artifactExpanded = false;
let displayMode = "inline";
let expandedBeforeFullscreen = false;
let pendingFullscreenPreviousExpanded = null;
let feedbackTimer = null;
let appConnected = false;
let sizeReportFrame = 0;
let linkedWorkflow = null;
let linkedWorkflowArtifactIdentity = "";
let workflowLookupActive = false;
let workflowActionActive = false;
let workflowActionError = "";
let artifactHydrationId = "";
let currentAccessRequest = null;
let accessActionActive = false;
let accessActionError = "";
let accessRiskConfirmed = false;
let currentMaintenanceRequest = null;
let maintenanceActionActive = false;
let maintenanceActionError = "";
let currentPermissionRequest = null;
let permissionChallenge = "";
let permissionActionActive = false;
let permissionActionError = "";
let permissionRiskConfirmed = false;
const artifactImageCache = new Map();
const MAX_ARTIFACT_IMAGES_PER_DOCUMENT = 12;
const MAX_ARTIFACT_IMAGE_CACHE_ENTRIES = 8;

function parseChartSpec(source) {
  return parseBoundedChartSpec(source);
}

function renderArtifactChart(specOrSource) {
  const spec = typeof specOrSource === "string" ? parseChartSpec(specOrSource) : specOrSource;
  return renderChartMarkup(spec);
}

const esc = (value) =>
  String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[char]);

const clean = (value) => value === undefined || value === null ? "" : String(value).trim();
const humanize = (value) => clean(value).replace(/[-_]+/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());

const formatDate = (value) => {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
};

function icon(name) {
  const paths = {
    check: '<path d="M20 6 9 17l-5-5"/>',
    x: '<path d="m18 6-12 12M6 6l12 12"/>',
    shield: '<path d="M12 3 5 6v5c0 4.8 2.8 8.1 7 10 4.2-1.9 7-5.2 7-10V6l-7-3Z"/><path d="m9 12 2 2 4-4"/>',
    document: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v5h5M9 12h6M9 16h6"/>',
    evidence: '<circle cx="11" cy="11" r="6"/><path d="m16 16 4 4M8 11l2 2 4-4"/>',
    arrow: '<path d="M5 12h14M14 7l5 5-5 5"/>',
    alert: '<path d="M12 3 2.8 20h18.4L12 3Z"/><path d="M12 9v4M12 17h.01"/>',
    terminal: '<path d="m5 7 4 4-4 4M11 17h7"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 10v6M12 7h.01"/>',
    sparkle: '<path d="m12 3 1.6 4.4L18 9l-4.4 1.6L12 15l-1.6-4.4L6 9l4.4-1.6L12 3Z"/><path d="m18 15 .8 2.2L21 18l-2.2.8L18 21l-.8-2.2L15 18l2.2-.8L18 15Z"/>',
    external: '<path d="M14 4h6v6"/><path d="m20 4-9 9"/><path d="M20 13v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h6"/>',
    copy: '<rect x="8" y="8" width="11" height="11" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
    download: '<path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/>',
    chevron: '<path d="m6 9 6 6 6-6"/>',
    undo: '<path d="M9 7 5 11l4 4"/><path d="M5 11h8a6 6 0 0 1 6 6"/>',
    review: '<path d="M4 5h16v14H4z"/><path d="M8 9h8M8 13h5"/>',
    file: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v5h5"/>',
  };
  return '<span class="icon" aria-hidden="true"><svg viewBox="0 0 24 24">' + (paths[name] || paths.info) + "</svg></span>";
}

function statusTone(status) {
  if (status === "verified") return "tone-success";
  if (status === "failed" || status === "not-verified") return "tone-danger";
  if (status === "recommended") return "tone-info";
  if (status === "inferred") return "tone-warning";
  return "tone-neutral";
}

function safeImageSource(value) {
  const source = clean(value);
  if (/^data:image\/(?:png|jpeg|jpg|webp|gif);base64,/i.test(source)) return source;
  if (/^https:\/\//i.test(source)) return source;
  return "";
}

function safeImageDataUrl(value) {
  const source = clean(value);
  if (!/^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/i.test(source)) return "";
  if (source.length > Math.ceil(5 * 1024 * 1024 * 4 / 3) + 128) return "";
  return source;
}

function safeVideoDataUrl(value) {
  const source = clean(value);
  if (!/^data:video\/(?:mp4|webm);base64,[A-Za-z0-9+/]+={0,2}$/i.test(source)) return "";
  if (source.length > Math.ceil(20 * 1024 * 1024 * 4 / 3) + 256) return "";
  return source;
}

function inferArtifactImageRole(hint = {}) {
  const declared = clean(hint.role).toLowerCase();
  if (["logo", "screenshot", "diagram", "photo", "generic"].includes(declared)) return declared;
  if (clean(hint.placement).toLowerCase() === "hero") return "logo";
  const searchable = [hint.alt, hint.title, hint.source, hint.url, hint.sourceName].filter(Boolean).join(" ").toLowerCase();
  if (/\b(logo|logomark|brandmark|wordmark|app[-_ ]?icon|favicon)\b/.test(searchable)) return "logo";
  if (/\b(screenshot|screen[-_ ]?shot|dashboard|app[-_ ]?screen|window|ui[-_ ]?preview)\b/.test(searchable)) return "screenshot";
  if (/\b(diagram|architecture|flowchart|schema|topology|wireframe)\b/.test(searchable)) return "diagram";
  if (/\b(photo|photograph|portrait|camera|gallery)\b/.test(searchable)) return "photo";
  return "generic";
}

function visualNodes(block) {
  const content = block?.content;
  if (content && typeof content === "object" && Array.isArray(content.nodes)) {
    return content.nodes.slice(0, 24).map((node, index) => clean(node?.label || node?.title || node?.name || node?.id || "Step " + (index + 1))).filter(Boolean);
  }
  const source = clean(block?.text || (typeof content === "string" ? content : ""));
  const labels = [];
  for (const match of source.matchAll(/\[([^\]]+)\]/g)) {
    const label = clean(match[1]);
    if (label && !labels.includes(label)) labels.push(label);
    if (labels.length >= 24) break;
  }
  return labels;
}

function renderEngineeringVisual(block) {
  const language = clean(block?.language).toLowerCase();
  if (language === "chart" || language === "graph") {
    const raw = typeof block.text === "string" ? block.text :
      typeof block.content === "string" ? block.content : JSON.stringify(block.content || {});
    const spec = parseChartSpec(raw);
    if (spec) return renderArtifactChart(spec);
    return '<div class="content-block chart-fallback"><strong>Chart data could not be rendered.</strong><p>The original specification is preserved below.</p><pre class="code-block"><code>' +
      esc(raw) + '</code></pre></div>';
  }

  if (language === "image") {
    const content = block?.content && typeof block.content === "object" ? block.content : {};
    const raw = clean(content.src || block.text);
    const alt = clean(content.alt || content.title || "Engineering visual");
    const caption = clean(content.caption || content.title);
    const asset = raw.match(/^asset:([A-Za-z0-9._:-]+)$/i);
    const webUrl = safeDocumentUrl(raw, { image: true });
    const dataUrl = safeImageDataUrl(raw);
    const role = inferArtifactImageRole({ role: content.role, alt, title: caption, source: raw, placement: content.placement });
    const figureClass = 'content-block artifact-image-card natural-image natural-image-role-' + role;
    let image = "";
    if (asset) image = '<img data-artifact-asset-id="' + esc(asset[1]) + '" data-artifact-caption="' + esc(caption) + '" alt="' + esc(alt) + '" loading="lazy">';
    else if (webUrl && /^https:\/\//i.test(webUrl)) image = '<img data-artifact-web-image-url="' + esc(webUrl) + '" data-artifact-caption="' + esc(caption) + '" alt="' + esc(alt) + '" loading="lazy">';
    else if (dataUrl) image = '<img src="' + esc(dataUrl) + '" alt="' + esc(alt) + '" loading="lazy">';
    if (!image) return '<div class="content-block visual-unavailable">' + icon("alert") + '<span>Image unavailable. Use an HTTPS image URL or an approved artifact asset.</span></div>';
    return '<figure class="' + figureClass + (asset ? ' natural-private-image' : webUrl ? ' natural-web-image' : '') + '">' + image +
      (caption ? '<figcaption>' + esc(caption) + '</figcaption>' : "") + '</figure>';
  }

  const nodes = visualNodes(block);
  if (nodes.length >= 2) {
    return '<div class="content-block engineering-diagram"><div class="diagram-header">' + icon("sparkle") +
      '<span>' + esc(humanize(language || "diagram")) + '</span></div><div class="diagram-flow">' +
      nodes.map((node, index) => '<div class="diagram-step"><div class="diagram-node">' + esc(node) + '</div>' +
        (index < nodes.length - 1 ? '<div class="diagram-arrow" aria-hidden="true">' + icon("arrow") + '</div>' : "") +
      '</div>').join("") + '</div></div>';
  }
  return "";
}

function renderBlock(block) {
  if (!block) return "";

  if (block.type === "paragraph") return '<p class="content-block paragraph-block">' + esc(block.text) + "</p>";
  if (block.type === "heading") return '<div class="content-block subsection-heading">' + esc(block.text || block.title) + "</div>";
  if (block.type === "bullets") return '<ul class="content-block premium-list">' + (block.items || []).map((item) => '<li><span class="list-dot"></span><span>' + esc(item) + "</span></li>").join("") + "</ul>";
  if (block.type === "quote") return '<blockquote class="content-block quote-block">' + esc(block.text) + "</blockquote>";
  if (block.type === "divider") return '<div class="section-divider"></div>';
  if (block.type === "evidence") return '<div class="content-block inline-evidence">' + icon("evidence") + "<span>" + esc(block.text || block.content || "") + "</span></div>";

  if (block.type === "callout") {
    return '<div class="content-block callout-card"><div class="callout-icon">' + icon("info") + '</div><div class="callout-body"><div class="callout-title">' + esc(block.title || "Note") + '</div><div class="callout-copy">' + esc(block.text) + "</div></div></div>";
  }

  if (block.type === "code") {
    const language = clean(block.language).toLowerCase();
    if (["mermaid", "flowchart", "diagram", "architecture", "image", "chart", "graph"].includes(language)) {
      const visual = renderEngineeringVisual(block);
      if (visual) return visual;
    }
    return '<div class="content-block code-shell"><div class="code-header"><div class="code-language">' + icon("terminal") + "<span>" + esc(humanize(block.language || "code")) + '</span></div></div><pre class="code-block"><code>' + esc(block.text || block.content || "") + "</code></pre></div>";
  }

  if (block.type === "video") {
    const content = block?.content && typeof block.content === "object" ? block.content : {};
    const source = clean(content.src || block.text);
    const asset = source.match(/^asset:([A-Za-z0-9._:-]+)$/i);
    const title = clean(content.title || content.caption || "Video");
    const alt = clean(content.alt || title || "Artifact video");
    if (!asset) return '<div class="content-block visual-unavailable">' + icon("alert") + '<span>Video unavailable. Use an approved artifact video asset.</span></div>';
    return '<figure class="content-block artifact-video-card"><video data-artifact-video-id="' + esc(asset[1]) + '" data-artifact-video-caption="' + esc(title) + '" controls playsinline preload="metadata" aria-label="' + esc(alt) + '"></video>' +
      (title ? '<figcaption>' + esc(title) + '</figcaption>' : "") + '</figure>';
  }

  if (block.type === "table") {
    const columns = block.columns || [];
    const rows = block.rows || [];
    const head = columns.length ? "<thead><tr>" + columns.map((column) => "<th>" + esc(column) + "</th>").join("") + "</tr></thead>" : "";
    const body = "<tbody>" + rows.map((row) => "<tr>" + (row || []).map((cell) => "<td>" + esc(cell) + "</td>").join("") + "</tr>").join("") + "</tbody>";
    return '<div class="content-block table-card"><div class="table-scroll"><table>' + head + body + "</table></div></div>";
  }

  return "";
}

function renderMetadata(metadata) {
  const entries = visibleArtifactMetadata(metadata, 4);
  if (!entries.length) return "";
  return '<div class="metadata-grid" role="group" aria-label="Document details">' +
    entries.map(({ label, value }) => '<div class="metadata-chip"><span class="metadata-key">' + esc(label) + '</span><span class="metadata-value">' + esc(value) + "</span></div>").join("") +
    "</div>";
}

function renderSections(sections) {
  return (sections || []).map((section, index) =>
    '<section class="artifact-section content-section"><div class="section-heading"><div class="section-number">' +
    String(index + 1).padStart(2, "0") +
    '</div><div class="section-title-group"><div class="section-kicker">SECTION</div><h2>' +
    esc(section.title) +
    '</h2></div></div><div class="section-body">' +
    (section.blocks || []).map(renderBlock).join("") +
    "</div></section>"
  ).join("");
}

function renderVerification(entries) {
  if (!entries?.length) return "";

  const passed = entries.filter((entry) => entry.passed).length;
  const failed = entries.length - passed;
  const percentage = Math.round((passed / entries.length) * 100);

  return '<section class="artifact-section"><div class="section-heading section-heading-spread"><div><div class="section-kicker">QUALITY GATE</div><h2>Verification</h2></div><div class="verification-score ' +
    (failed ? "score-failed" : "score-passed") +
    '"><span class="score-value">' + percentage + '%</span><span class="score-label">' + passed + "/" + entries.length + ' passed</span></div></div><div class="verification-grid">' +
    entries.map((entry, index) => {
      const success = Boolean(entry.passed);
      return '<article class="verification-card ' + (success ? "verification-pass" : "verification-fail") +
        '"><div class="verification-icon">' + icon(success ? "check" : "x") +
        '</div><div class="verification-content"><div class="verification-topline"><span class="verification-index">' +
        String(index + 1).padStart(2, "0") +
        '</span><span class="status-badge ' + (success ? "badge-success" : "badge-danger") + '">' +
        (success ? "Passed" : "Failed") +
        "</span></div><h3>" + esc(entry.check) + "</h3>" +
        (entry.evidence ? '<p class="verification-evidence">' + esc(entry.evidence) + "</p>" : "") +
        (entry.command ? '<div class="command-pill">' + icon("terminal") + "<code>" + esc(entry.command) + "</code></div>" : "") +
        "</div></article>";
    }).join("") +
    "</div></section>";
}

function renderEvidence(entries) {
  if (!entries?.length) return "";

  return '<section class="artifact-section"><div class="section-heading section-heading-spread"><div><div class="section-kicker">TRACEABILITY</div><h2>Evidence</h2></div><div class="section-count">' +
    entries.length + " " + (entries.length === 1 ? "item" : "items") +
    '</div></div><div class="evidence-grid">' +
    entries.map((entry, index) => {
      const reference = [entry.path, entry.lines, entry.source, entry.reference].filter(Boolean).join(" · ");
      return '<article class="evidence-card"><div class="evidence-number">' + String(index + 1).padStart(2, "0") +
        '</div><div class="evidence-body"><div class="evidence-topline"><span class="status-badge ' + statusTone(entry.certainty) + '">' +
        esc(humanize(entry.certainty || "observed")) +
        "</span></div><h3>" + esc(entry.claim) + "</h3>" +
        (reference ? '<div class="evidence-reference">' + icon("evidence") + "<span>" + esc(reference) + "</span></div>" : "") +
        "</div></article>";
    }).join("") +
    "</div></section>";
}

function renderWalkthrough(text) {
  if (!clean(text)) return "";
  return '<section class="artifact-section"><div class="section-heading"><div><div class="section-kicker">IMPLEMENTATION STORY</div><h2>Walkthrough</h2></div></div><div class="walkthrough-card"><div class="walkthrough-icon">' +
    icon("arrow") + "</div><p>" + esc(text) + "</p></div></section>";
}

function renderRevisionHistory(item, selectedRevision, busy, error) {
  const revisions = Array.isArray(item?.revisionHistory)
    ? item.revisionHistory.slice().sort((left, right) => left.revision - right.revision)
    : [];
  if (revisions.length < 2) return "";
  const currentRevision = Number(item?.revisions || revisions[revisions.length - 1]?.revision || 1);
  const viewingOld = Number.isInteger(selectedRevision) && selectedRevision !== currentRevision;
  const buttons = revisions.slice().reverse().map((entry) => {
    const isLatest = entry.revision === currentRevision;
    const available = isLatest || entry.hasSnapshot === true;
    const selected = selectedRevision === entry.revision || (!viewingOld && isLatest);
    const date = entry.updatedAt ? formatDate(entry.updatedAt) : "Date unavailable";
    return '<button class="artifact-revision-button' + (selected ? ' is-active' : '') + '" type="button" data-artifact-revision="' + Number(entry.revision) + '"' +
      (!available || busy ? ' disabled' : '') + '><strong>v' + Number(entry.revision) + '</strong><span>' + esc(date) + '</span>' +
      (isLatest ? '<i>Latest</i>' : '') + (!available ? '<small>Snapshot unavailable</small>' : '') + '</button>';
  }).join("");
  return '<section class="artifact-revision-history" aria-label="Artifact version history"><div class="artifact-revision-heading"><div><div class="section-kicker">DOCUMENT HISTORY</div><h2>Version history</h2><p>Open an earlier saved version without overwriting the current artifact.</p></div>' +
    (viewingOld ? '<button class="artifact-revision-return" id="artifact-return-latest" type="button"' + (busy ? ' disabled' : '') + '>Return to latest</button>' : '') +
    '</div>' + (viewingOld ? '<div class="artifact-revision-selected">' + icon("info") + '<span>Viewing previous version <strong>v' + Number(selectedRevision) + '</strong>. The latest version remains saved.</span></div>' : '') +
    '<div class="artifact-revision-list">' + buttons + '</div>' +
    (error ? '<p class="artifact-revision-error" role="status">' + esc(error) + '</p>' : '') + '</section>';
}

function renderLimitations(items) {
  if (!items?.length) return "";
  return '<section class="artifact-section"><div class="section-heading"><div><div class="section-kicker">BOUNDARIES</div><h2>Limitations</h2></div></div><div class="limitations-card"><div class="limitations-header">' +
    icon("alert") + "<span>Important context</span></div><ul>" +
    items.map((item) => '<li><span class="limitation-dot"></span><span>' + esc(item) + "</span></li>").join("") +
    "</ul></div></section>";
}

function markdownCell(value) {
  return clean(value).replace(/\|/g, "\\|").replace(/\r?\n/g, "<br>");
}

function blockToMarkdown(block) {
  if (!block) return "";
  if (block.type === "paragraph") return clean(block.text);
  if (block.type === "heading") {
    const level = Number.isInteger(block.level) && block.level >= 1 && block.level <= 6 ? block.level : 3;
    return "#".repeat(level) + " " + clean(block.text || block.title);
  }
  if (block.type === "bullets") return (block.items || []).map((item) => "- " + clean(item)).join("\n");
  if (block.type === "quote") return clean(block.text).split(/\r?\n/).map((line) => "> " + line).join("\n");
  if (block.type === "divider") return "---";
  if (block.type === "evidence") return "> Evidence: " + clean(block.text || block.content || "");
  if (block.type === "callout") {
    const title = clean(block.title || "NOTE").toUpperCase();
    return "> [!" + title + "]\n> " + clean(block.text);
  }
  if (block.type === "code") return "```" + clean(block.language || "") + "\n" + String(block.text || block.content || "") + "\n```";
  if (block.type === "table") {
    const columns = block.columns || [];
    const rows = block.rows || [];
    if (!columns.length && !rows.length) return "";
    const width = Math.max(columns.length, ...rows.map((row) => (row || []).length), 1);
    const header = Array.from({ length: width }, (_, index) => markdownCell(columns[index] || "Column " + (index + 1)));
    const separator = Array.from({ length: width }, () => "---");
    const body = rows.map((row) => Array.from({ length: width }, (_, index) => markdownCell(row?.[index] ?? "")));
    return [header, separator, ...body].map((row) => "| " + row.join(" | ") + " |").join("\n");
  }
  return "";
}

function artifactToMarkdown(item, documentValue) {
  if (documentValue?.content && typeof documentValue.content === "string" && documentValue.content.trim()) {
    return documentValue.content.trim() + "\n";
  }
  if (documentValue?.markdown && typeof documentValue.markdown === "string" && documentValue.markdown.trim()) {
    return documentValue.markdown.trim() + "\n";
  }

  const existingTitles = new Set((documentValue?.sections || []).map((s) => clean(s.title).toLowerCase()));
  const lines = [
    "# " + clean(documentValue?.title || "ForgeLink Artifact"),
  ];
  if (documentValue?.subtitle) lines.push(clean(documentValue.subtitle));

  if (documentValue?.summary) lines.push("", "## Executive Summary", clean(documentValue.summary));

  for (const section of documentValue?.sections || []) {
    lines.push("", "## " + clean(section.title));
    for (const block of section.blocks || []) {
      const rendered = blockToMarkdown(block);
      if (rendered) lines.push("", rendered);
    }
  }

  if ((documentValue?.verification || []).length && !existingTitles.has("verification")) {
    lines.push("", "## Verification");
    for (const check of documentValue.verification) {
      lines.push("- **" + (check.passed ? "PASS" : "FAIL") + "** — " + clean(check.check));
      if (check.evidence) lines.push("  - Evidence: " + clean(check.evidence));
      if (check.command) lines.push("  - Command: `" + clean(check.command).replace(/`/g, "\\`") + "`");
    }
  }

  if ((documentValue?.evidence || []).length && !existingTitles.has("evidence")) {
    lines.push("", "## Evidence");
    for (const evidence of documentValue.evidence) {
      lines.push("- **" + humanize(evidence.certainty || "observed") + "** — " + clean(evidence.claim));
      const reference = [evidence.path, evidence.lines, evidence.source, evidence.reference].filter(Boolean).join(" · ");
      if (reference) lines.push("  - " + reference);
    }
  }

  if (documentValue?.walkthrough && !existingTitles.has("walkthrough")) {
    lines.push("", "## Walkthrough", clean(documentValue.walkthrough));
  }
  if ((documentValue?.limitations || []).length && !existingTitles.has("limitations")) {
    lines.push("", "## Limitations");
    for (const limitation of documentValue.limitations) lines.push("- " + clean(limitation));
  }

  return lines.filter((line, index, all) => line !== "" || all[index - 1] !== "").join("\n").trim() + "\n";
}

async function copyText(text) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch (error) {
      console.warn("ForgeLink clipboard API unavailable; using fallback", error);
    }
  }

  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  area.style.pointerEvents = "none";
  document.body.appendChild(area);
  area.select();
  const copied = document.execCommand("copy");
  area.remove();
  if (!copied) throw new Error("Clipboard copy was rejected");
}

function flashButtonLabel(button, label, duration = 1400) {
  if (!button) return;
  const labelNode = button.querySelector(".button-label");
  if (!labelNode) return;
  const original = button.dataset.defaultLabel || labelNode.textContent || "";
  button.dataset.defaultLabel = original;
  labelNode.textContent = label;
  if (feedbackTimer) clearTimeout(feedbackTimer);
  feedbackTimer = setTimeout(() => {
    if (button.isConnected) labelNode.textContent = original;
  }, duration);
}

function pdfSafe(value) {
  return String(value ?? "")
    .replace(/→/g, "->")
    .replace(/[–—]/g, "-")
    .replace(/•/g, "-")
    .replace(/[^ -~\n]/g, "");
}

function pdfFilename(title) {
  const base = pdfSafe(title || "ForgeLink Artifact")
    .replace(/[^A-Za-z0-9._ -]+/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .slice(0, 80) || "ForgeLink-Artifact";
  return base + ".pdf";
}

function pdfBytes(doc) {
  const buffer = doc.output("arraybuffer");
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength < 5) {
    throw new Error("ForgeLink generated an empty PDF.");
  }
  const bytes = new Uint8Array(buffer);
  const signature = String.fromCharCode(...bytes.subarray(0, 5));
  if (signature !== "%PDF-") throw new Error("ForgeLink generated invalid PDF bytes.");
  return bytes;
}

function bytesToBase64(bytes) {
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

async function savePdfThroughForgeLink(filename, bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 12) {
    throw new Error("The PDF fallback did not produce a valid byte buffer.");
  }
  const blob = bytesToBase64(bytes);
  const capabilities = app.getHostCapabilities?.() || {};
  let serverError = null;

  if (appConnected && capabilities.serverTools) {
    try {
      const result = await app.callServerTool({
        name: "presentation_artifact_pdf_save",
        arguments: { filename, blob },
      });
      if (result?.isError === true) throw new Error("ForgeLink rejected the validated PDF save request.");
      const download = toolResultPayload(result)?.download;
      if (!download?.filename || Number(download.byteLength) !== bytes.byteLength ||
          !/^[a-f0-9]{64}$/i.test(clean(download.sha256))) {
        throw new Error("ForgeLink did not return verified Downloads metadata for the saved PDF.");
      }
      return { ...download, method: "forgelink" };
    } catch (error) {
      serverError = error;
      console.warn("ForgeLink verified Downloads save failed; trying the host file-download fallback", error);
    }
  }

  if (capabilities.downloadFile) {
    const result = await app.downloadFile({
      contents: [{
        type: "resource",
        resource: {
          uri: "file:///" + filename,
          mimeType: "application/pdf",
          blob,
        },
      }],
    });
    if (result?.isError === true) throw new Error("The host rejected the PDF fallback download.");
    return { filename, byteLength: bytes.byteLength, method: "host" };
  }

  throw serverError || new Error("This host does not support a verified ForgeLink PDF save.");
}

async function createPdfFallback(artifact) {
  return await exportArtifactPdf(artifact.item, artifact.documentValue);
}

async function exportArtifactPdf(item, documentValue) {
  try {
    const doc = new jsPDF({ unit: "mm", format: "a4", orientation: "portrait" });
    const margin = 16;
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const usableWidth = pageWidth - margin * 2;
    let y = 18;

    const ensure = (height = 8) => {
      if (y + height > pageHeight - 18) {
        doc.addPage();
        y = 18;
      }
    };

    const write = (text, { size = 10, style = "normal", color = [45, 49, 57], gap = 4, indent = 0 } = {}) => {
      const value = pdfSafe(text);
      if (!value) return;
      doc.setFont("helvetica", style);
      doc.setFontSize(size);
      doc.setTextColor(...color);
      const lines = doc.splitTextToSize(value, usableWidth - indent);
      const lineHeight = Math.max(4.2, size * 0.42);
      ensure(lines.length * lineHeight + gap);
      doc.text(lines, margin + indent, y);
      y += lines.length * lineHeight + gap;
    };

    const rule = () => {
      ensure(5);
      doc.setDrawColor(218, 222, 229);
      doc.line(margin, y, pageWidth - margin, y);
      y += 6;
    };

    const drawTable = (columns, rows) => {
      const headings = (columns || []).slice(0, 6).map((value) => pdfSafe(value));
      if (!headings.length) return;
      const width = usableWidth / headings.length;
      const drawRow = (values, isHeader = false) => {
        const normalized = headings.map((_, index) => pdfSafe(values?.[index] ?? ""));
        const wrapped = normalized.map((value) => doc.splitTextToSize(value, Math.max(12, width - 5)).slice(0, 3));
        const rowHeight = Math.max(7, ...wrapped.map((lines) => lines.length * 3.5 + 3));
        ensure(rowHeight + 1);
        for (let index = 0; index < headings.length; index += 1) {
          const x = margin + index * width;
          if (isHeader) {
            doc.setFillColor(239, 241, 247);
            doc.rect(x, y, width, rowHeight, "F");
          }
          doc.setDrawColor(218, 222, 229);
          doc.rect(x, y, width, rowHeight);
          doc.setFont("helvetica", isHeader ? "bold" : "normal");
          doc.setFontSize(isHeader ? 7.5 : 7.2);
          doc.setTextColor(isHeader ? 42 : 65, isHeader ? 48 : 71, isHeader ? 63 : 82);
          doc.text(wrapped[index].length ? wrapped[index] : [""], x + 2.3, y + 4.2);
        }
        y += rowHeight;
      };
      drawRow(headings, true);
      for (const row of (rows || []).slice(0, 80)) drawRow(row, false);
      y += 4;
    };

    const drawArchitectureFigure = (source) => {
      const groups = [];
      let current = null;
      for (const rawLine of String(source || "").split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line) continue;
        const label = line.match(/^\[([^\]]+)\]$/);
        if (label) {
          current = { title: label[1], items: [] };
          groups.push(current);
        } else if (current) {
          current.items.push(line.replace(/^(?:->|→)\s*/, ""));
        }
      }
      if (groups.length < 2) {
        write("Architecture diagram", { size: 9, style: "bold", gap: 2 });
        write(source, { size: 8, color: [62, 68, 78], gap: 5, indent: 2 });
        return;
      }
      write("System architecture", { size: 11, style: "bold", gap: 5 });
      for (let index = 0; index < groups.length; index += 1) {
        const group = groups[index];
        const lines = group.items.map((item) => doc.splitTextToSize(pdfSafe(item), usableWidth - 23));
        const cardHeight = 12 + lines.reduce((sum, entries) => sum + Math.max(4.5, entries.length * 4), 0);
        ensure(cardHeight + 8);
        doc.setFillColor(247, 248, 251);
        doc.setDrawColor(218, 222, 229);
        doc.roundedRect(margin + 7, y, usableWidth - 14, cardHeight, 2, 2, "FD");
        doc.setFillColor(235, 233, 255);
        doc.roundedRect(margin + 7, y, usableWidth - 14, 9, 2, 2, "F");
        doc.rect(margin + 7, y + 6, usableWidth - 14, 3, "F");
        doc.setFont("helvetica", "bold");
        doc.setFontSize(8.3);
        doc.setTextColor(69, 59, 180);
        doc.text(pdfSafe(group.title), margin + 11, y + 6.1);
        let itemY = y + 14;
        for (const entries of lines) {
          doc.setFillColor(103, 92, 252);
          doc.circle(margin + 13, itemY - 1.2, 0.7, "F");
          doc.setFont("helvetica", "normal");
          doc.setFontSize(8);
          doc.setTextColor(48, 54, 64);
          if (entries.length) doc.text(entries, margin + 17, itemY);
          itemY += Math.max(4.5, entries.length * 4);
        }
        y += cardHeight + 4;
        if (index < groups.length - 1) {
          doc.setDrawColor(103, 92, 252);
          doc.line(pageWidth / 2, y, pageWidth / 2, y + 4);
          y += 6;
        }
      }
      y += 2;
    };

    const addPdfChart = (source) => {
      const spec = parseChartSpec(source);
      if (!spec) {
        write("Chart data could not be rendered; original specification follows.", { size: 8.8, style: "italic", color: [130, 70, 70], gap: 2 });
        write(source, { size: 7.8, color: [62, 68, 78], gap: 5, indent: 2 });
        return;
      }
      write(spec.title, { size: 11.5, style: "bold", color: [35, 39, 49], gap: 2 });
      if (spec.description) write(spec.description, { size: 8.5, color: [92, 99, 111], gap: 3 });
      const chartHeight = 72;
      ensure(chartHeight + 7);
      const chartX = margin + 2;
      const chartY = y;
      const chartW = usableWidth - 4;
      doc.setFillColor(248, 249, 252);
      doc.setDrawColor(218, 222, 229);
      doc.roundedRect(chartX, chartY, chartW, chartHeight, 2, 2, "FD");
      const plotX = chartX + 20;
      const plotY = chartY + 7;
      const plotW = chartW - 27;
      const plotH = chartHeight - 24;
      const range = Math.max(1e-9, spec.max - spec.min);
      const yAt = (value) => plotY + plotH - ((value - spec.min) / range) * plotH;
      const xAt = (index) => plotX + plotW * (index + 0.5) / spec.labels.length;
      const zeroY = yAt(0);
      const seriesColors = [[103, 92, 252], [55, 137, 216], [17, 135, 93], [217, 145, 36]];
      const fmt = (value) => Math.abs(value) >= 1e6
        ? (value / 1e6).toFixed(1).replace(/\.0$/, "") + "M"
        : Math.abs(value) >= 1e3
          ? (value / 1e3).toFixed(1).replace(/\.0$/, "") + "K"
          : (Number.isInteger(value) ? String(value) : value.toFixed(1));
      for (let tick = 0; tick <= 4; tick += 1) {
        const value = spec.max - range * tick / 4;
        const lineY = plotY + plotH * tick / 4;
        doc.setDrawColor(225, 228, 235);
        doc.line(plotX, lineY, plotX + plotW, lineY);
        doc.setFont("helvetica", "normal");
        doc.setFontSize(6.2);
        doc.setTextColor(105, 112, 124);
        doc.text(fmt(value), plotX - 3, lineY + 1.8, { align: "right" });
      }
      if (spec.type === "bar") {
        const groupWidth = plotW / spec.labels.length * 0.72;
        const barWidth = groupWidth / spec.series.length;
        spec.series.forEach((series, seriesIndex) => {
          series.values.forEach((value, valueIndex) => {
            const x = xAt(valueIndex) - groupWidth / 2 + seriesIndex * barWidth + 0.4;
            const valueY = yAt(value);
            doc.setFillColor(...seriesColors[seriesIndex]);
            doc.rect(x, Math.min(valueY, zeroY), Math.max(0.7, barWidth - 0.8), Math.max(0.7, Math.abs(zeroY - valueY)), "F");
          });
        });
      } else {
        spec.series.forEach((series, seriesIndex) => {
          doc.setDrawColor(...seriesColors[seriesIndex]);
          doc.setLineWidth(0.7);
          for (let valueIndex = 1; valueIndex < series.values.length; valueIndex += 1) {
            doc.line(xAt(valueIndex - 1), yAt(series.values[valueIndex - 1]), xAt(valueIndex), yAt(series.values[valueIndex]));
          }
          series.values.forEach((value, valueIndex) => {
            doc.setFillColor(...seriesColors[seriesIndex]);
            doc.circle(xAt(valueIndex), yAt(value), 1.1, "F");
          });
        });
      }
      spec.labels.forEach((label, index) => {
        doc.setFont("helvetica", "normal");
        doc.setFontSize(6.1);
        doc.setTextColor(92, 99, 111);
        const shortLabel = pdfSafe(label).slice(0, 12);
        doc.text(shortLabel, xAt(index), plotY + plotH + 9, { align: "center" });
      });
      y += chartHeight + 3;
      write(spec.series.map((series) => series.name).join("   •   "), { size: 7.5, color: [82, 88, 101], gap: 3 });
    };

    const addPdfImage = async (token) => {
      const rawSource = clean(token?.href || token?.src || token?.url || token?.content?.src || token?.text || token?.content || "");
      const alt = clean(token?.text || token?.alt || "Artifact image");
      const caption = clean(token?.title || token?.caption || alt);
      let image = null;
      try {
        const asset = rawSource.match(/^asset:([A-Za-z0-9._:-]+)$/i);
        if (asset) image = await fetchArtifactAsset(item?.id, asset[1]);
        else {
          const embedded = safeImageDataUrl(rawSource);
          if (embedded) image = { dataUrl: embedded, role: inferArtifactImageRole({ alt, title: caption }) };
          else if (/^https:\/\//i.test(rawSource)) image = await fetchArtifactWebImage(rawSource, { alt, title: caption });
        }
        const dataUrl = safeImageDataUrl(image?.dataUrl);
        if (!dataUrl) throw new Error("Image source is not available through the approved artifact image tools.");
        const properties = doc.getImageProperties(dataUrl);
        const role = inferArtifactImageRole({ ...(image?.asset || {}), role: image?.role, alt, title: caption, source: rawSource });
        const aspect = properties.width / Math.max(1, properties.height);
        const maxWidth = role === "screenshot" ? usableWidth - 2 : usableWidth - 14;
        const maxHeight = role === "screenshot" ? 100 : 86;
        let imageWidth = maxWidth;
        let imageHeight = imageWidth / aspect;
        if (imageHeight > maxHeight) {
          imageHeight = maxHeight;
          imageWidth = imageHeight * aspect;
        }
        ensure(imageHeight + 17);
        const imageX = margin + (usableWidth - imageWidth) / 2;
        doc.setFillColor(248, 249, 252);
        doc.setDrawColor(218, 222, 229);
        doc.roundedRect(imageX - 2, y - 2, imageWidth + 4, imageHeight + 4, 2, 2, "FD");
        doc.addImage(dataUrl, properties.fileType || undefined, imageX, y, imageWidth, imageHeight);
        y += imageHeight + 4;
        if (caption) write("Figure: " + caption, { size: 8, style: "italic", color: [92, 99, 111], gap: 5 });
      } catch (error) {
        console.warn("ForgeLink PDF fallback could not embed an artifact image", error);
        write("Image unavailable: " + alt, { size: 8.5, style: "italic", color: [125, 91, 91], gap: 4 });
      }
    };

    const markdownText = (value) => {
      if (typeof value === "string") return value;
      if (Array.isArray(value)) return value.map(markdownText).join("");
      if (!value || typeof value !== "object") return "";
      if (value.type === "space") return " ";
      if (value.type === "br") return "\n";
      if (value.type === "image") return clean(value.text);
      if (Array.isArray(value.tokens)) return markdownText(value.tokens);
      if (Array.isArray(value.items)) return value.items.map((item) => markdownText(item.tokens || item)).join("\n");
      return clean(value.text);
    };

    const renderMarkdownTokens = async (tokens) => {
      for (const token of tokens || []) {
        if (!token || token.type === "space") continue;
        if (token.type === "heading") {
          const depth = Number(token.depth) || 2;
          write(markdownText(token.tokens), { size: depth === 1 ? 17 : depth === 2 ? 13.5 : 11, style: "bold", color: [32, 37, 48], gap: 5 });
        } else if (token.type === "paragraph") {
          const inline = token.tokens || [];
          if (inline.length && inline.every((part) => part.type === "image" || part.type === "space")) {
            for (const part of inline) if (part.type === "image") await addPdfImage(part);
          } else {
            write(markdownText(inline) || token.text, { size: 9.6, color: [54, 60, 72], gap: 4.5 });
            for (const part of inline) if (part.type === "image") await addPdfImage(part);
          }
        } else if (token.type === "list") {
          let index = Number(token.start) || 1;
          for (const item of token.items || []) {
            write((token.ordered ? (index++ + ". ") : "• ") + markdownText(item.tokens || item), { size: 9.2, color: [54, 60, 72], gap: 2, indent: 3 });
          }
          y += 2;
        } else if (token.type === "blockquote") {
          write(markdownText(token.tokens) || token.text, { size: 9.4, style: "italic", color: [92, 99, 111], gap: 5, indent: 5 });
        } else if (token.type === "code") {
          const language = clean(token.lang).split(/\s+/)[0].toLowerCase();
          if (language === "chart" || language === "graph") await addPdfChart(token.text);
          else if (["architecture", "flowchart", "diagram"].includes(language)) drawArchitectureFigure(token.text);
          else if (language === "image") await addPdfImage({ href: token.text, title: token.text });
          else {
            write(humanize(language || "code"), { size: 8, style: "bold", color: [92, 99, 111], gap: 2 });
            doc.setFont("courier", "normal");
            write(token.text, { size: 7.7, color: [42, 47, 55], gap: 5, indent: 2 });
            doc.setFont("helvetica", "normal");
          }
        } else if (token.type === "image") {
          await addPdfImage(token);
        } else if (token.type === "table") {
          drawTable((token.header || []).map((cell) => markdownText(cell.tokens)), (token.rows || []).map((row) => row.map((cell) => markdownText(cell.tokens))));
        } else if (token.type === "hr") {
          rule();
        } else if (token.type === "html") {
          write(token.text?.replace(/<[^>]*>/g, " ") || "", { size: 9, color: [92, 99, 111], gap: 4 });
        }
      }
    };

    doc.setFillColor(24, 27, 34);
    doc.rect(0, 0, pageWidth, 8, "F");
    y = 18;
    write("FORGELINK · " + humanize(documentValue.type || "artifact"), { size: 8, style: "bold", color: [103, 92, 252], gap: 3 });
    write(documentValue.title, { size: 20, style: "bold", color: [18, 21, 27], gap: 3 });
    if (documentValue.subtitle) write(documentValue.subtitle, { size: 10, color: [92, 99, 111], gap: 6 });

    const metadata = Object.entries(documentValue.metadata || {}).filter(([, value]) => clean(value));
    if (metadata.length) {
      for (const [key, value] of metadata) write(humanize(key) + ": " + value, { size: 8.5, color: [96, 103, 115], gap: 1.7 });
      y += 3;
    }
    rule();

    if (documentValue.summary) {
      write("Executive Summary", { size: 13, style: "bold", color: [18, 21, 27], gap: 3 });
      write(documentValue.summary, { size: 10, color: [62, 68, 78], gap: 7 });
    }

    const markdownContent = clean(documentValue.content || documentValue.markdown);
    const markdownTokens = markdownContent ? marked.lexer(markdownContent, { gfm: true }) : [];
    if (markdownTokens[0]?.type === "heading" && clean(markdownText(markdownTokens[0].tokens)) === clean(documentValue.title)) markdownTokens.shift();
    const tocEntries = markdownContent
      ? markdownTokens.filter((token) => token.type === "heading").map((token) => markdownText(token.tokens)).filter(Boolean)
      : (documentValue.sections || []).map((section) => clean(section.title)).filter(Boolean);

    write("DOCUMENT CONTROL", { size: 9, style: "bold", color: [103, 92, 252], gap: 3 });
    const metadataRows = [
      ["Document", humanize(documentValue.type || "artifact")],
      ["Title", documentValue.title || "ForgeLink Artifact"],
      ...(documentValue.metadata ? Object.entries(documentValue.metadata)
        .filter(([key, value]) => clean(value) && !/schema|revision|version|artifact.?id|engine/i.test(key))
        .slice(0, 6) : []),
    ];
    drawTable(["Field", "Value"], metadataRows);

    if (tocEntries.length) {
      write("Table of Contents", { size: 12, style: "bold", color: [32, 37, 48], gap: 3 });
      tocEntries.slice(0, 40).forEach((entry, index) => write((index + 1) + ". " + entry, { size: 8.5, color: [92, 99, 111], gap: 1 }));
      rule();
    }

    if (markdownContent) {
      await renderMarkdownTokens(markdownTokens);
    } else {
      for (let sectionIndex = 0; sectionIndex < (documentValue.sections || []).length; sectionIndex++) {
        const section = documentValue.sections[sectionIndex];
        ensure(16);
        write(String(sectionIndex + 1).padStart(2, "0") + "  " + section.title, { size: 13, style: "bold", color: [18, 21, 27], gap: 4 });
        for (const block of section.blocks || []) {
          if (block.type === "paragraph") write(block.text, { size: 10, color: [62, 68, 78], gap: 4 });
          else if (block.type === "heading") write(block.text || block.title, { size: 11, style: "bold", gap: 3 });
          else if (block.type === "bullets") for (const value of block.items || []) write("- " + value, { size: 9.5, color: [62, 68, 78], gap: 2, indent: 2 });
          else if (block.type === "callout") {
            if (block.title) write(block.title, { size: 9.5, style: "bold", color: [55, 105, 214], gap: 2 });
            write(block.text, { size: 9.5, color: [62, 68, 78], gap: 4, indent: 2 });
          } else if (block.type === "quote") write('"' + block.text + '"', { size: 9.5, style: "italic", color: [92, 99, 111], gap: 4, indent: 3 });
          else if (block.type === "code") {
            const language = clean(block.language).toLowerCase();
            if (language === "chart" || language === "graph") await addPdfChart(block.text || block.content || "");
            else if (language === "image") await addPdfImage({ href: block.text || block.content, text: block.alt || block.title || "Artifact image", title: block.caption || block.title });
            else if (["architecture", "flowchart", "diagram"].includes(language)) drawArchitectureFigure(block.text || block.content || "");
            else {
              write(humanize(language || "code"), { size: 8.5, style: "bold", color: [92, 99, 111], gap: 2 });
              write(block.text || block.content || "", { size: 8, color: [42, 47, 55], gap: 5, indent: 2 });
            }
          } else if (block.type === "image") await addPdfImage(block);
          else if (block.type === "table") drawTable(block.columns || [], block.rows || []);
          else if (block.type === "evidence") write(block.text || block.content || "", { size: 9, color: [17, 135, 93], gap: 3 });
          else if (block.type === "divider") rule();
        }
        y += 2;
      }
    }

    const hasPdfSection = (name) => (documentValue.sections || []).some((s) => clean(s.title).toLowerCase() === name.toLowerCase());

    if ((documentValue.verification || []).length && !hasPdfSection("verification")) {
      rule();
      write("Verification", { size: 13, style: "bold", gap: 4 });
      for (const check of documentValue.verification) {
        write((check.passed ? "PASS  " : "FAIL  ") + check.check, { size: 9.5, style: "bold", color: check.passed ? [17, 135, 93] : [195, 58, 74], gap: 2 });
        if (check.evidence) write(check.evidence, { size: 8.8, color: [92, 99, 111], gap: 3, indent: 3 });
      }
    }

    if ((documentValue.evidence || []).length && !hasPdfSection("evidence")) {
      rule();
      write("Evidence", { size: 13, style: "bold", gap: 4 });
      for (const evidence of documentValue.evidence) {
        write(humanize(evidence.certainty || "observed") + " · " + evidence.claim, { size: 9.3, style: "bold", gap: 2 });
        const reference = [evidence.path, evidence.lines, evidence.source, evidence.reference].filter(Boolean).join(" · ");
        if (reference) write(reference, { size: 8.5, color: [92, 99, 111], gap: 3, indent: 3 });
      }
    }

    if (documentValue.walkthrough && !hasPdfSection("walkthrough")) {
      rule();
      write("Implementation Walkthrough", { size: 13, style: "bold", gap: 4 });
      write(documentValue.walkthrough, { size: 9.7, color: [62, 68, 78], gap: 5 });
    }

    if ((documentValue.limitations || []).length && !hasPdfSection("limitations")) {
      rule();
      write("Limitations", { size: 13, style: "bold", gap: 4 });
      for (const limitation of documentValue.limitations) write("- " + limitation, { size: 9.2, color: [92, 99, 111], gap: 2, indent: 2 });
    }

    const pageCount = doc.internal.getNumberOfPages();
    for (let page = 1; page <= pageCount; page++) {
      doc.setPage(page);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(7.5);
      doc.setTextColor(128, 134, 145);
      doc.text(page + " / " + pageCount, pageWidth - margin, pageHeight - 8, { align: "right" });
    }

    write("END OF REPORT", { size: 8.5, style: "bold", color: [103, 92, 252], gap: 3 });
    const filename = pdfFilename(documentValue.title);
    const bytes = pdfBytes(doc);
    return { filename, bytes };
  } catch (error) {
    console.error("ForgeLink PDF export failed", error);
    throw error;
  }
}

async function downloadCurrentArtifact(button) {
  if (!currentArtifact || !button || button.disabled) return;
  const artifact = currentArtifact;
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  flashButtonLabel(button, "Preparing…", 60_000);

  try {
    let serverError = null;
    try {
      const artifactId = clean(artifact.item?.id);
      if (!artifactId) throw new Error("The stored artifact ID is unavailable.");
      if (!appConnected || !app.getHostCapabilities?.()?.serverTools) throw new Error("This host cannot call the secure report generator.");
      const result = await app.callServerTool({
        name: "presentation_artifact_pdf_generate_save",
        arguments: { artifactId },
      });
      if (result?.isError === true) throw new Error("ForgeLink could not generate and save the report PDF.");
      const download = toolResultPayload(result)?.download;
      if (!download?.filename || !/^[a-f0-9]{64}$/i.test(clean(download.sha256)) ||
          !Number.isFinite(Number(download.byteLength)) || Number(download.byteLength) < 12) {
        throw new Error("ForgeLink did not verify the saved report in Downloads.");
      }
      flashButtonLabel(button, "Saved to Downloads", 2400);
      return;
    } catch (error) {
      serverError = error;
      console.warn("Server-side report generation failed; using verified Downloads fallback", error);
    }

    const generated = await createPdfFallback(artifact);
    const saved = await savePdfThroughForgeLink(generated.filename, generated.bytes);
    if (!saved?.filename || (saved.method !== "host" && !/^[a-f0-9]{64}$/i.test(clean(saved.sha256)))) {
      throw new Error("The PDF fallback could not verify the saved file.");
    }
    flashButtonLabel(button, "Saved to Downloads", 2400);
  } catch (error) {
    console.error("ForgeLink artifact download failed", error);
    flashButtonLabel(button, "Download failed", 2400);
  } finally {
    button.disabled = false;
    button.removeAttribute("aria-busy");
  }
}

function isNaturalDocument(documentValue) {
  return clean(documentValue?.presentationMode) === "natural-document" ||
    Boolean(clean(documentValue?.content || documentValue?.markdown));
}

function safeDocumentUrl(value, { image = false } = {}) {
  const source = clean(value);
  if (!source) return "";
  if (image && /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,/i.test(source)) return source;
  if (/^https:\/\//i.test(source)) return source;
  if (!image && (/^http:\/\//i.test(source) || source.startsWith("#"))) return source;
  return "";
}

function renderNaturalDocument(documentValue) {
  let source = clean(documentValue?.content || documentValue?.markdown);
  if (!source) return "";
  const title = clean(documentValue?.title);
  const firstHeading = source.match(/^#\s+(.+?)(?:\r?\n|$)/);
  if (firstHeading && clean(firstHeading[1]) === title) source = source.slice(firstHeading[0].length);

  const template = document.createElement("template");
  template.innerHTML = marked.parse(source, { gfm: true, breaks: false, async: false });
  const allowed = new Set(["H1","H2","H3","H4","P","UL","OL","LI","STRONG","EM","DEL","BLOCKQUOTE","PRE","CODE","HR","TABLE","THEAD","TBODY","TR","TH","TD","A","IMG","BR"]);
  const originalElements = [...template.content.querySelectorAll("*")];
  for (const element of originalElements) {
    if (!element.isConnected && !template.content.contains(element)) continue;
    if (element.tagName === "PRE") {
      const code = element.querySelector("code");
      const language = [...(code?.classList || [])].find((value) => value.startsWith("language-"))?.slice(9).toLowerCase() || "";
      if (language === "chart" || language === "graph") {
        const spec = parseChartSpec(code?.textContent || "");
        if (spec) {
          const mount = document.createElement("div");
          mount.className = "artifact-chart-mount";
          mount.innerHTML = renderArtifactChart(spec);
          element.replaceWith(mount);
          continue;
        }
        const hint = document.createElement("p");
        hint.className = "chart-fallback-note";
        hint.textContent = "This chart could not be rendered; the original specification is shown below.";
        element.before(hint);
      }
    }
    if (!allowed.has(element.tagName)) {
      element.replaceWith(document.createTextNode(element.textContent || ""));
      continue;
    }
    const attributes = [...element.attributes];
    for (const attribute of attributes) element.removeAttribute(attribute.name);
    if (/^H[1-4]$/.test(element.tagName)) {
      const level = Math.max(2, Number(element.tagName.slice(1)));
      element.className = "natural-heading natural-heading-" + level;
    }
    if (element.tagName === "PRE") element.className = "content-block code-block natural-code";
    if (element.tagName === "A") {
      const original = attributes.find((attribute) => attribute.name.toLowerCase() === "href")?.value;
      const href = safeDocumentUrl(original);
      if (href) {
        element.setAttribute("href", href);
        element.setAttribute("target", "_blank");
        element.setAttribute("rel", "noreferrer noopener");
      } else {
        element.removeAttribute("href");
        element.className = "natural-link-blocked";
      }
    }
    if (element.tagName === "IMG") {
      const original = attributes.find((attribute) => attribute.name.toLowerCase() === "src")?.value || "";
      const alt = attributes.find((attribute) => attribute.name.toLowerCase() === "alt")?.value || "Artifact image";
      const caption = attributes.find((attribute) => attribute.name.toLowerCase() === "title")?.value || "";
      element.setAttribute("alt", alt);
      if (caption) element.setAttribute("data-artifact-caption", caption);
      const asset = original.match(/^asset:([A-Za-z0-9._:-]+)$/i);
      if (asset) {
        element.removeAttribute("src");
        element.setAttribute("data-artifact-asset-id", asset[1]);
      } else {
        const src = safeDocumentUrl(original, { image: true });
        if (src && /^https:\/\//i.test(src)) {
          element.removeAttribute("src");
          element.setAttribute("data-artifact-web-image-url", src);
        } else if (src && safeImageDataUrl(src)) {
          element.setAttribute("src", src);
        } else {
          element.removeAttribute("src");
          element.className = "natural-image-unavailable";
        }
      }
    }
  }
  return '<article class="natural-document">' + template.innerHTML + "</article>";
}

function naturalSectionCount(documentValue) {
  if (!isNaturalDocument(documentValue)) return Array.isArray(documentValue?.sections) ? documentValue.sections.length : 0;
  const headings = clean(documentValue?.content || documentValue?.markdown).match(/^##\s+.+$/gm);
  return Math.max(1, headings?.length || 0);
}

async function hydrateArtifact(artifactId, payload, metadata = {}) {
  if (!artifactId || artifactHydrationId === artifactId || !appConnected) return;
  artifactHydrationId = artifactId;
  try {
    const result = await app.callServerTool({ name: "presentation_artifact_app_get", arguments: { artifactId } });
    if (result?.isError) throw new Error("ForgeLink could not hydrate the artifact body.");
    const hydrated = toolResultPayload(result)?.artifact;
    if (!hydrated?.document) throw new Error("ForgeLink returned an incomplete artifact body.");
    render({ ...payload, artifact: hydrated }, metadata);
  } catch (error) {
    root.innerHTML = '<div class="viewer-state viewer-state-error"><div class="viewer-state-icon">' + icon("alert") +
      '</div><div class="section-kicker">FORGELINK ARTIFACT</div><h2>Artifact loading failed</h2><p>' + esc(clean(error?.message || error)) + '</p></div>';
  } finally {
    if (artifactHydrationId === artifactId) artifactHydrationId = "";
  }
}

function renderRevisionState() {
  if (!latestArtifactPayload) return;
  if (selectedArtifactRevision && selectedArtifactDocument && latestArtifactItem) {
    const historicalArtifact = { ...latestArtifactItem, selectedRevision: selectedArtifactRevision, document: selectedArtifactDocument };
    const metadata = { ...latestArtifactMetadata, "forgelink/artifact": historicalArtifact };
    render({ ...latestArtifactPayload, artifact: historicalArtifact }, metadata);
  } else {
    render(latestArtifactPayload, latestArtifactMetadata);
  }
}

async function viewArtifactRevision(revision) {
  if (revisionActionActive || !latestArtifactItem?.id || !latestArtifactPayload) return;
  const target = Number(revision);
  const latestRevision = Number(latestArtifactItem.revisions || 1);
  if (!Number.isInteger(target) || target < 1 || target > latestRevision) return;
  if (target === latestRevision) {
    selectedArtifactRevision = null;
    selectedArtifactDocument = null;
    revisionActionError = "";
    renderRevisionState();
    return;
  }
  revisionActionActive = true;
  revisionActionError = "";
  try {
    const result = await app.callServerTool({
      name: "presentation_artifact_app_revision_get",
      arguments: { artifactId: latestArtifactItem.id, revision: target },
    });
    if (result?.isError) throw new Error("ForgeLink could not load that historical version.");
    const historical = toolResultPayload(result)?.artifact;
    if (!historical?.document || historical.id !== latestArtifactItem.id || historical.revision !== target) {
      throw new Error("ForgeLink returned an incomplete or mismatched historical version.");
    }
    selectedArtifactRevision = target;
    selectedArtifactDocument = historical.document;
  } catch (error) {
    revisionActionError = clean(error?.message || error || "Could not load this version.");
  } finally {
    revisionActionActive = false;
    renderRevisionState();
  }
}

function previewText(documentValue) {
  const summary = clean(documentValue?.summary);
  if (summary) return summary;

  if (documentValue?.content && typeof documentValue.content === "string") {
    const lines = documentValue.content.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#') && !l.startsWith('```') && !l.startsWith('|'));
    if (lines.length && lines[0]) return lines[0];
  }

  for (const section of documentValue?.sections || []) {
    for (const block of section?.blocks || []) {
      const candidate = clean(block?.text || block?.content);
      if (candidate) return candidate;
    }
  }

  return "Open the full artifact to review the complete document.";
}

function toolResultPayload(result) {
  if (result?.structuredContent && typeof result.structuredContent === "object") return result.structuredContent;
  for (const part of result?.content || []) {
    if (part?.type !== "text" || typeof part.text !== "string") continue;
    try { return JSON.parse(part.text); } catch {}
  }
  return null;
}

function cacheArtifactImage(key, loader) {
  if (artifactImageCache.has(key)) {
    const cached = artifactImageCache.get(key);
    artifactImageCache.delete(key);
    artifactImageCache.set(key, cached);
    return cached;
  }
  const pending = Promise.resolve().then(loader);
  artifactImageCache.set(key, pending);
  while (artifactImageCache.size > MAX_ARTIFACT_IMAGE_CACHE_ENTRIES) {
    artifactImageCache.delete(artifactImageCache.keys().next().value);
  }
  pending.catch(() => {
    if (artifactImageCache.get(key) === pending) artifactImageCache.delete(key);
  });
  return pending;
}

async function fetchArtifactWebImage(url, hint = {}) {
  if (!/^https:\/\//i.test(clean(url))) throw new Error("Only HTTPS images can be loaded from a website.");
  if (!appConnected || !app.getHostCapabilities?.()?.serverTools) throw new Error("The host cannot securely retrieve website images.");
  const result = await app.callServerTool({
    name: "presentation_artifact_web_image_get",
    arguments: { url: clean(url) },
  });
  if (result?.isError) throw new Error("The website image could not be loaded securely.");
  const payload = toolResultPayload(result);
  const dataUrl = safeImageDataUrl(payload?.image?.dataUrl);
  if (!dataUrl) throw new Error("The image proxy returned an unsupported image.");
  return {
    dataUrl,
    role: inferArtifactImageRole({ alt: hint.alt, title: hint.title, source: url }),
  };
}

async function fetchArtifactAsset(artifactId, assetId) {
  if (!clean(artifactId) || !clean(assetId)) throw new Error("The artifact image asset reference is incomplete.");
  if (!appConnected || !app.getHostCapabilities?.()?.serverTools) throw new Error("The host cannot retrieve approved artifact images.");
  const result = await app.callServerTool({
    name: "presentation_artifact_asset_get",
    arguments: { artifactId: clean(artifactId), assetId: clean(assetId) },
  });
  if (result?.isError) throw new Error("The approved artifact image could not be loaded.");
  const payload = toolResultPayload(result);
  const dataUrl = safeImageDataUrl(payload?.asset?.dataUrl);
  if (!dataUrl) throw new Error("The artifact asset returned an unsupported image.");
  return { dataUrl, role: inferArtifactImageRole(payload.asset), asset: payload.asset };
}

async function fetchArtifactVideo(artifactId, assetId) {
  if (!clean(artifactId) || !clean(assetId)) throw new Error("The artifact video asset reference is incomplete.");
  if (!appConnected || !app.getHostCapabilities?.()?.serverTools) throw new Error("The host cannot retrieve approved artifact videos.");
  const result = await app.callServerTool({
    name: "presentation_artifact_asset_get",
    arguments: { artifactId: clean(artifactId), assetId: clean(assetId) },
  });
  if (result?.isError) throw new Error("The approved artifact video could not be loaded.");
  const payload = toolResultPayload(result);
  if (payload?.asset?.type !== "video") throw new Error("The requested artifact asset is not a video.");
  const dataUrl = safeVideoDataUrl(payload?.asset?.dataUrl);
  if (!dataUrl) throw new Error("The artifact asset returned an unsupported video.");
  return { dataUrl, asset: payload.asset };
}

function prepareArtifactImageFigure(image, privateAsset) {
  const caption = clean(image.dataset.artifactCaption || image.title);
  const role = inferArtifactImageRole({
    alt: image.alt,
    title: caption,
    source: image.dataset.artifactWebImageUrl || image.dataset.artifactAssetId,
  });
  let figure = image.closest("figure");
  if (!figure) {
    figure = document.createElement("figure");
    const parent = image.parentElement;
    const isImageParagraph = parent?.tagName === "P" && [...parent.childNodes].every((node) =>
      node === image || (node.nodeType === Node.TEXT_NODE && !clean(node.textContent)));
    if (isImageParagraph) parent.replaceWith(figure);
    else image.replaceWith(figure);
    figure.appendChild(image);
  }
  figure.classList.add("natural-image", "natural-image-role-" + role);
  figure.classList.add(privateAsset ? "natural-private-image" : "natural-web-image");
  if (caption && !figure.querySelector("figcaption")) {
    const figcaption = document.createElement("figcaption");
    figcaption.textContent = caption;
    figure.appendChild(figcaption);
  }
  image.loading = "lazy";
  image.decoding = "async";
  image.classList.add("artifact-image-loading");
  image.setAttribute("aria-busy", "true");
  return figure;
}

function replaceArtifactImageWithFallback(image, error) {
  if (!image?.isConnected) return;
  const placeholder = document.createElement("div");
  placeholder.className = "artifact-image-unavailable";
  placeholder.setAttribute("role", "img");
  placeholder.setAttribute("aria-label", clean(image.alt || "Image unavailable"));
  const heading = document.createElement("strong");
  heading.textContent = "Image unavailable";
  const detail = document.createElement("span");
  detail.textContent = "The image could not be retrieved securely.";
  placeholder.append(heading, detail);
  image.replaceWith(placeholder);
  if (error) console.warn("ForgeLink artifact image could not be loaded", clean(error?.message || error));
}

async function hydrateArtifactImages() {
  const images = [...root.querySelectorAll("img[data-artifact-asset-id], img[data-artifact-web-image-url]")]
    .slice(0, MAX_ARTIFACT_IMAGES_PER_DOCUMENT);
  for (const image of images) {
    if (!image.isConnected) continue;
    const assetId = clean(image.dataset.artifactAssetId);
    const url = clean(image.dataset.artifactWebImageUrl);
    const privateAsset = Boolean(assetId);
    const artifactId = clean(currentArtifact?.item?.id);
    const key = privateAsset ? "asset:" + artifactId + ":" + assetId : "web:" + url;
    prepareArtifactImageFigure(image, privateAsset);
    try {
      const loaded = await cacheArtifactImage(key, async () => privateAsset
        ? await fetchArtifactAsset(artifactId, assetId)
        : await fetchArtifactWebImage(url, { alt: image.alt, title: image.dataset.artifactCaption }));
      if (!image.isConnected) continue;
      const dataUrl = safeImageDataUrl(loaded?.dataUrl);
      if (!dataUrl) throw new Error("The retrieved image failed validation.");
      image.src = dataUrl;
      image.classList.remove("artifact-image-loading");
      image.removeAttribute("aria-busy");
      image.removeAttribute("data-artifact-asset-id");
      image.removeAttribute("data-artifact-web-image-url");
      if (loaded?.role) {
        const figure = image.closest("figure");
        if (figure) {
          for (const name of ["logo", "screenshot", "diagram", "photo", "generic"]) figure.classList.remove("natural-image-role-" + name);
          figure.classList.add("natural-image-role-" + loaded.role);
        }
      }
    } catch (error) {
      replaceArtifactImageWithFallback(image, error);
    }
  }
}

function replaceArtifactVideoWithFallback(video, error) {
  if (!video?.isConnected) return;
  const placeholder = document.createElement("div");
  placeholder.className = "artifact-video-unavailable";
  placeholder.setAttribute("role", "status");
  const heading = document.createElement("strong");
  heading.textContent = "Video unavailable";
  const detail = document.createElement("span");
  detail.textContent = "The video could not be retrieved securely.";
  placeholder.append(heading, detail);
  video.replaceWith(placeholder);
  if (error) console.warn("ForgeLink artifact video could not be loaded", clean(error?.message || error));
}

async function hydrateArtifactVideos() {
  const videos = [...root.querySelectorAll("video[data-artifact-video-id]")].slice(0, 4);
  const artifactId = clean(currentArtifact?.item?.id);
  for (const video of videos) {
    const assetId = clean(video.dataset.artifactVideoId);
    try {
      const loaded = await fetchArtifactVideo(artifactId, assetId);
      if (!video.isConnected) continue;
      video.src = loaded.dataUrl;
      video.removeAttribute("data-artifact-video-id");
      video.load();
      video.addEventListener("error", () => replaceArtifactVideoWithFallback(video), { once: true });
    } catch (error) {
      replaceArtifactVideoWithFallback(video, error);
    }
  }
}

function workflowStatusCopy(status) {
  const copy = {
    awaiting_user_review: ["Approval required", "Review the plan, then approve once to resume this exact workflow."],
    running: ["Approved · execution resumed", "ForgeLink is continuing the approved workflow from its persisted state."],
    ready_for_verification: ["Execution complete", "Implementation finished and the workflow is ready for verification."],
    review_required: ["Review required", "Worker execution reached another explicit review boundary."],
    completed: ["Completed", "This engineering workflow has completed."],
    cancelled: ["Declined", "This implementation workflow was declined and will not execute."],
    failed: ["Workflow failed", "ForgeLink stopped this workflow because execution failed."],
    recovery_error: ["Recovery blocked", "ForgeLink could not safely recover this persisted workflow."],
  };
  return copy[status] || [humanize(status || "workflow"), "ForgeLink has a persisted workflow linked to this implementation plan."];
}

function renderWorkflowApproval() {
  const slot = root.querySelector("#workflow-approval-slot");
  if (!slot) return;
  const documentValue = currentArtifact?.documentValue;
  if (!documentValue || clean(documentValue.type) !== "implementation-plan") {
    slot.innerHTML = "";
    return;
  }

  if (!appConnected || workflowLookupActive) {
    slot.innerHTML = '<section class="workflow-approval-card workflow-loading"><div class="workflow-approval-icon">' + icon("shield") +
      '</div><div class="workflow-approval-copy"><div class="workflow-approval-kicker">EXECUTION GATE</div><h3>Checking linked workflow…</h3><p>ForgeLink is resolving this plan against its persisted engineering workflow.</p></div></section>';
    return;
  }

  if (!linkedWorkflow) {
    slot.innerHTML = "";
    return;
  }

  const status = clean(linkedWorkflow.status);
  const [title, description] = workflowStatusCopy(status);
  const awaiting = status === "awaiting_user_review";
  const tone = awaiting ? "workflow-warning" : status === "cancelled" || status === "failed" || status === "recovery_error" ? "workflow-danger" : "workflow-success";
  const error = workflowActionError ? '<div class="workflow-action-error">' + esc(workflowActionError) + '</div>' : "";
  const actions = awaiting
    ? '<div class="workflow-approval-actions"><button class="workflow-button workflow-approve" id="workflow-approve" type="button"' + (workflowActionActive ? " disabled" : "") + '>' +
        icon("check") + '<span>' + (workflowActionActive ? "Applying…" : "Approve & continue") + '</span></button>' +
      '<button class="workflow-button workflow-decline" id="workflow-decline" type="button"' + (workflowActionActive ? " disabled" : "") + '>' +
        icon("x") + '<span>Decline</span></button></div>'
    : "";

  slot.innerHTML = '<section class="workflow-approval-card ' + tone + '"><div class="workflow-approval-icon">' + icon(awaiting ? "shield" : status === "cancelled" || status === "failed" || status === "recovery_error" ? "alert" : "check") +
    '</div><div class="workflow-approval-copy"><div class="workflow-approval-topline"><div><div class="workflow-approval-kicker">IMPLEMENTATION PLAN</div><h3>' + esc(title) +
    '</h3></div><span class="workflow-status-pill">' + esc(humanize(status)) + '</span></div><p>' + esc(description) +
    '</p><div class="workflow-approval-meta"><span>Workflow</span><code>' + esc(linkedWorkflow.id || "") + '</code></div>' + error + actions + '</div></section>';

  root.querySelector("#workflow-approve")?.addEventListener("click", () => void decideLinkedWorkflow("approve"));
  root.querySelector("#workflow-decline")?.addEventListener("click", () => void decideLinkedWorkflow("decline"));
}

async function refreshLinkedWorkflow({ force = false } = {}) {
  const artifactId = clean(currentArtifact?.item?.id);
  const documentValue = currentArtifact?.documentValue;
  if (!artifactId || clean(documentValue?.type) !== "implementation-plan" || !appConnected) return;
  if (!force && linkedWorkflowArtifactIdentity === artifactId && linkedWorkflow) {
    renderWorkflowApproval();
    return;
  }

  linkedWorkflowArtifactIdentity = artifactId;
  workflowLookupActive = true;
  workflowActionError = "";
  renderWorkflowApproval();
  try {
    if (!app.getHostCapabilities?.()?.serverTools) throw new Error("This ChatGPT host does not expose MCP server-tool calls to the artifact.");
    const result = await app.callServerTool({ name: "engineering_workflow_list", arguments: { limit: 200 } });
    if (result?.isError) throw new Error("ForgeLink could not inspect the linked engineering workflow.");
    const payload = toolResultPayload(result);
    linkedWorkflow = (payload?.workflows || []).find((workflow) => clean(workflow?.primaryArtifactId) === artifactId) || null;
  } catch (error) {
    linkedWorkflow = null;
    workflowActionError = clean(error?.message || error || "Workflow lookup failed.");
  } finally {
    workflowLookupActive = false;
    renderWorkflowApproval();
    queueHostSizeReport();
  }
}

async function decideLinkedWorkflow(decision) {
  if (workflowActionActive || !linkedWorkflow?.id) return;
  workflowActionActive = true;
  workflowActionError = "";
  renderWorkflowApproval();
  try {
    const approving = decision === "approve";
    const result = await app.callServerTool({
      name: approving ? "engineering_workflow_approve" : "engineering_workflow_cancel",
      arguments: approving
        ? {
            workflowId: linkedWorkflow.id,
            approvedBy: "forgelink-inline-owner",
            note: "Approved from the ForgeLink implementation-plan MCP App. Resume the persisted workflow immediately.",
          }
        : {
            workflowId: linkedWorkflow.id,
            message: "Declined from the ForgeLink implementation-plan MCP App.",
          },
    });
    if (result?.isError) throw new Error(approving ? "ForgeLink rejected the workflow approval." : "ForgeLink could not cancel the workflow.");

    await refreshLinkedWorkflow({ force: true });

    try {
      const message = approving
        ? "I approved the ForgeLink implementation plan in the inline approval card. Continue the same persisted workflow " + linkedWorkflow.id + " now. Do not ask me to type 'go for it' or repeat this approval; only ask again if a new protected capability or new filesystem scope requires separate permission."
        : "I declined the ForgeLink implementation plan in the inline approval card. Do not execute workflow " + linkedWorkflow.id + ".";
      const messageResult = await app.sendMessage({ role: "user", content: [{ type: "text", text: message }] });
      if (messageResult?.isError) throw new Error("Chat continuation was rejected by the host.");
    } catch (error) {
      workflowActionError = "The workflow decision was saved, but ChatGPT could not auto-submit the continuation message. " + clean(error?.message || "");
    }
  } catch (error) {
    workflowActionError = clean(error?.message || error || "Workflow action failed.");
  } finally {
    workflowActionActive = false;
    renderWorkflowApproval();
    queueHostSizeReport();
  }
}

function queueHostSizeReport() {
  if (!appConnected || displayMode === "fullscreen") return;

  if (sizeReportFrame) cancelAnimationFrame(sizeReportFrame);
  sizeReportFrame = requestAnimationFrame(() => {
    sizeReportFrame = requestAnimationFrame(() => {
      sizeReportFrame = 0;
      const container = root.querySelector(".artifact-app") || root;
      const height = Math.max(1, Math.ceil(container.getBoundingClientRect().height));
      void app.sendSizeChanged({ height }).catch((error) => {
        console.warn("ForgeLink could not report artifact height to the host", error);
      });
    });
  });
}

function setArtifactExpanded(expanded) {
  artifactExpanded = Boolean(expanded);
  const container = root.querySelector(".artifact-app");
  if (!container) return;

  container.classList.toggle("is-expanded", artifactExpanded);
  container.classList.toggle("is-collapsed", !artifactExpanded);
  container.dataset.expanded = String(artifactExpanded);

  const toggleButton = root.querySelector("#toggle-artifact");
  if (toggleButton) {
    toggleButton.setAttribute("aria-expanded", String(artifactExpanded));
    toggleButton.title = artifactExpanded ? "Collapse this artifact in chat" : "View the full artifact in chat";
    const label = toggleButton.querySelector(".toggle-label");
    if (label) label.textContent = artifactExpanded ? "Collapse artifact" : "View full artifact";
  }

  if (!artifactExpanded) {
    const expandedContent = root.querySelector(".artifact-expanded-content");
    if (expandedContent) expandedContent.scrollTop = 0;
  }

  queueHostSizeReport();
}

async function openArtifactAppView(button) {
  pendingFullscreenPreviousExpanded = artifactExpanded;
  setArtifactExpanded(true);

  try {
    const context = app.getHostContext?.();
    if (Array.isArray(context?.availableDisplayModes) && !context.availableDisplayModes.includes("fullscreen")) {
      pendingFullscreenPreviousExpanded = null;
      flashButtonLabel(button, "Expanded here");
      return;
    }

    const result = await app.requestDisplayMode({ mode: "fullscreen" });
    if (result?.mode === "fullscreen") {
      expandedBeforeFullscreen = pendingFullscreenPreviousExpanded ?? expandedBeforeFullscreen;
      pendingFullscreenPreviousExpanded = null;
      displayMode = "fullscreen";
      document.documentElement.dataset.displayMode = displayMode;
      setArtifactExpanded(true);
      flashButtonLabel(button, "Opened");
    } else {
      pendingFullscreenPreviousExpanded = null;
      flashButtonLabel(button, "Expanded here");
    }
  } catch (error) {
    pendingFullscreenPreviousExpanded = null;
    console.warn("ForgeLink focused app view unavailable; keeping artifact expanded inline", error);
    flashButtonLabel(button, "Expanded here");
  }
}

async function copyCurrentArtifact(button) {
  if (!currentArtifact) return;
  try {
    await copyText(artifactToMarkdown(currentArtifact.item, currentArtifact.documentValue));
    flashButtonLabel(button, "Copied");
  } catch (error) {
    console.error("ForgeLink artifact copy failed", error);
    flashButtonLabel(button, "Copy failed", 1800);
  }
}

function accessLevelLabel(access) {
  return access === "read_write" ? "Read + write" : "Read only";
}

function renderAccessRequest() {
  const request = currentAccessRequest;
  if (!request) return;
  const pending = clean(request.status || "pending") === "pending";
  const risky = Boolean(request.requiresExtraConfirmation || request.isDriveRoot);
  const approved = clean(request.status) === "approved";
  const denied = clean(request.status) === "denied";
  const actionLabel = accessActionActive
    ? "Applying…"
    : risky && !accessRiskConfirmed
      ? "Review risk"
      : "Allow once";
  const error = accessActionError ? '<div class="workflow-action-error">' + esc(accessActionError) + '</div>' : "";
  const warning = risky
    ? '<div class="access-risk-warning">' + icon("alert") +
        '<div><strong>High-risk scope</strong><span>This path is a drive root, user root, system location, or similarly sensitive scope. A second confirmation is required.</span></div></div>'
    : "";
  const result = approved
    ? '<div class="access-resolution access-resolution-success">' + icon("check") + '<span>Allowed once. The grant is consumed by the next authorized operation.</span></div>'
    : denied
      ? '<div class="access-resolution access-resolution-denied">' + icon("x") + '<span>Denied. No filesystem grant was created.</span></div>'
      : "";

  root.innerHTML = '<div class="artifact-app access-request-app is-collapsed"><div class="ambient ambient-one"></div><div class="ambient ambient-two"></div>' +
    '<header class="artifact-hero access-request-hero"><div class="hero-top"><div class="brand"><div class="artifact-logo" role="img" aria-label="ForgeLink"></div>' +
    '<div class="brand-copy"><span class="brand-name">ForgeLink</span><span class="brand-divider"></span><span class="document-kind">Security approval</span></div></div></div>' +
    '<div class="hero-content"><div class="hero-eyebrow">ONE-TIME FILESYSTEM ACCESS</div><h1>ForgeLink needs another directory</h1>' +
    '<p class="compact-summary">Review the exact scope below. Approval applies once to this request and does not become a permanent folder grant.</p></div></header>' +
    '<main class="access-request-body"><section class="access-request-card">' +
      '<div class="access-request-row"><span>Directory</span><code>' + esc(request.path || "") + '</code></div>' +
      '<div class="access-request-row"><span>Access</span><strong>' + esc(accessLevelLabel(request.access)) + '</strong></div>' +
      '<div class="access-request-row"><span>Scope</span><strong>One operation only</strong></div>' +
      '<div class="access-request-row access-request-reason"><span>Reason</span><p>' + esc(request.justification || "ForgeLink needs this directory to continue the current task.") + '</p></div>' +
      warning + error + result +
      (pending ? '<div class="workflow-approval-actions access-request-actions">' +
        '<button class="workflow-button workflow-approve" id="access-allow-once" type="button"' + (accessActionActive ? " disabled" : "") + '>' +
          icon(risky && !accessRiskConfirmed ? "shield" : "check") + '<span>' + esc(actionLabel) + '</span></button>' +
        '<button class="workflow-button workflow-decline" id="access-deny" type="button"' + (accessActionActive ? " disabled" : "") + '>' +
          icon("x") + '<span>Deny</span></button></div>' : "") +
    '</section></main></div>';

  root.querySelector("#access-allow-once")?.addEventListener("click", () => {
    if (risky && !accessRiskConfirmed) {
      accessRiskConfirmed = true;
      renderAccessRequest();
      return;
    }
    void decidePathAccess("allow_once");
  });
  root.querySelector("#access-deny")?.addEventListener("click", () => void decidePathAccess("deny"));
  queueHostSizeReport();
}

async function decidePathAccess(decision) {
  if (accessActionActive || !currentAccessRequest?.requestId) return;
  accessActionActive = true;
  accessActionError = "";
  renderAccessRequest();
  const requestId = currentAccessRequest.requestId;
  const requestedPath = currentAccessRequest.path || "";
  try {
    if (!app.getHostCapabilities?.()?.serverTools) throw new Error("This ChatGPT host does not expose MCP server-tool calls to the approval card.");
    const result = await app.callServerTool({
      name: "resolve_path_access_once",
      arguments: { requestId, decision },
    });
    if (result?.isError) throw new Error("ForgeLink rejected the access decision.");
    const payload = toolResultPayload(result);
    currentAccessRequest = {
      ...currentAccessRequest,
      ...(payload?.accessRequest || payload || {}),
      requestId,
    };
    if (!currentAccessRequest.status) currentAccessRequest.status = decision === "deny" ? "denied" : "approved";
    renderAccessRequest();

    let continuationTokenVisible = "";
    if (decision === "allow_once") {
      const capabilityToken = clean(payload?.capabilityToken);
      const intendedTool = clean(payload?.intendedTool || currentAccessRequest.intendedTool);
      if (!capabilityToken || !intendedTool) throw new Error("ForgeLink approved the request without returning a bound one-time capability.");

      const modelContext = [
        "FORGELINK ONE-TIME ACCESS CAPABILITY",
        "Use exactly once in this conversation.",
        "Call use_path_access_once with the capability token below, the bound tool name, and the original tool arguments.",
        "Capability token: " + capabilityToken,
        "Bound tool: " + intendedTool,
        "Approved directory: " + requestedPath,
        "Do not reuse this capability, do not transfer it to another scope, and do not request persistent access.",
      ].join("\n");

      try {
        const contextResult = await app.updateModelContext({ content: [{ type: "text", text: modelContext }] });
        if (contextResult?.isError) throw new Error("Host rejected the private model-context update.");
      } catch {
        continuationTokenVisible = " Capability token: " + capabilityToken + ". Bound tool: " + intendedTool + ".";
      }
    }

    const prompt = decision === "allow_once"
      ? "I approved one-time ForgeLink access to " + requestedPath + " for the current task. Continue the original operation now through use_path_access_once. The capability is single-use and scoped to this approval." + continuationTokenVisible
      : "I denied ForgeLink access to " + requestedPath + ". Do not access that directory; continue only with already-approved scopes or ask for a different exact scope if genuinely necessary.";
    const messageResult = await app.sendMessage({ role: "user", content: [{ type: "text", text: prompt }] });
    if (messageResult?.isError) throw new Error("Chat continuation was rejected by the host.");
  } catch (error) {
    accessActionError = clean(error?.message || error || "Access decision failed.");
  } finally {
    accessActionActive = false;
    renderAccessRequest();
  }
}

function renderMaintenanceRequest() {
  const request = currentMaintenanceRequest;
  if (!request) return;
  const status = clean(request.status || "pending");
  const pending = status === "pending";
  const approved = status === "approved" || status === "activating";
  const active = status === "active";
  const denied = status === "denied";
  const error = maintenanceActionError ? '<div class="workflow-action-error">' + esc(maintenanceActionError) + '</div>' : "";
  const stateCard = active
    ? '<div class="access-resolution access-resolution-success">' + icon("check") + '<span>Maintenance is active. ForgeLink will automatically return to protected mode when the 15-minute window expires.</span></div>'
    : approved
      ? '<div class="maintenance-activating">' + icon("shield") + '<div><strong>Owner approval saved</strong><span>Waiting for the local ForgeLink desktop enforcer to restart the backend with the expiring maintenance capability.</span></div></div>'
      : denied
        ? '<div class="access-resolution access-resolution-denied">' + icon("x") + '<span>Denied. Protected ForgeLink source remains remote read-only.</span></div>'
        : "";

  root.innerHTML = '<div class="artifact-app access-request-app maintenance-request-app is-collapsed"><div class="ambient ambient-one"></div><div class="ambient ambient-two"></div>' +
    '<header class="artifact-hero access-request-hero"><div class="hero-top"><div class="brand"><div class="artifact-logo" role="img" aria-label="ForgeLink"></div>' +
    '<div class="brand-copy"><span class="brand-name">ForgeLink</span><span class="brand-divider"></span><span class="document-kind">Protected maintenance approval</span></div></div></div>' +
    '<div class="hero-content"><div class="hero-eyebrow">SECURITY-SENSITIVE OWNER APPROVAL</div><h1>Allow protected-source maintenance?</h1>' +
    '<p class="compact-summary">ForgeLink needs a temporary maintenance window to modify its own protected runtime/security source. The model can request this window but cannot approve it.</p></div></header>' +
    '<main class="access-request-body"><section class="access-request-card maintenance-request-card">' +
      '<div class="access-request-row"><span>Capability</span><strong>Modify protected ForgeLink source</strong></div>' +
      '<div class="access-request-row"><span>Duration</span><strong>15 minutes · automatic expiry</strong></div>' +
      '<div class="access-request-row"><span>Restart</span><strong>Backend and tunnels restart to enter protected maintenance mode</strong></div>' +
      '<div class="access-request-row access-request-reason"><span>Reason</span><p>' + esc(request.justification || "A requested ForgeLink implementation requires a reviewed change to protected source.") + '</p></div>' +
      '<div class="access-risk-warning">' + icon("alert") + '<div><strong>High-impact maintenance capability</strong><span>During this window approved coding tools may modify ForgeLink security/runtime source. The window cannot be made permanent and automatically closes after 15 minutes.</span></div></div>' +
      error + stateCard +
      (pending ? '<div class="workflow-approval-actions access-request-actions">' +
        '<button class="workflow-button workflow-approve" id="maintenance-allow" type="button"' + (maintenanceActionActive ? " disabled" : "") + '>' +
          icon("shield") + '<span>' + (maintenanceActionActive ? "Applying…" : "Allow maintenance for 15 min") + '</span></button>' +
        '<button class="workflow-button workflow-decline" id="maintenance-deny" type="button"' + (maintenanceActionActive ? " disabled" : "") + '>' +
          icon("x") + '<span>Deny</span></button></div>' : "") +
    '</section></main></div>';

  root.querySelector("#maintenance-allow")?.addEventListener("click", () => void decideSecurityMaintenance("allow"));
  root.querySelector("#maintenance-deny")?.addEventListener("click", () => void decideSecurityMaintenance("deny"));
  queueHostSizeReport();
}

async function waitForSecurityMaintenanceActive(timeoutMs = 45000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 900));
    try {
      const result = await app.callServerTool({ name: "security_maintenance_status", arguments: {} });
      if (result?.isError) continue;
      const payload = toolResultPayload(result);
      if (payload?.maintenance?.active === true || payload?.active === true) return payload?.maintenance || payload;
    } catch {}
  }
  throw new Error("ForgeLink did not return in protected maintenance mode within the expected restart window.");
}

async function decideSecurityMaintenance(decision) {
  if (maintenanceActionActive || !currentMaintenanceRequest?.requestId) return;
  maintenanceActionActive = true;
  maintenanceActionError = "";
  renderMaintenanceRequest();
  const requestId = currentMaintenanceRequest.requestId;
  try {
    if (!app.getHostCapabilities?.()?.serverTools) throw new Error("This ChatGPT host does not expose MCP server-tool calls to the approval card.");
    const result = await app.callServerTool({
      name: "resolve_security_maintenance",
      arguments: { requestId, decision },
    });
    if (result?.isError) throw new Error("ForgeLink rejected the maintenance decision.");

    const payload = toolResultPayload(result);
    currentMaintenanceRequest = {
      ...currentMaintenanceRequest,
      ...(payload?.maintenanceRequest || payload || {}),
      requestId,
    };
    if (!currentMaintenanceRequest.status) currentMaintenanceRequest.status = decision === "deny" ? "denied" : "approved";
    renderMaintenanceRequest();

    if (decision === "allow") {
      currentMaintenanceRequest.status = "activating";
      renderMaintenanceRequest();
      const continuationPromise = app.sendMessage({
        role: "user",
        content: [{
          type: "text",
          text: "I approved ForgeLink protected-source maintenance for 15 minutes in the inline security card. Resume the same protected implementation now. Verify the authoritative maintenance state before the protected write; if the desktop enforcer is still activating it, retry the status check without asking me to approve again.",
        }],
      });

      const activeState = await waitForSecurityMaintenanceActive();
      currentMaintenanceRequest = {
        ...currentMaintenanceRequest,
        status: "active",
        expiresAt: activeState?.expiresAt || currentMaintenanceRequest.expiresAt,
      };
      renderMaintenanceRequest();

      const messageResult = await continuationPromise;
      if (messageResult?.isError) throw new Error("Chat continuation was rejected by the host.");
    } else {
      const messageResult = await app.sendMessage({
        role: "user",
        content: [{
          type: "text",
          text: "I denied ForgeLink protected-source maintenance. Do not modify protected ForgeLink source.",
        }],
      });
      if (messageResult?.isError) throw new Error("Chat continuation was rejected by the host.");
    }
  } catch (error) {
    maintenanceActionError = clean(error?.message || error || "Maintenance decision failed.");
  } finally {
    maintenanceActionActive = false;
    renderMaintenanceRequest();
  }
}

function permissionTitle(request) {
  if (request.kind === 'folder') return 'Allow folder access?';
  if (request.kind === 'terminal') return 'Allow Terminal access?';
  if (request.kind === 'windows') return 'Allow Windows Control?';
  return 'Enable protected-source maintenance?';
}

function permissionLevel(request) {
  if (request.kind === 'folder') return request.level === 'read_write' ? 'Read and modify files' : 'Read files';
  if (request.kind === 'terminal') return request.level === 'full' ? 'Full Headless Terminal' : 'Guarded project tasks';
  if (request.kind === 'windows') return request.level === 'full' ? 'Full Windows Control' : 'Windows Read and screenshots';
  return 'Modify protected ForgeLink runtime/security source';
}

function renderPermissionRequest() {
  const request = currentPermissionRequest;
  if (!request) return;
  const expiresAt = Date.parse(request.expiresAt || '');
  const expired = request.status === 'expired' || (Number.isFinite(expiresAt) && expiresAt <= Date.now());
  const pending = request.status === 'pending' && !expired;
  const highRisk = request.risk !== 'normal';
  const lifetime = request.persistent ? 'Until revoked' : '15 minutes';
  const decisionStage = highRisk && !permissionRiskConfirmed ? '1 of 2 · Review impact' : highRisk ? '2 of 2 · Confirm access' : 'Ready for decision';
  const maintenanceGrantStatus = request.kind === 'maintenance' ? request.grant?.status : '';
  const approvedMessage = maintenanceGrantStatus === 'awaiting_desktop_enforcer' || maintenanceGrantStatus === 'activating'
    ? 'Approval recorded. Restarting ForgeLink securely…'
    : maintenanceGrantStatus === 'reconnecting'
      ? 'ForgeLink is restarting. Waiting for the protected backend to reconnect…'
      : maintenanceGrantStatus === 'active'
        ? 'ForgeLink reconnected with protected maintenance active. Resuming this chat now…'
        : maintenanceGrantStatus === 'resumed'
          ? 'ForgeLink reconnected. This chat resumed automatically.'
          : 'Approved. ForgeLink applied this exact permission.';
  const outcome = request.status === 'approved'
    ? '<div class="access-resolution access-resolution-success">' + icon('check') + '<span>' + approvedMessage + '</span></div>'
    : request.status === 'denied'
      ? '<div class="access-resolution access-resolution-denied">' + icon('x') + '<span>Denied. No new permission was granted.</span></div>'
      : expired
        ? '<div class="access-resolution access-resolution-denied">' + icon('x') + '<span>This approval request expired. Ask ChatGPT to request it again.</span></div>' : '';
  const impactText = request.kind === 'folder'
    ? 'This broad location may include personal or system files. Windows file permissions still apply.'
    : request.kind === 'terminal'
      ? 'Full Terminal can reach beyond approved folder roots. ForgeLink safety rules and Windows permissions still apply.'
      : request.kind === 'windows'
        ? 'Full Windows Control can inspect the desktop and act on exact apps or Settings destinations.'
        : 'The desktop enforcer will restart ForgeLink for a temporary protected-source maintenance window.';
  const warning = highRisk
    ? '<div class="permission-impact-card' + (permissionRiskConfirmed ? ' is-reviewed' : '') + '">' + icon(permissionRiskConfirmed ? 'check' : 'alert') +
      '<div class="permission-impact-copy"><div class="permission-impact-heading"><strong>' +
      (permissionRiskConfirmed ? 'Impact reviewed' : 'High-impact permission') +
      '</strong><span>' + (permissionRiskConfirmed ? 'Ready for final approval' : 'Review required before approval') + '</span></div>' +
      '<p>' + esc(impactText) + '</p></div></div>' : '';
  const error = permissionActionError ? '<div class="workflow-action-error">' + esc(permissionActionError) + '</div>' : '';
  const allowLabel = permissionActionActive
    ? 'Applying…'
    : highRisk && !permissionRiskConfirmed
      ? 'Review impact'
      : request.kind === 'maintenance'
        ? 'Allow for 15 minutes'
        : request.persistent
          ? 'Allow until revoked'
          : 'Allow for 15 minutes';

  root.innerHTML = '<div class="artifact-app access-request-app permission-request-app"><div class="ambient ambient-one"></div><div class="ambient ambient-two"></div>' +
    '<main class="access-request-body permission-request-body"><section class="permission-decision-card">' +
      '<div class="permission-card-head"><div class="permission-brand-lockup"><div class="artifact-logo" role="img" aria-label="ForgeLink"></div>' +
        '<div class="permission-title-copy"><div class="permission-eyebrow"><span>ForgeLink Security</span><span class="permission-dot"></span><span>Approval required</span></div>' +
        '<h1>' + esc(permissionTitle(request)) + '</h1><p>Review this temporary capability before ForgeLink continues. Only your choice in this card can grant it.</p></div></div>' +
        '<span class="permission-stage-pill">' + esc(pending ? decisionStage : humanize(expired ? 'expired' : request.status)) + '</span></div>' +
      '<div class="permission-summary-grid">' +
        '<div class="permission-summary-item"><span>Capability</span><strong>' + esc(permissionLevel(request)) + '</strong></div>' +
        '<div class="permission-summary-item"><span>Duration</span><strong>' + esc(lifetime) + '</strong></div>' +
        '<div class="permission-summary-item permission-summary-wide"><span>Scope</span><code>' + esc(request.scope || '') + '</code></div>' +
      '</div>' +
      '<div class="permission-reason-block"><span>Request reason</span><p>' + esc(request.reason || 'Needed to complete the current task.') + '</p></div>' +
      warning + error + outcome +
      (pending ? '<div class="permission-continuation-note">' + icon('sparkle') + '<div><strong>Continuous chat</strong><span>Your choice resumes this same conversation automatically. You do not need to type “done”, “approved”, or “continue”.</span></div></div>' +
        '<div class="permission-action-footer"><span class="permission-decision-label">Your decision</span><div class="workflow-approval-actions access-request-actions permission-actions">' +
          '<button class="workflow-button workflow-decline permission-deny" id="permission-deny" type="button"' + (permissionActionActive ? ' disabled' : '') + '>' + icon('x') + '<span>Deny</span></button>' +
          '<button class="workflow-button workflow-approve permission-primary" id="permission-allow" type="button"' + (permissionActionActive ? ' disabled' : '') + '>' + icon(highRisk && !permissionRiskConfirmed ? 'shield' : 'check') + '<span>' + esc(allowLabel) + '</span></button></div></div>' : '') +
    '</section></main></div>';

  root.querySelector('#permission-allow')?.addEventListener('click', () => {
    if (highRisk && !permissionRiskConfirmed) { permissionRiskConfirmed = true; renderPermissionRequest(); return; }
    void decideChatPermission('allow');
  });
  root.querySelector('#permission-deny')?.addEventListener('click', () => void decideChatPermission('deny'));
  queueHostSizeReport();
}

function permissionContinuationMessage(request, decision) {
  if (decision === 'allow' && request.kind === 'maintenance') {
    return 'ForgeLink permission card decision: APPROVED for the exact maintenance request shown above. This is the authenticated card-generated continuation in the same conversation. The card waited until the protected backend reconnected and permission_status confirmed maintenance.active=true. Resume the suspended original task now without asking me to type done, approved, continue, or to reconfirm the same permission. Request ID: ' + request.requestId + '.';
  }
  return decision === 'allow'
    ? 'ForgeLink permission card decision: APPROVED for the exact ' + request.kind + ' request shown above. This is the authenticated card-generated continuation in the same conversation. Verify the authoritative permission state, then automatically resume the suspended original task now. Do not ask me to type done, approved, continue, or to reconfirm the same permission. Request ID: ' + request.requestId + '.'
    : 'ForgeLink permission card decision: DENIED for the exact ' + request.kind + ' request shown above. This is the authenticated card-generated continuation in the same conversation. Do not retry or ask me to reconfirm this request; continue only within existing permissions. Request ID: ' + request.requestId + '.';
}

async function sendPermissionContinuation(request, decision) {
  let lastError = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const sent = await app.sendMessage({ role: 'user', content: [{ type: 'text', text: permissionContinuationMessage(request, decision) }] });
      if (!sent?.isError) return;
      lastError = new Error('ChatGPT did not accept the card continuation message.');
    } catch (error) {
      lastError = error;
    }
    if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, 650 * (attempt + 1)));
  }
  throw lastError || new Error('ChatGPT did not accept the card continuation message.');
}

async function decideChatPermission(decision) {
  if (permissionActionActive || !currentPermissionRequest?.requestId) return;
  permissionActionActive = true;
  permissionActionError = '';
  renderPermissionRequest();
  const request = currentPermissionRequest;
  const expiresAt = Date.parse(request.expiresAt || '');
  if (Number.isFinite(expiresAt) && expiresAt <= Date.now()) {
    currentPermissionRequest = { ...request, status: 'expired' };
    permissionChallenge = '';
    permissionActionActive = false;
    renderPermissionRequest();
    return;
  }

  let authoritativeDecision = '';
  try {
    if (!permissionChallenge) throw new Error('The private approval challenge is unavailable. Refresh this ChatGPT card.');
    if (!app.getHostCapabilities?.()?.serverTools) throw new Error('This ChatGPT host cannot send a permission decision from the card.');
    const response = await app.callServerTool({ name: 'resolve_chat_permission', arguments: {
      requestId: request.requestId, challenge: permissionChallenge, decision,
      acknowledgedRisk: decision === 'allow' && permissionRiskConfirmed,
    } });
    if (response?.isError) throw new Error('ForgeLink rejected this permission decision.');
    const payload = toolResultPayload(response);
    if (!payload?.permissionRequest || !['approved', 'denied'].includes(payload.permissionRequest.status)) throw new Error('ForgeLink did not confirm the permission decision.');
    currentPermissionRequest = payload.permissionRequest;
    permissionChallenge = '';
    authoritativeDecision = payload.permissionRequest.status === 'approved' ? 'allow' : 'deny';
    renderPermissionRequest();

  } catch (error) {
    let reconciled = false;
    try {
      if (request.kind === 'maintenance') {
        const live = toolResultPayload(await app.callServerTool({ name: 'permission_status', arguments: {} }));
        if (live?.maintenance?.active === true) {
          currentPermissionRequest = { ...request, status: 'approved', grant: { status: 'active' } };
          permissionChallenge = '';
          permissionActionError = '';
          authoritativeDecision = 'allow';
          reconciled = true;
        }
      }
      if (!reconciled) {
        const status = toolResultPayload(await app.callServerTool({ name: 'permission_request_status', arguments: { requestId: request.requestId } }));
        if (status?.status === 'expired' || status?.status === 'not_found_or_expired') {
          currentPermissionRequest = { ...request, status: 'expired' };
          permissionChallenge = '';
          permissionActionError = 'This approval request expired. Ask ChatGPT to request it again.';
          reconciled = true;
        } else if (status?.status === 'approved' || status?.status === 'denied') {
          currentPermissionRequest = { ...request, ...status };
          permissionChallenge = '';
          permissionActionError = '';
          authoritativeDecision = status.status === 'approved' ? 'allow' : 'deny';
          reconciled = true;
        }
      }
    } catch {}
    if (!reconciled) permissionActionError = clean(error?.message || error || 'Permission decision failed.');
  }

  if (authoritativeDecision === 'allow' && request.kind === 'maintenance') {
    const deadline = Date.now() + 20_000;
    let active = false;
    let reconnectShown = false;
    currentPermissionRequest = { ...currentPermissionRequest, grant: { ...currentPermissionRequest.grant, status: 'activating' } };
    renderPermissionRequest();

    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      try {
        const statusResponse = await app.callServerTool({ name: 'permission_status', arguments: {} });
        if (toolResultPayload(statusResponse)?.maintenance?.active === true) {
          active = true;
          currentPermissionRequest = { ...currentPermissionRequest, grant: { ...currentPermissionRequest.grant, status: 'active' } };
          renderPermissionRequest();
          break;
        }
      } catch {
        if (!reconnectShown) {
          reconnectShown = true;
          currentPermissionRequest = { ...currentPermissionRequest, grant: { ...currentPermissionRequest.grant, status: 'reconnecting' } };
          renderPermissionRequest();
        }
      }
    }

    if (!active && !permissionActionError) {
      permissionActionError = 'Approval was saved, but ForgeLink did not reconnect with protected maintenance within 20 seconds. The chat was not resumed to avoid sending work into an offline backend.';
    }
  }

  if (authoritativeDecision && !permissionActionError) {
    try {
      // For protected maintenance, this runs only after a call to the refreshed
      // backend proves the maintenance lease is active. This avoids waking the
      // next ChatGPT turn while the old MCP generation is being replaced.
      await sendPermissionContinuation(request, authoritativeDecision);
      if (authoritativeDecision === 'allow' && request.kind === 'maintenance') {
        currentPermissionRequest = { ...currentPermissionRequest, grant: { ...currentPermissionRequest.grant, status: 'resumed' } };
        renderPermissionRequest();
      }
    } catch (error) {
      permissionActionError = 'Permission was applied, but automatic same-chat continuation could not be delivered after reconnect: ' + clean(error?.message || error);
    }
  }

  permissionActionActive = false;
  renderPermissionRequest();
}

function renderEmpty() {
  root.innerHTML = '<div class="viewer-state"><div class="artifact-logo artifact-logo-large" role="img" aria-label="ForgeLink"></div>' +
    '<div class="section-kicker">FORGELINK ARTIFACT</div><h2>Waiting for ForgeLink data</h2><p>The MCP Apps viewer is connected and ready for an artifact or security approval request.</p></div>';
  queueHostSizeReport();
}

function render(payload, metadata = {}) {
  const permissionRequest = payload?.permissionRequest;
  if (permissionRequest?.requestId) {
    currentArtifact = null;
    currentArtifactIdentity = '';
    currentAccessRequest = null;
    currentMaintenanceRequest = null;
    currentPermissionRequest = { ...permissionRequest };
    permissionChallenge = clean(metadata?.['forgelink/approvalChallenge'] ||
      window.openai?.toolResponseMetadata?.mcp_tool_result?._meta?.['forgelink/approvalChallenge'] ||
      window.openai?.toolResponseMetadata?.call_tool_result?._meta?.['forgelink/approvalChallenge']);
    permissionActionError = '';
    permissionRiskConfirmed = false;
    renderPermissionRequest();
    return;
  }
  currentPermissionRequest = null;
  permissionChallenge = '';
  const maintenanceRequest = payload?.maintenanceRequest;
  if (maintenanceRequest?.requestId) {
    currentArtifact = null;
    currentArtifactIdentity = "";
    currentAccessRequest = null;
    currentMaintenanceRequest = { ...maintenanceRequest };
    maintenanceActionError = "";
    renderMaintenanceRequest();
    return;
  }

  currentMaintenanceRequest = null;
  const accessRequest = payload?.accessRequest;
  if (accessRequest?.requestId) {
    currentArtifact = null;
    currentArtifactIdentity = "";
    currentAccessRequest = { ...accessRequest };
    accessActionError = "";
    accessRiskConfirmed = false;
    renderAccessRequest();
    return;
  }

  currentAccessRequest = null;
  const privateArtifact = metadata?.["forgelink/artifact"];
  const providedWorkflow = payload?.workflow || metadata?.["forgelink/workflow"] || null;
  const item = privateArtifact?.document ? privateArtifact : (payload?.artifact || payload);
  if (item?.id && !item?.document) {
    root.innerHTML = '<div class="viewer-state"><div class="artifact-logo artifact-logo-large" role="img" aria-label="ForgeLink"></div>' +
      '<div class="section-kicker">FORGELINK ARTIFACT</div><h2>Loading ' + esc(item.title || "artifact") + '</h2><p>Hydrating the complete document and its linked workflow…</p></div>';
    void hydrateArtifact(clean(item.id), payload, metadata);
    return;
  }
  const documentValue = item?.document || item;

  if (!documentValue?.title) {
    renderEmpty();
    return;
  }

  const identity = clean(item?.id) || [clean(documentValue.title), clean(documentValue.generatedAt)].join("|");
  if (identity !== currentArtifactIdentity) {
    currentArtifactIdentity = identity;
    artifactExpanded = displayMode === "fullscreen";
    linkedWorkflow = null;
    linkedWorkflowArtifactIdentity = "";
    workflowActionError = "";
    latestArtifactItem = item;
    latestArtifactPayload = payload;
    latestArtifactMetadata = metadata;
    selectedArtifactRevision = null;
    selectedArtifactDocument = null;
    revisionActionError = "";
  } else if (!selectedArtifactRevision) {
    latestArtifactItem = item;
    latestArtifactPayload = payload;
    latestArtifactMetadata = metadata;
  } else if (Number(item?.revisions || 0) > Number(latestArtifactItem?.revisions || 0)) {
    latestArtifactItem = item;
    latestArtifactPayload = payload;
    latestArtifactMetadata = metadata;
  }
  if (providedWorkflow && clean(providedWorkflow.primaryArtifactId) === clean(item?.id)) {
    linkedWorkflow = providedWorkflow;
    linkedWorkflowArtifactIdentity = clean(item?.id);
  }

  currentArtifact = { item, documentValue };
  const verification = documentValue.verification || [];
  const passed = verification.filter((entry) => entry.passed).length;
  const verifiedAll = verification.length > 0 && passed === verification.length;
  const expandedClass = artifactExpanded ? "is-expanded" : "is-collapsed";
  const toggleLabel = artifactExpanded ? "Collapse artifact" : "View full artifact";
  const naturalHeading = clean(documentValue.content || documentValue.markdown).match(/^##\s+(.+)$/m)?.[1];
  const previewHeading = clean(documentValue.sections?.[0]?.title) || naturalHeading || "Artifact preview";
  const previewCopy = previewText(documentValue);
  const sectionCount = naturalSectionCount(documentValue);
  const naturalDocument = isNaturalDocument(documentValue);

  root.innerHTML = '<div class="artifact-app ' + expandedClass + '" data-expanded="' + String(artifactExpanded) + '"><div class="ambient ambient-one"></div><div class="ambient ambient-two"></div>' +
    '<header class="artifact-hero"><div class="hero-top"><div class="brand"><div class="artifact-logo" role="img" aria-label="ForgeLink"></div><div class="brand-copy"><span class="brand-name">ForgeLink</span><span class="brand-divider"></span><span class="document-kind">' +
    esc(humanize(documentValue.type || "document")) +
    "</span></div></div>" +
    '<div class="hero-actions" aria-label="Artifact actions">' +
    '<button class="artifact-action-button" id="open-app-tab" type="button" title="Open this artifact in the focused app view" data-default-label="Open app in tab">' + icon("external") + '<span class="button-label">Open app in tab</span></button>' +
    '<button class="artifact-action-button" id="copy-artifact" type="button" title="Copy the complete artifact as Markdown" data-default-label="Copy">' + icon("copy") + '<span class="button-label">Copy</span></button>' +
    '<button class="artifact-action-button" id="download-pdf" type="button" title="Download this artifact as PDF" data-default-label="Download PDF">' + icon("download") + '<span class="button-label">Download PDF</span></button>' +
    "</div></div>" +
    '<div class="hero-content"><div class="hero-eyebrow">FORGELINK ARTIFACT</div><h1>' +
    esc(documentValue.title) + "</h1>" +
    (documentValue.subtitle ? '<p class="hero-subtitle">' + esc(documentValue.subtitle) + "</p>" : "") +
    (sectionCount > 0 ? '<div class="artifact-context-row"><span>' + sectionCount + " " + (sectionCount === 1 ? "section" : "sections") + '</span></div>' : "") +
    (verification.length ? '<div class="hero-status-row"><div class="hero-status ' + (verifiedAll ? "hero-status-success" : "hero-status-warning") + '">' +
      icon(verifiedAll ? "shield" : "alert") + "<span>" +
      (verifiedAll ? "Verified" : passed + "/" + verification.length + " checks passed") +
      "</span></div></div>" : "") +
    (documentValue.summary ? '<p class="compact-summary">' + esc(documentValue.summary) + "</p>" : "") +
    "</div>" + renderMetadata(documentValue.metadata, item) + "</header>" +
     renderRevisionHistory(latestArtifactItem || item, selectedArtifactRevision, revisionActionActive, revisionActionError) +
    '<section class="artifact-collapsed-preview" aria-label="Artifact preview"><div class="preview-kicker">PREVIEW</div><h2>' +
    esc(previewHeading) + '</h2><p>' + esc(previewCopy) + '</p><div class="artifact-preview-fade" aria-hidden="true"></div></section>' +
    '<div id="workflow-approval-slot" class="workflow-approval-slot" aria-live="polite"></div>' +
    '<div class="artifact-toggle-row"><button class="artifact-toggle-button" id="toggle-artifact" type="button" aria-expanded="' + String(artifactExpanded) + '" aria-controls="artifact-expanded-content" title="' +
    (artifactExpanded ? "Collapse this artifact in chat" : "View the full artifact in chat") + '"><span class="toggle-label">' + toggleLabel + '</span><span class="toggle-icon">' + icon("chevron") + "</span></button></div>" +
    '<div class="artifact-expanded-content" id="artifact-expanded-content">' +
    (documentValue.summary ? '<section class="executive-card"><div class="executive-accent"></div><div class="executive-header"><div><div class="section-kicker">OVERVIEW</div><h2>Executive Summary</h2></div>' +
      icon("sparkle") + "</div><p>" + esc(documentValue.summary) + "</p></section>" : "") +
    '<main class="artifact-content' + (naturalDocument ? ' natural-content-host' : '') + '">' +
    (naturalDocument ? renderNaturalDocument(documentValue) : renderSections(documentValue.sections)) +
    (!((documentValue.sections || []).some((s) => clean(s.title).toLowerCase() === "verification")) ? renderVerification(verification) : "") +
    (!((documentValue.sections || []).some((s) => clean(s.title).toLowerCase() === "evidence")) ? renderEvidence(documentValue.evidence || []) : "") +
    (!((documentValue.sections || []).some((s) => clean(s.title).toLowerCase() === "walkthrough")) ? renderWalkthrough(documentValue.walkthrough) : "") +
    (!((documentValue.sections || []).some((s) => clean(s.title).toLowerCase() === "limitations")) ? renderLimitations(documentValue.limitations || []) : "") +
    "</main>" +
    "</div></div>";

  root.querySelector("#toggle-artifact")?.addEventListener("click", () => setArtifactExpanded(!artifactExpanded));
  root.querySelector("#open-app-tab")?.addEventListener("click", (event) => void openArtifactAppView(event.currentTarget));
  root.querySelector("#copy-artifact")?.addEventListener("click", (event) => void copyCurrentArtifact(event.currentTarget));
  root.querySelector("#download-pdf")?.addEventListener("click", (event) => {
    void downloadCurrentArtifact(event.currentTarget);
  });
  root.querySelectorAll("[data-artifact-revision]").forEach((button) => {
    button.addEventListener("click", () => void viewArtifactRevision(Number(button.dataset.artifactRevision)));
  });
  root.querySelector("#artifact-return-latest")?.addEventListener("click", () => void viewArtifactRevision(Number(latestArtifactItem?.revisions || 1)));

  renderWorkflowApproval();
  void refreshLinkedWorkflow();
  void hydrateArtifactImages();
  void hydrateArtifactVideos();
  queueHostSizeReport();
}

function applyHostContext(context) {
  if (!context) return;
  if (context.theme) document.documentElement.dataset.theme = context.theme;

  const previousDisplayMode = displayMode;
  if (context.displayMode) {
    displayMode = context.displayMode;
    document.documentElement.dataset.displayMode = displayMode;
  }

  if (currentArtifact && previousDisplayMode !== "fullscreen" && displayMode === "fullscreen") {
    expandedBeforeFullscreen = pendingFullscreenPreviousExpanded ?? artifactExpanded;
    pendingFullscreenPreviousExpanded = null;
    setArtifactExpanded(true);
  } else if (currentArtifact && previousDisplayMode === "fullscreen" && displayMode !== "fullscreen") {
    setArtifactExpanded(expandedBeforeFullscreen);
  }

  const variables = context.styles?.variables;
  if (variables) {
    for (const [key, value] of Object.entries(variables)) {
      if (typeof value === "string" && key.startsWith("--")) {
        document.documentElement.style.setProperty(key, value);
      }
    }
  }

  queueHostSizeReport();
}

const app = new App(
  { name: "forgelink-artifact-viewer", version: "4.0.0" },
  { availableDisplayModes: ["inline", "fullscreen"] },
  { autoResize: false, strict: true },
);

app.ontoolresult = (params) => {
  render(params?.structuredContent || toolResultPayload(params), params?._meta);
};

app.onhostcontextchanged = (params) => {
  applyHostContext(params);
};

async function start() {
  try {
    renderEmpty();
    await app.connect();
    appConnected = true;
    applyHostContext(app.getHostContext());

    if (window.openai?.toolOutput) {
      render(window.openai.toolOutput, window.openai?.toolResponseMetadata?.mcp_tool_result?._meta || window.openai?.toolResponseMetadata?.call_tool_result?._meta);
    }
  } catch (error) {
    console.error("ForgeLink artifact viewer failed to initialize", error);
    root.innerHTML = '<div class="viewer-state viewer-state-error"><div class="viewer-state-icon">' + icon("alert") +
      '</div><div class="section-kicker">FORGELINK ARTIFACT</div><h2>Viewer initialization failed</h2><p>ForgeLink could not establish the MCP Apps bridge with the host.</p></div>';
  }
}

void start();
