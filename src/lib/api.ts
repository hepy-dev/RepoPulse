import { useCallback, useEffect, useRef, useState } from "react";
import type {
  RepoDetailSnapshot,
  UserPreferences,
  WorkspaceOverviewSnapshot,
  WorkspaceTodosSnapshot,
} from "./types";

async function readErrorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const data = (await res.json()) as { error?: unknown };
    if (typeof data?.error === "string" && data.error.trim()) {
      return data.error;
    }
  } catch {
    // Ignore invalid error payloads
  }
  return fallback;
}

export async function patchPreferences(
  patch: Partial<UserPreferences>,
): Promise<UserPreferences> {
  const res = await fetch("/api/preferences", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  if (!res.ok) {
    throw new Error(await readErrorMessage(res, "保存偏好设置失败"));
  }
  return (await res.json()) as UserPreferences;
}

export interface AddExtraRepoResponse {
  repo: {
    id: string;
    name: string;
    path: string;
    source: "manual";
  };
  preferences: UserPreferences;
}

export interface RemoveExtraRepoResponse {
  ok: boolean;
  id: string;
  removedPath: string | null;
  preferences: UserPreferences;
}

export async function postExtraRepo(repoPath: string): Promise<AddExtraRepoResponse> {
  const res = await fetch("/api/extra-repos", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path: repoPath }),
  });
  if (!res.ok) {
    throw new Error(await readErrorMessage(res, "添加外部项目失败"));
  }
  return (await res.json()) as AddExtraRepoResponse;
}

export async function deleteExtraRepo(repoId: string): Promise<RemoveExtraRepoResponse> {
  const res = await fetch(`/api/extra-repos/${encodeURIComponent(repoId)}`, {
    method: "DELETE",
  });
  if (!res.ok) {
    throw new Error(await readErrorMessage(res, "移除外部项目失败"));
  }
  return (await res.json()) as RemoveExtraRepoResponse;
}

export async function revealRepoInFinder(
  repoId: string,
  target: "repo" | "todo" = "repo",
): Promise<void> {
  const query = target === "todo" ? "?target=todo" : "";
  const res = await fetch(`/api/repos/${encodeURIComponent(repoId)}/reveal${query}`, {
    method: "POST",
  });
  if (!res.ok) {
    throw new Error(
      await readErrorMessage(
        res,
        target === "todo" ? "无法在 Finder 中定位 TODO.md" : "无法在 Finder 中打开该目录",
      ),
    );
  }
}

type OverviewFetchMode = "poll" | "sync" | "manual";

export function useWorkspaceOverview() {
  const [snapshot, setSnapshot] = useState<WorkspaceOverviewSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const etagRef = useRef<string | null>(null);
  const inFlightRef = useRef<AbortController | null>(null);
  const mutationQueueRef = useRef<Promise<void>>(Promise.resolve());
  const pendingMutationsRef = useRef(0);

  const fetchOverview = useCallback(async (mode: OverviewFetchMode = "poll") => {
    if (inFlightRef.current && mode === "poll") return;
    inFlightRef.current?.abort();
    const controller = new AbortController();
    inFlightRef.current = controller;
    let timedOut = false;
    const timeout = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 12_000);
    if (mode === "manual") setRefreshing(true);

    try {
      const url = mode === "manual" ? "/api/overview?refresh=1" : "/api/overview";
      const headers: Record<string, string> = {};
      if (mode === "poll" && etagRef.current) {
        headers["If-None-Match"] = etagRef.current;
      }
      const res = await fetch(url, {
        cache: "no-store",
        headers,
        signal: controller.signal,
      });
      if (inFlightRef.current !== controller) return;
      if (res.status === 304) {
        setError(null);
        return;
      }
      if (!res.ok) {
        throw new Error(`无法读取工作区（HTTP ${res.status}）`);
      }
      const next = (await res.json()) as WorkspaceOverviewSnapshot;
      if (inFlightRef.current !== controller) return;
      etagRef.current = res.headers.get("ETag");
      setSnapshot(next);
      setError(null);
    } catch (err) {
      if (inFlightRef.current !== controller) return;
      if ((err as Error)?.name === "AbortError") {
        if (timedOut) {
          setError("读取工作区超时，请重试");
        }
        return;
      }
      setError(err instanceof Error ? err.message : "暂时无法读取工作区仓库信息");
    } finally {
      window.clearTimeout(timeout);
      if (inFlightRef.current === controller) {
        inFlightRef.current = null;
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    void fetchOverview("poll");
    const onFocus = () => {
      if (document.visibilityState !== "hidden") {
        void fetchOverview("poll");
      }
    };
    const timer = window.setInterval(onFocus, 6000);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
      const active = inFlightRef.current;
      inFlightRef.current = null;
      active?.abort();
    };
  }, [fetchOverview]);

  const mutatePreferences = useCallback(
    (patch: Partial<UserPreferences>): Promise<UserPreferences> => {
      pendingMutationsRef.current += 1;
      setSnapshot((prev) =>
        prev ? { ...prev, preferences: { ...prev.preferences, ...patch } } : prev,
      );
      const task = mutationQueueRef.current.then(async () => {
        try {
          const nextPrefs = await patchPreferences(patch);
          etagRef.current = null;
          if (pendingMutationsRef.current === 1) {
            setSnapshot((prev) => (prev ? { ...prev, preferences: nextPrefs } : prev));
            await fetchOverview("sync");
          }
          return nextPrefs;
        } finally {
          pendingMutationsRef.current = Math.max(0, pendingMutationsRef.current - 1);
        }
      });
      mutationQueueRef.current = task.then(
        () => undefined,
        () => undefined,
      );
      return task;
    },
    [fetchOverview],
  );

  const addExtraRepo = useCallback(
    (repoPath: string): Promise<AddExtraRepoResponse> => {
      pendingMutationsRef.current += 1;
      const task = mutationQueueRef.current.then(async () => {
        try {
          const result = await postExtraRepo(repoPath);
          etagRef.current = null;
          setSnapshot((prev) => (prev ? { ...prev, preferences: result.preferences } : prev));
          if (pendingMutationsRef.current === 1) {
            await fetchOverview("sync");
          }
          return result;
        } finally {
          pendingMutationsRef.current = Math.max(0, pendingMutationsRef.current - 1);
        }
      });
      mutationQueueRef.current = task.then(
        () => undefined,
        () => undefined,
      );
      return task;
    },
    [fetchOverview],
  );

  const removeExtraRepo = useCallback(
    (repoId: string): Promise<RemoveExtraRepoResponse> => {
      pendingMutationsRef.current += 1;
      const task = mutationQueueRef.current.then(async () => {
        try {
          const result = await deleteExtraRepo(repoId);
          etagRef.current = null;
          setSnapshot((prev) => (prev ? { ...prev, preferences: result.preferences } : prev));
          if (pendingMutationsRef.current === 1) {
            await fetchOverview("sync");
          }
          return result;
        } finally {
          pendingMutationsRef.current = Math.max(0, pendingMutationsRef.current - 1);
        }
      });
      mutationQueueRef.current = task.then(
        () => undefined,
        () => undefined,
      );
      return task;
    },
    [fetchOverview],
  );

  return {
    snapshot,
    loading,
    refreshing,
    error,
    refresh: () => void fetchOverview("manual"),
    mutatePreferences,
    addExtraRepo,
    removeExtraRepo,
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
      let timedOut = false;
      const timeout = window.setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, 12_000);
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
        if (inFlightRef.current !== controller) return;
        if (res.status === 304) {
          setError(null);
          return;
        }
        if (!res.ok) {
          throw new Error(res.status === 404 ? "未找到该项目仓库" : "暂时无法读取仓库记录");
        }
        const next = (await res.json()) as RepoDetailSnapshot;
        if (inFlightRef.current !== controller) return;
        etagRef.current = res.headers.get("ETag");
        setDetail(next);
        setError(null);
      } catch (err) {
        if (inFlightRef.current !== controller) return;
        if ((err as Error)?.name === "AbortError") {
          if (timedOut) {
            setError("读取仓库记录超时，请重试");
          }
          return;
        }
        setError(err instanceof Error ? err.message : "暂时无法读取仓库记录");
      } finally {
        window.clearTimeout(timeout);
        if (inFlightRef.current === controller) {
          inFlightRef.current = null;
          setLoading(false);
          setRefreshing(false);
        }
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
    setDetail(null);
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
      const active = inFlightRef.current;
      inFlightRef.current = null;
      active?.abort();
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

export function useWorkspaceTodos(enabled: boolean) {
  const [snapshot, setSnapshot] = useState<WorkspaceTodosSnapshot | null>(null);
  const [loading, setLoading] = useState(enabled);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const etagRef = useRef<string | null>(null);
  const inFlightRef = useRef<AbortController | null>(null);

  const fetchTodos = useCallback(async (force = false) => {
    if (inFlightRef.current && !force) return;
    inFlightRef.current?.abort();
    const controller = new AbortController();
    inFlightRef.current = controller;
    let timedOut = false;
    const timeout = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 12_000);
    if (force) setRefreshing(true);

    try {
      const url = force ? "/api/todos?refresh=1" : "/api/todos";
      const headers: Record<string, string> = {};
      if (!force && etagRef.current) {
        headers["If-None-Match"] = etagRef.current;
      }
      const res = await fetch(url, {
        cache: "no-store",
        headers,
        signal: controller.signal,
      });
      if (inFlightRef.current !== controller) return;
      if (res.status === 304) {
        setError(null);
        return;
      }
      if (!res.ok) {
        throw new Error(`无法读取工作区待办（HTTP ${res.status}）`);
      }
      const next = (await res.json()) as WorkspaceTodosSnapshot;
      if (inFlightRef.current !== controller) return;
      etagRef.current = res.headers.get("ETag");
      setSnapshot(next);
      setError(null);
    } catch (err) {
      if (inFlightRef.current !== controller) return;
      if ((err as Error)?.name === "AbortError") {
        if (timedOut) {
          setError("读取项目待办超时，请重试");
        }
        return;
      }
      setError(err instanceof Error ? err.message : "暂时无法读取项目待办");
    } finally {
      window.clearTimeout(timeout);
      if (inFlightRef.current === controller) {
        inFlightRef.current = null;
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!enabled) {
      const active = inFlightRef.current;
      inFlightRef.current = null;
      active?.abort();
      setLoading(false);
      return;
    }

    setLoading((prev) => prev || !snapshot);
    void fetchTodos(false);

    const onFocus = () => {
      if (document.visibilityState !== "hidden") {
        void fetchTodos(false);
      }
    };
    const timer = window.setInterval(onFocus, 6000);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);

    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
      const active = inFlightRef.current;
      inFlightRef.current = null;
      active?.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, fetchTodos]);

  return {
    snapshot,
    loading,
    refreshing,
    error,
    refresh: () => {
      if (!enabled) return;
      etagRef.current = null;
      void fetchTodos(true);
    },
  };
}
