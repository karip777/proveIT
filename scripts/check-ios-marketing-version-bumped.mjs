#!/usr/bin/env node

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const projectPath = 'ios/ProveIT IOS/ProveIT IOS.xcodeproj/project.pbxproj';
const repoRoot = resolve(import.meta.dirname, '..');
const baseRef = process.argv[2] ?? 'origin/main';

function parseVersion(value, label) {
  const raw = String(value ?? '').trim();

  if (!/^\d+(?:\.\d+){0,2}$/.test(raw)) {
    throw new Error(`${label} must be one to three dot-separated integers, got "${raw}"`);
  }

  return raw.split('.').map((part) => Number.parseInt(part, 10));
}

function compareVersions(left, right) {
  const maxLength = Math.max(left.length, right.length);

  for (let index = 0; index < maxLength; index += 1) {
    const leftPart = left[index] ?? 0;
    const rightPart = right[index] ?? 0;

    if (leftPart > rightPart) return 1;
    if (leftPart < rightPart) return -1;
  }

  return 0;
}

function readProjectAt(ref) {
  if (!ref) {
    return readFileSync(resolve(repoRoot, projectPath), 'utf8');
  }

  return execFileSync('git', ['show', `${ref}:${projectPath}`], {
    cwd: repoRoot,
    encoding: 'utf8',
  });
}

function marketingVersion(project, label) {
  const versions = [...project.matchAll(/\bMARKETING_VERSION = ([^;]+);/g)]
    .map((match) => match[1].trim());
  const uniqueVersions = [...new Set(versions)];

  if (uniqueVersions.length === 0) {
    throw new Error(`No MARKETING_VERSION entries found in ${label}`);
  }

  if (uniqueVersions.length > 1) {
    throw new Error(`Expected one MARKETING_VERSION in ${label}, found: ${uniqueVersions.join(', ')}`);
  }

  return uniqueVersions[0];
}

const currentVersion = marketingVersion(readProjectAt(null), 'working tree');
const baseVersion = marketingVersion(readProjectAt(baseRef), baseRef);

if (compareVersions(parseVersion(currentVersion, 'current MARKETING_VERSION'), parseVersion(baseVersion, 'base MARKETING_VERSION')) <= 0) {
  console.error([
    'iOS MARKETING_VERSION must be bumped for every merge to main.',
    `Base ref: ${baseRef}`,
    `Base MARKETING_VERSION: ${baseVersion}`,
    `Current MARKETING_VERSION: ${currentVersion}`,
    '',
    'Bump MARKETING_VERSION in ios/ProveIT IOS/ProveIT IOS.xcodeproj/project.pbxproj before merging.',
  ].join('\n'));
  process.exit(1);
}

console.log(`iOS MARKETING_VERSION bumped from ${baseVersion} to ${currentVersion}.`);
