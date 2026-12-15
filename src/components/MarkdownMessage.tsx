import { useState, type ReactNode } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Check, Copy } from 'lucide-react';

export function detectTextDirection(text: string): 'rtl' | 'ltr' {
  const prose = text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/\[Attached (?:image|file):[^\]]*\]/gi, ' ');
  const arabicMatches = prose.match(/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/g) ?? [];
  const latinMatches = prose.match(/[A-Za-zÀ-ÖØ-öø-ÿ]/g) ?? [];
  if (arabicMatches.length >= 2 && arabicMatches.length >= latinMatches.length * 0.25) {
    return 'rtl';
  }
  return arabicMatches.length > latinMatches.length ? 'rtl' : 'ltr';
}

function CodeBlock({
  className,
  children,
}: {
  className?: string;
  children?: ReactNode;
}) {
  const [copied, setCopied] = useState(false);
  const rawCode = String(children ?? '').replace(/\n$/, '');
  const isBlock = Boolean(className?.startsWith('language-')) || rawCode.includes('\n');
  const language = className?.replace('language-', '') ?? '';

  if (!isBlock) {
    return <code className={className} dir="ltr">{children}</code>;
  }

  const handleCopyCode = async () => {
    try {
      await navigator.clipboard.writeText(rawCode);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  return (
    <div className="my-3.5 rounded-xl overflow-hidden border border-slate-800 bg-[#0b1220]" dir="ltr">
      <div className="flex items-center justify-between px-4 py-2 bg-slate-900/90 border-b border-slate-800 text-xs text-slate-300">
        <span className="font-mono text-[11px]">{language || 'code'}</span>
        <button
          type="button"
          onClick={handleCopyCode}
          className="inline-flex items-center gap-1.5 text-slate-300 hover:text-white transition-colors cursor-pointer"
        >
          {copied ? (
            <>
              <Check className="w-3.5 h-3.5 text-blue-400" />
              <span>Copied</span>
            </>
          ) : (
            <>
              <Copy className="w-3.5 h-3.5" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <pre className="!m-0 !rounded-none !border-0">
        <code className={className}>{rawCode}</code>
      </pre>
    </div>
  );
}

interface MarkdownMessageProps {
  content: string;
}

export function MarkdownMessage({ content }: MarkdownMessageProps) {
  const direction = detectTextDirection(content);

  return (
    <div className="bm-prose" dir={direction}>
      <Markdown
        remarkPlugins={[remarkGfm]}
        components={{
          p: ({ children }) => <p dir="auto">{children}</p>,
          h1: ({ children }) => <h1 dir="auto">{children}</h1>,
          h2: ({ children }) => <h2 dir="auto">{children}</h2>,
          h3: ({ children }) => <h3 dir="auto">{children}</h3>,
          h4: ({ children }) => <h4 dir="auto">{children}</h4>,
          li: ({ children }) => <li dir="auto">{children}</li>,
          blockquote: ({ children }) => <blockquote dir="auto">{children}</blockquote>,
          code: ({ className, children }) => (
            <CodeBlock className={className}>{children}</CodeBlock>
          ),
          pre: ({ children }) => <>{children}</>,
          a: ({ href, children }) => {
            const isSafe =
              typeof href === 'string' &&
              (href.startsWith('https://') || href.startsWith('http://'));
            if (!isSafe) {
              return <span>{children}</span>;
            }
            return (
              <a href={href} target="_blank" rel="noopener noreferrer">
                {children}
              </a>
            );
          },
        }}
      >
        {content}
      </Markdown>
    </div>
  );
}
