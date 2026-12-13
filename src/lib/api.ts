import { useCallback, useEffect, useRef, useState } from "react";
import { postNativeMessage } from "./clipboard";
import type {
  RepoDetailSnapshot,
  UserPreferences,
  WorkspaceOverviewSnapshot,
} from "./types";

export async function patchPreferences(
  patch: Partial<UserPreferences>,
): Promise<UserPreferences> {
  const res = await fetch("/api/preferences", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  if (!res.ok) {
    throw new Error("保存偏好设置失败");
  }
  return (await res.json()) as UserPreferences;
}

export async function revealRepoInFinder(repoId: string, repoPath: string): Promise<void> {
  if (postNativeMessage({ action: "reveal", path: repoPath })) {
    return;
  }
  const res = await fetch(`/api/repos/${encodeURIComponent(repoId)}/reveal`, {
    method: "POST",
  });
  if (!res.ok) {
    throw new Error("无法在 Finder 中打开该目录");
  }
}

export function useWorkspaceOverview() {
  const [snapshot, setSnapshot] = useState<WorkspaceOverviewSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const etagRef = useRef<string | null>(null);
  const inFlightRef = useRef<AbortController | null>(null);

  const fetchOverview = useCallback(async (force = false) => {
    if (inFlightRef.current && !force) return;
    inFlightRef.current?.abort();
    const controller = new AbortController();
    inFlightRef.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), 12_000);
    if (force) setRefreshing(true);

    try {
      const url = force ? "/api/overview?refresh=1" : "/api/overview";
      const headers: Record<string, string> = {};
      if (!force && etagRef.current) {
        headers["If-None-Match"] = etagRef.current;
      }
      const res = await fetch(url, {
        cache: "no-store",
        headers,
        signal: controller.signal,
      });
      if (res.status === 304) {
        setError(null);
        return;
      }
      if (!res.ok) {
        throw new Error(`无法读取工作区（HTTP ${res.status}）`);
      }
      const next = (await res.json()) as WorkspaceOverviewSnapshot;
      etagRef.current = res.headers.get("ETag");
      setSnapshot(next);
      setError(null);
    } catch (err) {
      if ((err as Error)?.name === "AbortError") return;
      setError(err instanceof Error ? err.message : "暂时无法读取工作区仓库信息");
    } finally {
      window.clearTimeout(timeout);
      if (inFlightRef.current === controller) {
        inFlightRef.current = null;
      }
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void fetchOverview(false);
    const onFocus = () => {
      if (document.visibilityState !== "hidden") {
        void fetchOverview(false);
      }
    };
    const timer = window.setInterval(onFocus, 6000);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
      inFlightRef.current?.abort();
    };
  }, [fetchOverview]);

  const mutatePreferences = useCallback(
    async (patch: Partial<UserPreferences>) => {
      const nextPrefs = await patchPreferences(patch);
      etagRef.current = null;
      setSnapshot((prev) => (prev ? { ...prev, preferences: nextPrefs } : prev));
      await fetchOverview(false);
      return nextPrefs;
    },
    [fetchOverview],
  );

  return {
    snapshot,
    loading,
    refreshing,
    error,
    refresh: () => void fetchOverview(true),
    mutatePreferences,
  };
}

export function useRepoDetail(repoId: string | null) {
  const [detail, setDetail] = useState<RepoDetailSnapshot | null>(null);
  const [loading, setLoading] = useState(Boolean(repoId));
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const etagRef = useRef<string | null>(null);
  const inFlightRef = useRef<AbortController | null>(null);

  const fetchDetail = useCallback(
    async (force = false) => {
      if (!repoId) return;
      if (inFlightRef.current && !force) return;
      inFlightRef.current?.abort();
      const controller = new AbortController();
      inFlightRef.current = controller;
      const timeout = window.setTimeout(() => controller.abort(), 12_000);
      if (force) setRefreshing(true);

      try {
        const encoded = encodeURIComponent(repoId);
        const url = force ? `/api/repos/${encoded}?refresh=1` : `/api/repos/${encoded}`;
        const headers: Record<string, string> = {};
        if (!force && etagRef.current) {
          headers["If-None-Match"] = etagRef.current;
        }
        const res = await fetch(url, {
          cache: "no-store",
          headers,
          signal: controller.signal,
        });
        if (res.status === 304) {
          setError(null);
          return;
        }
        if (!res.ok) {
          throw new Error(res.status === 404 ? "未找到该项目仓库" : "暂时无法读取仓库记录");
        }
        const next = (await res.json()) as RepoDetailSnapshot;
        etagRef.current = res.headers.get("ETag");
        setDetail(next);
        setError(null);
      } catch (err) {
        if ((err as Error)?.name === "AbortError") return;
        setError(err instanceof Error ? err.message : "暂时无法读取仓库记录");
      } finally {
        window.clearTimeout(timeout);
        if (inFlightRef.current === controller) {
          inFlightRef.current = null;
        }
        setLoading(false);
        setRefreshing(false);
      }
    },
    [repoId],
  );

  useEffect(() => {
    etagRef.current = null;
    if (!repoId) {
      setDetail(null);
      setLoading(false);
      setError(null);
      return;
    }
    setLoading(true);
    setError(null);
    void fetchDetail(false);

    const onFocus = () => {
      if (document.visibilityState !== "hidden") {
        void fetchDetail(false);
      }
    };
    const timer = window.setInterval(onFocus, 5000);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);

    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
      inFlightRef.current?.abort();
    };
  }, [repoId, fetchDetail]);

  return {
    detail,
    loading,
    refreshing,
    error,
    refresh: () => void fetchDetail(true),
  };
}
