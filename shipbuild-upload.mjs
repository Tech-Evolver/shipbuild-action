#!/usr/bin/env node
/**
 * Zero-dependency CI/CD upload script for ShipBuild (Node >= 22).
 *
 * Download directly:
 *   curl -fsSLO https://shipbuild.cloud/scripts/shipbuild-upload.mjs
 *
 * Usage:
 *   SHIPBUILD_URL=https://shipbuild.cloud SHIPBUILD_TOKEN=sb_live_... \
 *     node shipbuild-upload.mjs ./build/App.ipa --workspace acme --channel qa --notes "Build #42"
 */
import { open, stat } from "node:fs/promises";
import { basename } from "node:path";

const args = process.argv.slice(2);

function getFlag(name, fallback) {
  const idx = args.indexOf(`--${name}`);
  return idx !== -1 && args[idx + 1] ? args[idx + 1] : fallback;
}

function getPositionalFile(argv) {
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token.startsWith("--")) {
      i += 1;
      continue;
    }
    return token;
  }
  return undefined;
}

async function retryWithBackoff(label, maxAttempts, fn) {
  let lastErr;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const retryable = err && typeof err === "object" && "retryable" in err ? err.retryable : true;
      if (!retryable || attempt >= maxAttempts) {
        throw err;
      }
      const delayMs = 500 * 2 ** (attempt - 1);
      console.error(`${label} failed (attempt ${attempt}/${maxAttempts}), retrying in ${delayMs}ms...`);
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  throw lastErr;
}

const filePath = getFlag("file", getPositionalFile(args));
if (!filePath || args.includes("--help") || args.includes("-h")) {
  console.error(
    'Usage: node shipbuild-upload.mjs <file.ipa|file.apk|file.aab> [--file path] [--workspace slug] [--channel qa] [--notes "..."] [--ttl 168] [--branch main] [--commit sha] [--pr 42] [--run-url https://...]',
  );
  process.exit(args.includes("--help") || args.includes("-h") ? 0 : 1);
}

const baseUrl = (
  process.env.SHIPBUILD_URL ||
  process.env.AIRBUILD_URL ||
  "https://shipbuild.cloud"
).replace(/\/+$/, "");
const token = process.env.SHIPBUILD_TOKEN || process.env.AIRBUILD_TOKEN;
if (!token) {
  console.error("Missing SHIPBUILD_TOKEN environment variable.");
  process.exit(1);
}

const workspaceSlug = getFlag("workspace", undefined);
const channel = getFlag("channel", "default");
const notes = getFlag("notes", undefined);
const ttlHours = Number(getFlag("ttl", "168"));

const rawBranch = getFlag(
  "branch",
  process.env.GITHUB_HEAD_REF || process.env.GITHUB_REF_NAME || process.env.CI_COMMIT_BRANCH || undefined,
);
const rawCommit = getFlag("commit", process.env.GITHUB_SHA || process.env.CI_COMMIT_SHA || undefined);
const rawPr = getFlag("pr", undefined);
const parsedPr = rawPr ? Number.parseInt(rawPr, 10) : NaN;
const prNumber = Number.isInteger(parsedPr) && parsedPr > 0 ? parsedPr : undefined;
const defaultGithubRunUrl =
  process.env.GITHUB_SERVER_URL && process.env.GITHUB_REPOSITORY && process.env.GITHUB_RUN_ID
    ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`
    : undefined;
const ciRunUrl = getFlag("run-url", defaultGithubRunUrl || process.env.CI_JOB_URL || undefined);
const gitBranch = rawBranch ? rawBranch.trim().slice(0, 128) : undefined;
const gitCommit =
  rawCommit && /^[a-fA-F0-9]{7,64}$/.test(rawCommit.trim()) ? rawCommit.trim() : undefined;

const fileStat = await stat(filePath);
const filename = basename(filePath);

const authHeaders = {
  Authorization: `Bearer ${token}`,
  "Content-Type": "application/json",
};

const initRes = await fetch(`${baseUrl}/api/v1/uploads/init`, {
  method: "POST",
  headers: authHeaders,
  body: JSON.stringify({
    filename,
    sizeBytes: fileStat.size,
    workspaceSlug,
    channel,
    releaseNotes: notes,
    ttlHours,
    ...(gitBranch ? { gitBranch } : {}),
    ...(gitCommit ? { gitCommit } : {}),
    ...(prNumber ? { prNumber } : {}),
    ...(ciRunUrl ? { ciRunUrl } : {}),
  }),
});
const session = await initRes.json();
if (!initRes.ok) {
  console.error("Init upload failed:", session);
  process.exit(1);
}

async function abortRemoteSession() {
  await fetch(`${baseUrl}/api/v1/uploads/${session.buildId}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
  }).catch(() => undefined);
}

let completeJson;
const fh = await open(filePath, "r");
try {
  const urlMap = new Map(session.presignedParts.map((p) => [p.partNumber, p.url]));
  const missing = [];
  for (let pn = 1; pn <= session.totalParts; pn += 1) {
    if (!urlMap.has(pn)) missing.push(pn);
  }
  for (let i = 0; i < missing.length; i += 100) {
    const batch = missing.slice(i, i + 100);
    const signRes = await fetch(`${baseUrl}/api/v1/uploads/${session.buildId}/parts`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ uploadId: session.uploadId, partNumbers: batch }),
    });
    const signJson = await signRes.json();
    if (!signRes.ok) {
      throw new Error(`Sign parts failed: ${JSON.stringify(signJson)}`);
    }
    for (const p of signJson.presignedParts) urlMap.set(p.partNumber, p.url);
  }

  const parts = [];
  for (let pn = 1; pn <= session.totalParts; pn += 1) {
    const start = (pn - 1) * session.partSizeBytes;
    const expectedLen = Math.min(fileStat.size, start + session.partSizeBytes) - start;
    const chunkBuf = Buffer.allocUnsafe(expectedLen);
    const { bytesRead } = await fh.read(chunkBuf, 0, expectedLen, start);
    const payload = bytesRead === expectedLen ? chunkBuf : chunkBuf.subarray(0, bytesRead);
    const partUrl = urlMap.get(pn);
    if (!partUrl) {
      throw new Error(`Missing presigned URL for part ${pn}`);
    }

    const etag = await retryWithBackoff(`Part ${pn} PUT`, 3, async () => {
      const putRes = await fetch(partUrl, { method: "PUT", body: payload });
      if (!putRes.ok) {
        const err = new Error(`Part ${pn} PUT failed: HTTP ${putRes.status}`);
        err.retryable = putRes.status >= 500 || putRes.status === 429;
        throw err;
      }
      const headerEtag = putRes.headers.get("etag") || putRes.headers.get("ETag");
      if (!headerEtag) {
        const err = new Error(`Part ${pn} PUT response is missing ETag header.`);
        err.retryable = false;
        throw err;
      }
      return headerEtag;
    });
    parts.push({ partNumber: pn, etag });
  }

  completeJson = await retryWithBackoff("Complete upload", 3, async () => {
    const completeRes = await fetch(`${baseUrl}/api/v1/uploads/${session.buildId}/complete`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ uploadId: session.uploadId, parts }),
    });
    const json = await completeRes.json().catch(() => ({}));
    if (!completeRes.ok) {
      const err = new Error(`Complete upload failed: ${JSON.stringify(json)}`);
      err.retryable = completeRes.status >= 500 || completeRes.status === 429;
      throw err;
    }
    return json;
  });
} catch (err) {
  await abortRemoteSession();
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
} finally {
  await fh.close();
}

for (let i = 0; i < 60; i++) {
  try {
    const statusRes = await fetch(`${baseUrl}/api/v1/builds/${session.shortCode}`, {
      signal: AbortSignal.timeout(15_000),
    });
    if (statusRes.status === 404 || statusRes.status === 410) {
      console.error(`Build became unavailable (HTTP ${statusRes.status}).`);
      process.exit(1);
    }
    if (statusRes.ok) {
      const text = await statusRes.text();
      let build = null;
      try {
        build = JSON.parse(text);
      } catch {
        build = null;
      }
      if (build?.status === "READY") {
        console.log(
          JSON.stringify({ shortCode: build.shortCode, shareUrl: completeJson.shareUrl }, null, 2),
        );
        process.exit(0);
      }
      if (build?.status === "FAILED") {
        console.error("Build processing failed:", build.failureReason);
        process.exit(1);
      }
    }
  } catch {
    // Retry transient network/timeout errors during polling
  }
  await new Promise((r) => setTimeout(r, 1500));
}

console.error("Timed out waiting for build processing.");
process.exit(1);
