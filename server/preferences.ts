import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { DensityMode, UserPreferences } from "../src/lib/types.ts";
import { isUnderForbiddenPath } from "./git-reader.ts";

export const DEFAULT_PREFERENCES: UserPreferences = {
  cooldownThreshold: 5,
  densityMode: "hybrid",
  pinnedRepos: [],
  hiddenRepos: [],
  extraRepos: [],
};

const VALID_DENSITY: ReadonlySet<string> = new Set(["hybrid", "dense", "editorial"]);

export function resolvePreferencesFilePath(): string {
  const customDir = process.env.REPOPULSE_DATA_DIR?.trim();
  const baseDir = customDir
    ? path.resolve(customDir)
    : path.join(os.homedir(), "Library", "Application Support", "RepoPulse");
  return path.join(baseDir, "preferences.json");
}

function sanitizeStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    const clean = item.trim();
    if (!clean || clean.includes("/") || clean.includes("\\") || clean === "." || clean === "..") {
      continue;
    }
    if (!seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  return out;
}

export function normalizeRepoPathInput(raw: string): string | null {
  let clean = raw.trim();
  if (
    (clean.startsWith('"') && clean.endsWith('"') && clean.length >= 2) ||
    (clean.startsWith("'") && clean.endsWith("'") && clean.length >= 2)
  ) {
    clean = clean.slice(1, -1).trim();
  }
  if (!clean) return null;
  if (clean === "~") {
    clean = os.homedir();
  } else if (clean.startsWith("~/")) {
    clean = path.join(os.homedir(), clean.slice(2));
  }
  if (!path.isAbsolute(clean)) return null;
  const resolved = path.resolve(clean);
  const name = path.basename(resolved);
  if (!name || name === "." || name === "..") return null;
  return resolved;
}

function sanitizeExtraRepoList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seenPaths = new Set<string>();
  const seenNames = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    const normalized = normalizeRepoPathInput(item);
    if (!normalized || isUnderForbiddenPath(normalized)) continue;
    const name = path.basename(normalized);
    if (seenPaths.has(normalized) || seenNames.has(name)) continue;
    seenPaths.add(normalized);
    seenNames.add(name);
    out.push(normalized);
  }
  return out;
}

export function sanitizePreferences(raw: unknown): UserPreferences {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_PREFERENCES };
  const candidate = raw as Partial<UserPreferences>;
  const rawThreshold = Number(candidate.cooldownThreshold);
  const cooldownThreshold = Number.isFinite(rawThreshold)
    ? Math.min(50, Math.max(1, Math.round(rawThreshold)))
    : DEFAULT_PREFERENCES.cooldownThreshold;
  const densityMode: DensityMode =
    typeof candidate.densityMode === "string" && VALID_DENSITY.has(candidate.densityMode)
      ? (candidate.densityMode as DensityMode)
      : DEFAULT_PREFERENCES.densityMode;
  const pinnedRepos = sanitizeStringList(candidate.pinnedRepos);
  const hiddenRepos = sanitizeStringList(candidate.hiddenRepos);
  const extraRepos = sanitizeExtraRepoList(candidate.extraRepos);
  return {
    cooldownThreshold,
    densityMode,
    pinnedRepos,
    hiddenRepos,
    extraRepos,
  };
}

export async function readPreferences(): Promise<UserPreferences> {
  const filePath = resolvePreferencesFilePath();
  try {
    const raw = await readFile(filePath, "utf8");
    return sanitizePreferences(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_PREFERENCES };
  }
}

let writeQueue: Promise<void> = Promise.resolve();

async function persistPreferences(next: UserPreferences): Promise<UserPreferences> {
  const filePath = resolvePreferencesFilePath();
  const dir = path.dirname(filePath);
  await mkdir(dir, { recursive: true });
  const tempPath = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
  await writeFile(tempPath, `${JSON.stringify(next, null, 2)}\n`, "utf8");
  await rename(tempPath, filePath);
  return next;
}

function enqueuePreferenceMutation<T>(mutator: (current: UserPreferences) => Promise<T>): Promise<T> {
  const task = writeQueue.then(async () => {
    const current = await readPreferences();
    return mutator(current);
  });

  writeQueue = task.then(
    () => undefined,
    () => undefined,
  );
  return task;
}

export function updatePreferences(patch: unknown): Promise<UserPreferences> {
  return enqueuePreferenceMutation(async (current) => {
    const nextRaw =
      patch && typeof patch === "object"
        ? { ...current, ...(patch as Record<string, unknown>) }
        : current;
    const next = sanitizePreferences(nextRaw);
    return persistPreferences(next);
  });
}

export function addExtraRepoPreference(repoPath: string): Promise<UserPreferences> {
  return enqueuePreferenceMutation(async (current) => {
    const next = sanitizePreferences({
      ...current,
      extraRepos: [...current.extraRepos, repoPath],
    });
    return persistPreferences(next);
  });
}

export function removeExtraRepoPreference(
  repoId: string,
): Promise<{ removed: boolean; removedPath: string | null; preferences: UserPreferences }> {
  return enqueuePreferenceMutation(async (current) => {
    const idx = current.extraRepos.findIndex((entry) => path.basename(entry) === repoId);
    if (idx < 0) {
      return { removed: false, removedPath: null, preferences: current };
    }
    const removedPath = current.extraRepos[idx];
    const next = sanitizePreferences({
      ...current,
      extraRepos: current.extraRepos.filter((_, i) => i !== idx),
      pinnedRepos: current.pinnedRepos.filter((item) => item !== repoId),
      hiddenRepos: current.hiddenRepos.filter((item) => item !== repoId),
    });
    const saved = await persistPreferences(next);
    return { removed: true, removedPath, preferences: saved };
  });
}
