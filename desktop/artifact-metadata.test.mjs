import assert from "node:assert/strict";
import test from "node:test";
import { visibleArtifactMetadata } from "./artifact-metadata.mjs";

test("hides implementation metadata and nested objects from the artifact header", () => {
  const metadata = {
    workflowId: "engflow_55648e8f-fecd-40d5-a26d-dde27ab18a9d",
    protocolId: "3c16b758-f66d-40a9-9203-a87767028c49",
    changedFiles: ["desktop/artifact-ui-client.js", "desktop/artifact-ui.mjs"],
    imageHydration: { maxImagesPerDocument: 12, maxCacheEntries: 8 },
    chartRenderer: { types: ["bar", "line"], maxCategories: 18 },
    visibleMetadataFooterRemoved: true,
    internalSchemaValidationPreserved: true,
    bundleSourceHash: "0c944e75ccf9cb8a896263db3d2d365b596991bc193a9edb2d9a12ccc2395157",
    bundleBytes: 1246398,
    focusedTests: { passed: 7, failed: 0 },
    liveScreenshotValidation: "unverified",
  };
  assert.deepEqual(visibleArtifactMetadata(metadata), []);
});

test("keeps useful short human metadata as readable labelled scalar values", () => {
  const result = visibleArtifactMetadata({
    department: "Product Research",
    reportPeriod: "Q3 2026",
    audience: "Executive team",
    region: "Europe",
    owner: "Platform Engineering",
    schemaVersion: "1",
  });
  assert.deepEqual(result, [
    { key: "department", label: "Department", value: "Product Research" },
    { key: "reportPeriod", label: "Report Period", value: "Q3 2026" },
    { key: "audience", label: "Audience", value: "Executive team" },
    { key: "region", label: "Region", value: "Europe" },
  ]);
});

test("rejects long, multiline, path-like, URL and machine identifier values", () => {
  const result = visibleArtifactMetadata({
    owner: "A".repeat(300),
    purpose: "Line one\nLine two",
    location: "C:\\Coding\\ForgeLink",
    link: "https://example.com/a-long-link",
    correlation: "d8182180-8fe5-45c4-9e5d-e4b3ac4d1e21",
    department: "Robotics",
  });
  assert.deepEqual(result, [{ key: "department", label: "Department", value: "Robotics" }]);
});

test("metadata header has a strict maximum count and handles invalid inputs", () => {
  assert.equal(visibleArtifactMetadata({ a: "1", b: "2", c: "3", d: "4", e: "5" }).length, 4);
  assert.equal(visibleArtifactMetadata({ a: "1", b: "2" }, 1).length, 1);
  assert.deepEqual(visibleArtifactMetadata(null), []);
  assert.deepEqual(visibleArtifactMetadata(["not", "an", "object"]), []);
});
