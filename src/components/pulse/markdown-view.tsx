import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

function renderInline(text: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const tokenRe = /(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\))/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith("`") && token.endsWith("`")) {
      nodes.push(
        <code key={key++} className="font-mono">
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith("**") && token.endsWith("**")) {
      nodes.push(
        <strong key={key++} className="font-semibold text-foreground">
          {token.slice(2, -2)}
        </strong>,
      );
    } else if (token.startsWith("[")) {
      const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
      if (linkMatch) {
        const label = linkMatch[1];
        const href = linkMatch[2].trim();
        if (/^https?:\/\//i.test(href)) {
          nodes.push(
            <a
              key={key++}
              href={href}
              target="_blank"
              rel="noreferrer"
              className="underline decoration-border-control underline-offset-4 hover:text-foreground"
            >
              {label}
            </a>,
          );
        } else {
          nodes.push(
            <span key={key++} className="text-foreground">
              {label}
            </span>,
          );
        }
      } else {
        nodes.push(token);
      }
    }
    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

export function MarkdownInline({ text, className }: { text: string; className?: string }) {
  return <span className={className}>{renderInline(text)}</span>;
}

export function MarkdownView({
  content,
  className,
}: {
  content: string;
  className?: string;
}) {
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let listItems: string[] = [];
  let blockKey = 0;

  const flushList = () => {
    if (listItems.length === 0) return;
    blocks.push(
      <ul key={`ul-${blockKey++}`}>
        {listItems.map((item, idx) => (
          <li key={idx}>{renderInline(item)}</li>
        ))}
      </ul>,
    );
    listItems = [];
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      flushList();
      continue;
    }

    if (/^---+$/.test(trimmed)) {
      flushList();
      blocks.push(<hr key={`hr-${blockKey++}`} className="my-4 border-border" />);
      continue;
    }

    const heading = /^(#{1,3})\s+(.+)$/.exec(trimmed);
    if (heading) {
      flushList();
      const level = heading[1].length;
      const text = heading[2].trim();
      if (level === 1) {
        blocks.push(<h1 key={`h1-${blockKey++}`}>{renderInline(text)}</h1>);
      } else if (level === 2) {
        blocks.push(<h2 key={`h2-${blockKey++}`}>{renderInline(text)}</h2>);
      } else {
        blocks.push(<h3 key={`h3-${blockKey++}`}>{renderInline(text)}</h3>);
      }
      continue;
    }

    const bullet = /^(?:[-*+]|\d+\.)\s+(.+)$/.exec(trimmed);
    if (bullet) {
      listItems.push(bullet[1]);
      continue;
    }

    // Reference link definition lines like `[todo-history]: path` are omitted from prose view
    if (/^\[[^\]]+\]:\s+\S+/.test(trimmed)) {
      continue;
    }

    flushList();
    blocks.push(<p key={`p-${blockKey++}`}>{renderInline(trimmed)}</p>);
  }
  flushList();

  return <div className={cn("rp-prose min-w-0 break-words", className)}>{blocks}</div>;
}
