interface WebKitWindow extends Window {
  webkit?: {
    messageHandlers?: {
      repopulse?: {
        postMessage: (payload: Record<string, unknown>) => void;
      };
    };
  };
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
