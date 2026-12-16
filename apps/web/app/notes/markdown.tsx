"use client";

import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

/**
 * Renders untrusted markdown. Raw HTML is shown as text and unsafe URLs are dropped.
 * `ugc` (community posts): links get rel="nofollow ugc", and images become plain links, so a
 * post can't load a tracking pixel from every reader.
 */
export function Markdown({ children, ugc = false }: { children: string; ugc?: boolean }) {
  const rel = ugc ? "nofollow ugc noopener noreferrer" : "noopener noreferrer";
  return (
    <div className="markdown">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ node: _node, ...props }) => <a {...props} target="_blank" rel={rel} />,
          ...(ugc
            ? {
                img: ({ src, alt }) =>
                  typeof src === "string" && src ? (
                    <a href={src} target="_blank" rel={rel}>
                      {alt || src}
                    </a>
                  ) : (
                    <>{alt}</>
                  ),
              }
            : {}),
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}
