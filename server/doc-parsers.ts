import { classifyHealthTone } from "../src/lib/git-analytics.ts";
import type {
  HealthLedgerData,
  HealthLedgerEntry,
  TodoLedgerData,
  TodoSectionItem,
} from "../src/lib/types.ts";

const DATE_RE = /(\d{4}-\d{2}-\d{2})/;
const BACKTICK_RE = /`([^`]+)`/;
const KNOWN_STATUS_RE = /(整体健康|增量健康|整体稳但有局部积重|局部积重|已出现明显维护瓶颈|维护瓶颈)/;

function cleanBullet(line: string): string {
  return line.replace(/^\s*[-*+]\s+/, "").trim();
}

function parseHealthEntryLine(rawLine: string): HealthLedgerEntry | null {
  const cleaned = cleanBullet(rawLine);
  const dateMatch = DATE_RE.exec(cleaned);
  if (!dateMatch) return null;

  const date = dateMatch[1];
  const segments = cleaned
    .split("|")
    .map((part) => part.trim())
    .filter(Boolean);

  let statusLabel: string | null = null;
  let metricsSummary: string | null = null;
  let landed: string | null = null;
  let deferred: string | null = null;

  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i];
    if (i === 0 && DATE_RE.test(seg)) {
      // First segment usually only holds **YYYY-MM-DD**, check if status is inline
      const restAfterDate = seg.replace(/\*\*/g, "").replace(date, "").trim();
      if (restAfterDate) {
        const inlineTick = BACKTICK_RE.exec(restAfterDate);
        if (inlineTick) statusLabel = inlineTick[1].trim();
      }
      continue;
    }

    if (!statusLabel) {
      const tick = BACKTICK_RE.exec(seg);
      if (tick && seg.replace(tick[0], "").trim().length <= 6) {
        statusLabel = tick[1].trim();
        continue;
      }
      const known = KNOWN_STATUS_RE.exec(seg);
      if (known && seg.length <= 24) {
        statusLabel = known[1];
        continue;
      }
    }

    const landedMatch = /^落地[:：]\s*(.+)$/.exec(seg);
    if (landedMatch) {
      landed = landedMatch[1].trim();
      continue;
    }

    const deferredMatch = /^延后[:：]\s*(.+)$/.exec(seg);
    if (deferredMatch) {
      deferred = deferredMatch[1].trim();
      continue;
    }

    if (!metricsSummary) {
      metricsSummary = seg;
    } else if (!landed) {
      landed = seg;
    } else {
      deferred = deferred ? `${deferred} · ${seg}` : seg;
    }
  }

  if (!statusLabel) {
    const fallbackTick = BACKTICK_RE.exec(cleaned);
    if (fallbackTick && fallbackTick[1].length <= 24) {
      statusLabel = fallbackTick[1].trim();
    } else {
      const fallbackKnown = KNOWN_STATUS_RE.exec(cleaned);
      if (fallbackKnown) statusLabel = fallbackKnown[1];
    }
  }

  // When line wasn't pipe-delimited, keep remaining text as summary.
  if (!metricsSummary && segments.length === 1) {
    const withoutDate = cleaned
      .replace(/\*\*/g, "")
      .replace(date, "")
      .replace(/^[\s:：·—-]+/, "")
      .trim();
    if (withoutDate) metricsSummary = withoutDate;
  }

  return {
    date,
    statusLabel,
    statusTone: classifyHealthTone(statusLabel),
    metricsSummary,
    landed,
    deferred,
    rawLine: cleaned,
  };
}

export function parseCodeHealthMarkdown(
  rawMarkdown: string,
  updatedAt: string | null = null,
): HealthLedgerData {
  const normalized = rawMarkdown.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");

  const exemptions: string[] = [];
  const entries: HealthLedgerEntry[] = [];
  let section: "none" | "exemptions" | "entries" = "none";

  for (const line of lines) {
    const headingMatch = /^#{2,3}\s+(.+)$/.exec(line.trim());
    if (headingMatch) {
      const title = headingMatch[1].trim();
      if (/豁免|暂不动|暂不拆/.test(title)) {
        section = "exemptions";
      } else if (/历次|记录|历史|快照/.test(title)) {
        section = "entries";
      } else {
        section = "none";
      }
      continue;
    }

    if (!/^\s*[-*+]\s+/.test(line)) continue;

    if (section === "exemptions") {
      const text = cleanBullet(line);
      if (text) exemptions.push(text);
    } else if (section === "entries") {
      const parsed = parseHealthEntryLine(line);
      if (parsed) {
        entries.push(parsed);
      } else {
        const text = cleanBullet(line);
        if (text) {
          entries.push({
            date: null,
            statusLabel: null,
            statusTone: "neutral",
            metricsSummary: text,
            landed: null,
            deferred: null,
            rawLine: text,
          });
        }
      }
    }
  }

  // Fallback scan across entire file if headings changed completely.
  if (entries.length === 0) {
    for (const line of lines) {
      if (!/^\s*[-*+]\s+/.test(line)) continue;
      if (!DATE_RE.test(line)) continue;
      const parsed = parseHealthEntryLine(line);
      if (parsed) entries.push(parsed);
    }
  }

  // Sort entries newest-first when dates are present while preserving original order for ties.
  const sortedEntries = [...entries].sort((a, b) => {
    if (a.date && b.date) return b.date.localeCompare(a.date);
    if (a.date) return -1;
    if (b.date) return 1;
    return 0;
  });

  const nonEmpty = normalized.trim().length > 0;
  const parseDegraded = nonEmpty && sortedEntries.length === 0 && exemptions.length === 0;

  return {
    exists: true,
    updatedAt,
    rawMarkdown: normalized,
    exemptions,
    entries: sortedEntries,
    latest: sortedEntries[0] ?? null,
    parseDegraded,
  };
}

export function emptyHealthLedger(): HealthLedgerData {
  return {
    exists: false,
    updatedAt: null,
    rawMarkdown: "",
    exemptions: [],
    entries: [],
    latest: null,
    parseDegraded: false,
  };
}

function parseTodoSectionItems(lines: string[]): TodoSectionItem[] {
  const hasH3 = lines.some((line) => /^###\s+/.test(line.trim()));
  if (hasH3) {
    const items: TodoSectionItem[] = [];
    let currentTitle: string | null = null;
    let bodyLines: string[] = [];

    const flush = () => {
      if (!currentTitle) return;
      items.push({
        title: currentTitle,
        body: bodyLines.join("\n").trim(),
      });
    };

    for (const line of lines) {
      const h3 = /^###\s+(.+)$/.exec(line.trim());
      if (h3) {
        flush();
        currentTitle = h3[1].trim();
        bodyLines = [];
      } else if (currentTitle) {
        bodyLines.push(line);
      }
    }
    flush();
    return items;
  }

  // Otherwise parse top-level bullet items (- / * / 1.)
  const items: TodoSectionItem[] = [];
  let currentTitle: string | null = null;
  let bodyLines: string[] = [];

  const flush = () => {
    if (!currentTitle) return;
    items.push({
      title: currentTitle,
      body: bodyLines.join("\n").trim(),
    });
  };

  for (const line of lines) {
    const topBullet = /^(?:[-*+]|\d+\.)\s+(.+)$/.exec(line);
    if (topBullet) {
      flush();
      const raw = topBullet[1].trim().replace(/^\[[ xX]\]\s*/, "");
      currentTitle = raw;
      bodyLines = [];
    } else if (currentTitle && line.trim()) {
      bodyLines.push(line.replace(/^\s{2,4}/, ""));
    }
  }
  flush();
  return items;
}

export function parseTodoMarkdown(rawMarkdown: string): TodoLedgerData {
  const normalized = rawMarkdown.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");

  let updatedDate: string | null = null;
  for (const line of lines.slice(0, 12)) {
    const match = /更新[:：]\s*(\d{4}-\d{2}-\d{2})/.exec(line);
    if (match) {
      updatedDate = match[1];
      break;
    }
  }

  const openLines: string[] = [];
  const completedLines: string[] = [];
  let section: "none" | "open" | "completed" = "none";
  let sawRecognizedSection = false;

  for (const line of lines) {
    const h2 = /^##\s+(.+)$/.exec(line.trim());
    if (h2) {
      const heading = h2[1].trim();
      if (/完成|归档|已解决|done/i.test(heading)) {
        section = "completed";
        sawRecognizedSection = true;
      } else if (/待办|todo|进行中|计划/i.test(heading)) {
        section = "open";
        sawRecognizedSection = true;
      } else {
        section = "none";
      }
      continue;
    }

    if (section === "open") {
      openLines.push(line);
    } else if (section === "completed") {
      completedLines.push(line);
    }
  }

  const openItems = parseTodoSectionItems(openLines);
  const completedItems = parseTodoSectionItems(completedLines);
  const nonEmpty = normalized.trim().length > 0;
  const hasUnparsedSectionText =
    openLines.some((line) => line.trim().length > 0) ||
    completedLines.some((line) => line.trim().length > 0);
  const parseDegraded =
    nonEmpty &&
    openItems.length === 0 &&
    completedItems.length === 0 &&
    (!sawRecognizedSection || hasUnparsedSectionText);

  return {
    exists: true,
    updatedDate,
    rawMarkdown: normalized,
    openCount: openItems.length,
    completedCount: completedItems.length,
    openItems,
    completedItems,
    parseDegraded,
  };
}

export function emptyTodoLedger(): TodoLedgerData {
  return {
    exists: false,
    updatedDate: null,
    rawMarkdown: "",
    openCount: 0,
    completedCount: 0,
    openItems: [],
    completedItems: [],
    parseDegraded: false,
  };
}
