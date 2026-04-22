#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, "..");
const manifestPath = path.join(repoRoot, "mobile-parity", "features.json");

const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
const errors = [];

function toPosix(value) {
  return value.split(path.sep).join("/");
}

function absolute(relativePath) {
  return path.join(repoRoot, relativePath);
}

function exists(relativePath) {
  return fs.existsSync(absolute(relativePath));
}

function walk(relativeRoot, extensions) {
  const root = absolute(relativeRoot);
  if (!fs.existsSync(root)) {
    errors.push(`Scan root does not exist: ${relativeRoot}`);
    return [];
  }

  const files = [];
  const entries = fs.readdirSync(root, { withFileTypes: true });

  for (const entry of entries) {
    const relativeEntry = toPosix(path.join(relativeRoot, entry.name));
    if (entry.isDirectory()) {
      files.push(...walk(relativeEntry, extensions));
      continue;
    }

    if (extensions.some((extension) => relativeEntry.endsWith(extension))) {
      files.push(relativeEntry);
    }
  }

  return files;
}

function ensurePathsExist(kind, featureId, relativePaths) {
  for (const relativePath of relativePaths) {
    if (!exists(relativePath)) {
      errors.push(`${kind} path is missing for ${featureId}: ${relativePath}`);
    }
  }
}

function readPlatformSection(entry, platform) {
  return entry[platform] ?? { sources: [], tests: [] };
}

function validateFeature(entry) {
  const ios = readPlatformSection(entry, "ios");
  const android = readPlatformSection(entry, "android");

  ensurePathsExist("source", entry.id, [...ios.sources, ...android.sources]);
  ensurePathsExist("test", entry.id, [...ios.tests, ...android.tests]);

  if (entry.parity === "shared") {
    if (ios.sources.length === 0) {
      errors.push(`Shared feature ${entry.id} is missing iOS sources`);
    }
    if (android.sources.length === 0) {
      errors.push(`Shared feature ${entry.id} is missing Android sources`);
    }
    if (ios.tests.length === 0) {
      errors.push(`Shared feature ${entry.id} is missing iOS tests`);
    }
    if (android.tests.length === 0) {
      errors.push(`Shared feature ${entry.id} is missing Android tests`);
    }
    return;
  }

  errors.push(`Unsupported feature parity value for ${entry.id}: ${entry.parity}`);
}

function validateExemption(entry) {
  if (!entry.reason || !entry.reason.trim()) {
    errors.push(`Exemption ${entry.id} is missing a reason`);
  }
  if (!["ios", "android"].includes(entry.platform)) {
    errors.push(`Exemption ${entry.id} has unsupported platform ${entry.platform}`);
  }

  ensurePathsExist("exempt source", entry.id, entry.sources ?? []);
  ensurePathsExist("exempt test", entry.id, entry.tests ?? []);
}

const claimedSources = {
  ios: new Map(),
  android: new Map(),
};

function claim(platform, featureId, sources) {
  for (const source of sources) {
    const existingOwner = claimedSources[platform].get(source);
    if (existingOwner) {
      errors.push(`${platform} source is claimed by multiple entries: ${source} (${existingOwner}, ${featureId})`);
      continue;
    }
    claimedSources[platform].set(source, featureId);
  }
}

if (manifest.schemaVersion !== 1) {
  errors.push(`Unsupported schemaVersion: ${manifest.schemaVersion}`);
}

const featureIds = new Set();
for (const feature of manifest.features ?? []) {
  if (featureIds.has(feature.id)) {
    errors.push(`Duplicate feature id: ${feature.id}`);
  }
  featureIds.add(feature.id);
  validateFeature(feature);
  claim("ios", feature.id, readPlatformSection(feature, "ios").sources);
  claim("android", feature.id, readPlatformSection(feature, "android").sources);
}

const exemptionIds = new Set();
for (const exemption of manifest.exemptions ?? []) {
  if (exemptionIds.has(exemption.id) || featureIds.has(exemption.id)) {
    errors.push(`Duplicate exemption id: ${exemption.id}`);
  }
  exemptionIds.add(exemption.id);
  validateExemption(exemption);
  claim(exemption.platform, exemption.id, exemption.sources ?? []);
}

for (const platform of ["ios", "android"]) {
  const scanned = new Set(
    (manifest.scanRoots?.[platform] ?? [])
      .flatMap((relativeRoot) => walk(relativeRoot, manifest.sourceExtensions?.[platform] ?? []))
  );

  for (const relativePath of scanned) {
    if (!claimedSources[platform].has(relativePath)) {
      errors.push(`Unclaimed ${platform} source file: ${relativePath}`);
    }
  }
}

if (errors.length > 0) {
  console.error("Mobile parity check failed:\n");
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log("Mobile parity check passed.");
