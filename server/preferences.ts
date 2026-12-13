import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { DensityMode, UserPreferences } from "../src/lib/types.ts";

export const DEFAULT_PREFERENCES: UserPreferences = {
  cooldownThreshold: 5,
  densityMode: "hybrid",
  pinnedRepos: [],
  hiddenRepos: [],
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
  return {
    cooldownThreshold,
    densityMode,
    pinnedRepos,
    hiddenRepos,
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

export function updatePreferences(patch: unknown): Promise<UserPreferences> {
  const task = writeQueue.then(async () => {
    const current = await readPreferences();
    const nextRaw =
      patch && typeof patch === "object"
        ? { ...current, ...(patch as Record<string, unknown>) }
        : current;
    const next = sanitizePreferences(nextRaw);

    const filePath = resolvePreferencesFilePath();
    const dir = path.dirname(filePath);
    await mkdir(dir, { recursive: true });
    const tempPath = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
    await writeFile(tempPath, `${JSON.stringify(next, null, 2)}\n`, "utf8");
    await rename(tempPath, filePath);
    return next;
  });

  writeQueue = task.then(
    () => undefined,
    () => undefined,
  );
  return task;
}
