interface NativeCallbackPayload {
  requestId?: string;
  path?: string | null;
}

interface WebKitWindow extends Window {
  webkit?: {
    messageHandlers?: {
      repopulse?: {
        postMessage: (payload: Record<string, unknown>) => void;
      };
    };
  };
  __repopulseNativeCallback?: (payload: NativeCallbackPayload) => void;
}

let nativeRequestSeq = 0;
const pendingDirectoryPicks = new Map<string, (selectedPath: string | null) => void>();

function ensureNativeCallbackInstalled(): void {
  if (typeof window === "undefined") return;
  const win = window as WebKitWindow;
  if (!win.__repopulseNativeCallback) {
    win.__repopulseNativeCallback = (payload) => {
      if (!payload || typeof payload.requestId !== "string") return;
      const resolver = pendingDirectoryPicks.get(payload.requestId);
      if (!resolver) return;
      pendingDirectoryPicks.delete(payload.requestId);
      resolver(typeof payload.path === "string" && payload.path.trim() ? payload.path : null);
    };
  }
}

export function hasNativeBridge(): boolean {
  if (typeof window === "undefined") return false;
  return Boolean((window as WebKitWindow).webkit?.messageHandlers?.repopulse);
}

export function postNativeMessage(payload: Record<string, unknown>): boolean {
  if (typeof window === "undefined") return false;
  const handler = (window as WebKitWindow).webkit?.messageHandlers?.repopulse;
  if (!handler) return false;
  handler.postMessage(payload);
  return true;
}

export function pickDirectoryNative(): Promise<string | null> {
  if (!hasNativeBridge()) return Promise.resolve(null);
  ensureNativeCallbackInstalled();
  nativeRequestSeq += 1;
  const requestId = `pick-${Date.now()}-${nativeRequestSeq}`;
  return new Promise<string | null>((resolve) => {
    pendingDirectoryPicks.set(requestId, resolve);
    const posted = postNativeMessage({ action: "pickDirectory", requestId });
    if (!posted) {
      pendingDirectoryPicks.delete(requestId);
      resolve(null);
    }
  });
}

export async function copyToClipboard(text: string): Promise<void> {
  if (postNativeMessage({ action: "copy", text })) {
    return;
  }
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "true");
  textarea.className = "sr-only";
  document.body.appendChild(textarea);
  textarea.select();
  const ok = document.execCommand("copy");
  document.body.removeChild(textarea);
  if (!ok) {
    throw new Error("无法写入系统剪贴板");
  }
}
