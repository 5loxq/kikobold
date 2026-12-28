/**
 * MarkdownRenderer Component
 * 
 * Renders chat messages with full Markdown support including:
 * - Headers
 * - Bold, Italic, Strikethrough
 * - Lists (ordered and unordered)
 * - Links
 * - Images
 * - Code blocks with syntax highlighting
 * - Inline code
 * - Blockquotes
 * - Horizontal rules
 * - Tables
 * - Task lists
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Highlight, type PrismTheme } from 'prism-react-renderer';
import { error as logError } from '../../services/logging';
import { useDarkMode } from '../../hooks/useDarkMode';

// KaTeX (~300 KB plus fonts) is loaded lazily on the first math block: it is
// not part of the main bundle and only downloads when a message actually
// contains math. The CSS travels with it - the fonts inside are only
// fetched by the browser when a formula really uses them.
type KatexModule = typeof import('katex');
let katexPromise: Promise<KatexModule> | null = null;
const loadKatex = (): Promise<KatexModule> => {
  katexPromise ??= Promise.all([
    import('katex'),
    import('katex/dist/katex.min.css'),
  ]).then(([katex]) => katex).catch((err: unknown) => {
    // Do not cache the rejection: offline the import fails, but the next
    // attempt (back online) should be able to retry.
    katexPromise = null;
    throw err;
  });
  return katexPromise;
};

const renderKatex = (katex: KatexModule, tex: string, displayMode: boolean): string | null => {
  try {
    return katex.renderToString(tex, {
      displayMode,
      throwOnError: false,
      strict: false,
      output: 'html',
      // Explicit, even though KaTeX defaults to false: with trust:true the
      // \href / \url commands would emit arbitrary URLs (incl. javascript:)
      // into the HTML string we inject via dangerouslySetInnerHTML.
      trust: false,
    });
  } catch {
    return null;
  }
};

// Only these URL schemes are rendered as clickable links / image sources.
// Everything else (javascript:, vbscript:, data:, ...) is dropped so
// markdown in a message can never turn into a script URL.
const SAFE_URL = /^(https?:\/\/|mailto:|\/|#)/i;
export const isSafeUrl = (url: string): boolean => {
  const u = url.trim();
  // Protocol-relative URLs (//evil.example) must not pass: they resolve to
  // a foreign origin and would leak referrer/link context to third parties.
  // Browsers treat '\' like '/' in special schemes, so '/\evil.example'
  // resolves to 'https://evil.example/' just like '//evil.example' - block
  // both spellings (and a leading '\', which becomes '//' the same way).
  if (u.startsWith('//') || u.startsWith('/\\') || u.startsWith('\\')) {return false;}
  return SAFE_URL.test(u);
};

// Images are stricter than links: only inline data, blob and same-origin
// sources are allowed. Remote https images would turn every chat message
// into a potential tracking pixel (self-hosted installs have no CSP).
export const isSafeImageUrl = (url: string): boolean => {
  const u = url.trim();
  if (/^data:image\//i.test(u) || /^blob:/i.test(u)) {return true;}
  // '/\evil.example/x.png' starts with '/' but browsers resolve the
  // backslash like a slash, turning it into the cross-origin
  // 'https://evil.example/x.png' - exclude that spelling explicitly.
  if (u.startsWith('/') && !u.startsWith('//') && !u.startsWith('/\\')) {return true;}
  try {
    return new URL(u, window.location.origin).origin === window.location.origin;
  } catch {
    return false;
  }
};

const MathBlock: React.FC<{ tex: string }> = ({ tex }) => {
  // undefined = still loading, null = rendering failed, string = HTML
  const [html, setHtml] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    loadKatex().then((katex) => {
      if (!cancelled) {
        setHtml(renderKatex(katex, tex, true));
      }
    }).catch(() => {
      // KaTeX could not be loaded (e.g. offline): show the raw TeX source
      if (!cancelled) {
        setHtml(null);
      }
    });
    return (): void => { cancelled = true; };
  }, [tex]);

  if (html === undefined || html === null) {
    return <Paragraph>{tex}</Paragraph>;
  }
  return <div className="math-block my-3 text-center overflow-x-auto" dangerouslySetInnerHTML={{ __html: html }} />;
};

const MathInline: React.FC<{ tex: string }> = ({ tex }) => {
  const [html, setHtml] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    loadKatex().then((katex) => {
      if (!cancelled) {
        setHtml(renderKatex(katex, tex, false));
      }
    }).catch(() => {
      if (!cancelled) {
        setHtml(null);
      }
    });
    return (): void => { cancelled = true; };
  }, [tex]);

  if (html === undefined || html === null) {
    return <>{tex}</>;
  }
  return <span className="math-inline" dangerouslySetInnerHTML={{ __html: html }} />;
};

// Type assertion removed: Highlight from prism-react-renderer v2 is used with
// its real render-prop API below (the old Prism-as-component cast crashed the
// whole app at runtime — Prism is a namespace object, not a component).

// Supported programming languages for syntax highlighting
const SUPPORTED_LANGUAGES = [
  'javascript', 'typescript', 'jsx', 'tsx',
  'python', 'java', 'c', 'cpp', 'csharp', 'go', 'rust', 'swift', 'kotlin',
  'php', 'ruby', 'scala', 'elixir', 'clojure',
  'html', 'css', 'scss', 'sass', 'less',
  'json', 'yaml', 'toml', 'xml',
  'sql', 'graphql',
  'bash', 'shell', 'powershell', 'zsh',
  'dockerfile', 'makefile',
  'markdown', 'md',
  'text', 'plaintext',
];

// Default theme for syntax highlighting (typed as PrismTheme so fontStyle
// literals widen to the CSSProperties string and TS keeps the contract)
const DARK_THEME: PrismTheme = {
  plain: {
    color: '#e2e8f0',
    backgroundColor: '#2d3748',
  },
  styles: [
    {
      types: ['comment', 'prolog', 'doctype', 'cdata', 'punctuation'],
      style: {
        // Contrast on #2d3748 (WCAG AA 4.5:1): 5.68 (#8892b0 was 3.87)
        color: '#a6b3cc',
        fontStyle: 'italic',
      },
    },
    {
      types: ['namespace'],
      style: {
        opacity: 0.7,
      },
    },
    {
      types: ['property', 'tag', 'boolean', 'number', 'constant', 'symbol', 'deleted'],
      style: {
        color: '#fbbf24',
      },
    },
    {
      types: ['selector', 'attr-name', 'string', 'char', 'builtin', 'inserted'],
      style: {
        color: '#a3e635',
      },
    },
    {
      types: ['operator', 'entity', 'url', 'language-css .token.punctuation', 'language-html .token.tag'],
      style: {
        color: '#fbbf24',
      },
    },
    {
      types: ['atrule', 'attr-value', 'keyword'],
      style: {
        color: '#60a5fa',
      },
    },
    {
      types: ['function', 'class-name'],
      style: {
        color: '#34d399',
      },
    },
    {
      types: ['regex', 'important', 'variable'],
      style: {
        color: '#fca5a5', // 6.32:1 (#f87171 was 4.33)
      },
    },
    {
      types: ['bold', 'important'],
      style: {
        fontWeight: 'bold',
      },
    },
    {
      types: ['italic'],
      style: {
        fontStyle: 'italic',
      },
    },
    {
      types: ['entity'],
      style: {
        cursor: 'help',
      },
    },
  ],
};

const LIGHT_THEME: PrismTheme = {
  plain: {
    color: '#374151',
    backgroundColor: '#f8fafc',
  },
  styles: [
    {
      types: ['comment', 'prolog', 'doctype', 'cdata', 'punctuation'],
      style: {
        // Contrast on #f8fafc checked for WCAG AA (4.5:1): 4.55
        color: '#64748b',
        fontStyle: 'italic',
      },
    },
    {
      types: ['namespace'],
      style: {
        opacity: 0.7,
      },
    },
    {
      types: ['property', 'tag', 'boolean', 'number', 'constant', 'symbol', 'deleted'],
      style: {
        color: '#b45309', // 4.80:1
      },
    },
    {
      types: ['selector', 'attr-name', 'string', 'char', 'builtin', 'inserted'],
      style: {
        color: '#047857', // 5.24:1
      },
    },
    {
      types: ['operator', 'entity', 'url'],
      style: {
        color: '#b45309', // 4.80:1
      },
    },
    {
      types: ['atrule', 'attr-value', 'keyword'],
      style: {
        color: '#1d4ed8', // 6.41:1
      },
    },
    {
      types: ['function', 'class-name'],
      style: {
        color: '#0f766e', // 5.23:1
      },
    },
    {
      types: ['regex', 'important', 'variable'],
      style: {
        color: '#b91c1c', // 6.18:1
      },
    },
    {
      types: ['bold'],
      style: {
        fontWeight: 'bold',
      },
    },
    {
      types: ['italic'],
      style: {
        fontStyle: 'italic',
      },
    },
  ],
};

interface MarkdownRendererProps {
  content: string;
  className?: string;
  onLinkClick?: (url: string) => void;
  onImageClick?: (src: string) => void;
  maxCodeBlockHeight?: string | number;
}

// Custom components for markdown rendering.
//
// Markdown headings start at <h2>: the chat title is the page's <h1>, so a
// "# Title" inside a model answer must not add a second top-level heading
// (the visual size classes are unchanged - only the tag moved down a level).
const Heading1: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <h2 className="text-3xl font-bold my-4 text-gray-800 dark:text-gray-100">{children}</h2>
);

const Heading2: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <h3 className="text-2xl font-bold my-3 text-gray-800 dark:text-gray-100">{children}</h3>
);

const Heading3: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <h4 className="text-xl font-bold my-2 text-gray-800 dark:text-gray-100">{children}</h4>
);

const Heading4: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <h5 className="text-lg font-semibold my-2 text-gray-700 dark:text-gray-300">{children}</h5>
);

const Heading5: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <h6 className="text-base font-semibold my-1 text-gray-700 dark:text-gray-300">{children}</h6>
);

const Heading6: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <h6 className="text-sm font-semibold my-1 text-gray-600 dark:text-gray-400">{children}</h6>
);

const Paragraph: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <p className="my-2 text-gray-700 dark:text-gray-300 leading-relaxed">{children}</p>
);

const Strong: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <strong className="font-bold text-gray-800 dark:text-gray-200">{children}</strong>
);

const Emphasis: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <em className="italic text-gray-700 dark:text-gray-300">{children}</em>
);

const Strikethrough: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <s className="line-through text-gray-500 dark:text-gray-400">{children}</s>
);

const Link: React.FC<{ href?: string; children: React.ReactNode; onClick?: (url: string) => void }> = ({ href, children, onClick }) => {
  // Drop unsafe schemes (javascript:, vbscript:, ...) instead of rendering them
  const safeHref = href !== undefined && isSafeUrl(href) ? href : undefined;

  const handleClick = useCallback((e: React.MouseEvent) => {
    if (safeHref && onClick) {
      e.preventDefault();
      onClick(safeHref);
    }
  }, [safeHref, onClick]);

  return (
    <a
      href={safeHref}
      onClick={handleClick}
      className="text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 underline transition-colors"
      target="_blank"
      rel="noopener noreferrer"
    >
      {children}
    </a>
  );
};

const Image: React.FC<{ src?: string; alt?: string; onClick?: (src: string) => void }> = ({ src, alt, onClick }) => {
  const { t } = useTranslation();
  const [loaded, setLoaded] = useState(false);

  const handleClick = useCallback(() => {
    if (src && onClick) {
      onClick(src);
    }
  }, [src, onClick]);

  // Blocked sources render a visible placeholder instead of a silent gap:
  // the user should understand why nothing appeared (Alt-Text preserved).
  if (!src) {return null;}
  if (!isSafeImageUrl(src)) {
    return (
      <div className="my-4 px-3 py-2 text-xs rounded bg-gray-100 dark:bg-gray-800 text-gray-500 dark:text-gray-400 border border-gray-200 dark:border-gray-700" role="note">
        [{t('chat.externalImageBlocked')}{alt ? `: ${alt}` : ''}]
      </div>
    );
  }

  const img = (
    // onLoad only tracks the load state for the fade-in - it is not an
    // interaction, the click lives on the wrapping button.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <img
      src={src}
      alt={alt ?? ''}
      onLoad={() => setLoaded(true)}
      className={`rounded-lg shadow-md transition-all duration-300 ${
        loaded ? 'opacity-100' : 'opacity-50'
      }`}
      style={{ maxWidth: '100%', height: 'auto' }}
    />
  );

  return (
    <div className="my-4">
      {/* A real button (not an img with role="button") makes the image a
          proper keyboard target when it opens the lightbox. */}
      {onClick
        ? <button type="button" onClick={handleClick} className="cursor-zoom-in">{img}</button>
        : img}
      {!loaded && (
        <div className="text-center text-gray-500 dark:text-gray-400 text-sm py-2">{t('chat.loadingImage')}</div>
      )}
    </div>
  );
};

const Blockquote: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <blockquote className="border-l-4 border-gray-300 dark:border-gray-600 pl-4 my-3 italic text-gray-600 dark:text-gray-400 bg-gray-50 dark:bg-gray-800 py-2 px-3 rounded-r-lg">
    {children}
  </blockquote>
);

const HorizontalRule: React.FC = () => (
  <hr className="my-6 border-gray-200 dark:border-gray-700" />
);

const List: React.FC<{ children: React.ReactNode; ordered?: boolean }> = ({ children, ordered = false }) => {
  const Component = ordered ? 'ol' : 'ul';
  return (
    <Component className="my-3 pl-6 text-gray-700 dark:text-gray-300">
      {children}
    </Component>
  );
};

const ListItem: React.FC<{ children: React.ReactNode; checked?: boolean }> = ({ children, checked }) => {
  const { t } = useTranslation();
  return (
  <li className={`my-1 ${checked !== undefined ? 'flex items-center gap-2' : ''}`}>
    {checked !== undefined && (
      <input
        type="checkbox"
        checked={checked}
        readOnly
        // The box only mirrors the markdown task state - without a name the
        // read-only checkbox fails the axe "label" check (WCAG 3.3.2/4.1.2).
        aria-label={checked ? t('a11y.taskDone') : t('a11y.taskOpen')}
        className="rounded border-gray-300 dark:border-gray-600 text-blue-600 dark:text-blue-400 focus:ring-blue-500 dark:focus:ring-blue-400"
      />
    )}
    {children}
  </li>
  );
};

// Code block with copy button
interface CodeBlockProps {
  language?: string;
  value: string;
  maxHeight?: string | number;
}

const CodeBlock: React.FC<CodeBlockProps> = ({ language, value, maxHeight }) => {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  // Syntax highlighting needs a JS theme object, so the dark mode state
  // comes from the hook instead of a CSS class
  const isDark = useDarkMode();

  const handleCopy = useCallback(() => {
    if (typeof navigator === 'undefined') {return;}

    navigator.clipboard.writeText(value).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }).catch((err) => {
      logError('Failed to copy code:', err);
    });
  }, [value]);

  // Detect language from className or use default
  const detectedLanguage = useMemo(() => {
    if (language) {
      const lang = language.toLowerCase();
      if (SUPPORTED_LANGUAGES.includes(lang)) {
        return lang;
      }
      // Try to match without extension
      const baseLang = lang.split('-')[0];
      if (SUPPORTED_LANGUAGES.includes(baseLang)) {
        return baseLang;
      }
    }
    return 'text';
  }, [language]);

  const theme = isDark ? DARK_THEME : LIGHT_THEME;

  return (
    <div className="my-4 relative">
      <div className="flex items-center justify-between mb-2">
        <span className="text-sm font-mono text-gray-500 dark:text-gray-400">
          {detectedLanguage}
        </span>
        <button
          onClick={handleCopy}
          className="flex items-center gap-1 px-2 py-1 text-xs rounded bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700 transition-colors"
          title={t('chat.copyCode')}
        >
          <span className="text-sm" aria-hidden="true">📋</span>
          {copied ? t('chat.copied') : t('chat.copy')}
        </button>
      </div>
      <div
        className="overflow-auto rounded-lg shadow-sm"
        style={{ maxHeight: maxHeight ?? '400px' }}
      >
        {/* 'text'/'plaintext' are no real Prism grammars — markup renders
            them as unstyled plain text, which is exactly what we want. */}
        <Highlight
          theme={theme}
          code={value}
          language={
            detectedLanguage === 'text' || detectedLanguage === 'plaintext'
              ? 'markup'
              : detectedLanguage
          }
        >
          {({ className, style, tokens, getLineProps, getTokenProps }) => (
            <pre
              className={className}
              style={{
                ...style,
                margin: 0,
                padding: '1rem',
                fontSize: '0.875rem',
                lineHeight: '1.5',
                borderRadius: '0.5rem',
              }}
            >
              {tokens.map((line, i) => (
                <div key={i} {...getLineProps({ line })}>
                  {line.map((token, key) => (
                    <span key={key} {...getTokenProps({ token })} />
                  ))}
                </div>
              ))}
            </pre>
          )}
        </Highlight>
      </div>
    </div>
  );
};

// Inline code
const InlineCode: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <code className="px-2 py-1 bg-gray-100 dark:bg-gray-800 text-red-700 dark:text-red-400 rounded font-mono text-sm">
    {children}
  </code>
);

// Main MarkdownRenderer component
const MarkdownRenderer: React.FC<MarkdownRendererProps> = ({
  content,
  className = '',
  onLinkClick,
  onImageClick,
  maxCodeBlockHeight,
}) => {
  const { t } = useTranslation();
  if (!content || content.trim().length === 0) {
    return <p className="text-gray-500 dark:text-gray-400 italic">{t('chat.noContent')}</p>;
  }

  return (
    <div className={`markdown-content ${className}`}>
      {/* We'll use a simple approach: parse markdown manually for basic formatting */}
      <MarkdownContent
        content={content}
        onLinkClick={onLinkClick}
        onImageClick={onImageClick}
        maxCodeBlockHeight={maxCodeBlockHeight}
      />
    </div>
  );
};

/**
 * Split content into blocks on blank lines. Fenced code blocks are kept
 * intact: their content may contain blank lines, which must not cut the
 * block in half (the code would otherwise render as broken paragraphs).
 */
export const splitBlocks = (content: string): string[] => {
  const blocks: string[] = [];
  let current: string[] = [];
  let fence: string | null = null;

  const flush = (): void => {
    const text = current.join('\n');
    if (text.trim()) {
      blocks.push(text);
    }
    current = [];
  };

  for (const line of content.split('\n')) {
    const fenceMatch = line.match(/^\s{0,3}(`{3,}|~{3,})/);
    if (fenceMatch) {
      if (fence === null) {
        fence = fenceMatch[1];
      } else if (fenceMatch[1].startsWith(fence)) {
        fence = null;
      }
      current.push(line);
    } else if (fence === null && line.trim() === '') {
      flush();
    } else {
      current.push(line);
    }
  }
  flush();

  return blocks;
};

// Internal component to render markdown content
interface MarkdownContentProps {
  content: string;
  onLinkClick?: (url: string) => void;
  onImageClick?: (src: string) => void;
  maxCodeBlockHeight?: string | number;
}

interface ParsedListItem {
  text: string;
  checked?: boolean;
}

/**
 * Parses a block into list items. The list type (ordered vs unordered) is
 * determined by the first line; every following line with the same marker
 * becomes another item. Non-marker lines are treated as lazy continuations
 * of the previous item. Returns null when the block is not a list.
 */
export const parseListBlock = (block: string): { ordered: boolean; items: ParsedListItem[] } | null => {
  const lines = block.split('\n');
  const first = lines[0].match(/^\s*([-*+]|\d+\.)\s+/);
  if (!first) {
    return null;
  }
  const ordered = /^\d+\.$/.test(first[1]);
  const itemRegex = ordered ? /^\s*\d+\.\s+(.*)$/ : /^\s*[-*+]\s+(.*)$/;
  const taskRegex = ordered
    ? /^\s*\d+\.\s+\[([ xX])\]\s+(.*)$/
    : /^\s*[-*+]\s+\[([ xX])\]\s+(.*)$/;
  const items: ParsedListItem[] = [];
  for (const line of lines) {
    const task = line.match(taskRegex);
    if (task) {
      items.push({ text: task[2], checked: task[1].toLowerCase() === 'x' });
      continue;
    }
    const item = line.match(itemRegex);
    if (item) {
      items.push({ text: item[1] });
      continue;
    }
    if (!line.trim()) {
      continue;
    }
    if (items.length > 0) {
      // Lazy continuation of the previous item
      items[items.length - 1].text += `\n${line.trim()}`;
    } else {
      return null;
    }
  }
  return items.length > 0 ? { ordered, items } : null;
};

const MarkdownContent: React.FC<MarkdownContentProps> = ({
  content,
  onLinkClick,
  onImageClick,
  maxCodeBlockHeight,
}) => {
  // Split content by double newlines to get paragraphs/blocks. Memoized:
  // the streaming bubble re-renders on EVERY chunk, and re-splitting the
  // whole (growing) text each time is quadratic work over the response.
  const blocks = useMemo(() => splitBlocks(content), [content]);

  return (
    <>
      {blocks.map((block, index) => {
        // Skip empty blocks
        if (!block.trim()) {
          return <br key={index} />;
        }

        // Check for headers. The heading text goes through InlineMarkdown so
        // **bold**, links, `code` etc. inside a heading render as formatting
        // instead of literal markers.
        if (block.startsWith('###### ')) {
          return <Heading6 key={index}><InlineMarkdown content={block.substring(7)} onLinkClick={onLinkClick} /></Heading6>;
        }
        if (block.startsWith('##### ')) {
          return <Heading5 key={index}><InlineMarkdown content={block.substring(6)} onLinkClick={onLinkClick} /></Heading5>;
        }
        if (block.startsWith('#### ')) {
          return <Heading4 key={index}><InlineMarkdown content={block.substring(5)} onLinkClick={onLinkClick} /></Heading4>;
        }
        if (block.startsWith('### ')) {
          return <Heading3 key={index}><InlineMarkdown content={block.substring(4)} onLinkClick={onLinkClick} /></Heading3>;
        }
        if (block.startsWith('## ')) {
          return <Heading2 key={index}><InlineMarkdown content={block.substring(3)} onLinkClick={onLinkClick} /></Heading2>;
        }
        if (block.startsWith('# ')) {
          return <Heading1 key={index}><InlineMarkdown content={block.substring(2)} onLinkClick={onLinkClick} /></Heading1>;
        }

        // Check for display math ($$...$$)
        const displayMathMatch = block.match(/^\$\$([\s\S]*?)\$\$$/);
        if (displayMathMatch) {
          return <MathBlock key={index} tex={displayMathMatch[1].trim()} />;
        }
        // Check for horizontal rule
        if (/^[-*_]{3,}$/.test(block.trim())) {
          return <HorizontalRule key={index} />;
        }

        // Check for blockquote - strip the "> " prefix from EVERY line:
        // multi-line quotes keep the marker on each line, and removing it
        // only from the first would render the rest as literal ">" text.
        if (block.startsWith('> ') || block === '>') {
          const quoteContent = block
            .split('\n')
            .map((line) => line.replace(/^>\s?/, ''))
            .join('\n');
          return (
            <Blockquote key={index}>
              <MarkdownContent
                content={quoteContent}
                onLinkClick={onLinkClick}
                onImageClick={onImageClick}
                maxCodeBlockHeight={maxCodeBlockHeight}
              />
            </Blockquote>
          );
        }

        // Check for code blocks (```language or ~~~language). The closing
        // fence may be LONGER than the opening one (CommonMark allows it,
        // and splitBlocks above treats it as one block) - a backreference
        // (\1) would require exact equality and drop such blocks into the
        // paragraph path with visible backticks.
        const codeBlockMatch = block.match(/^(`{3,}|~{3,})([^\n]*)\n?([\s\S]*?)\n?(`{3,}|~{3,})$/);
        if (codeBlockMatch) {
          const [, opening, language, code, closing] = codeBlockMatch;
          if (closing.startsWith(opening)) {
            return (
              <CodeBlock
                key={index}
                language={language || 'text'}
                value={code}
                maxHeight={maxCodeBlockHeight}
              />
            );
          }
        }

        // Check for lists (unordered, ordered, task). The block is parsed
        // line by line so multi-line lists render as one list with several
        // items instead of a single broken item.
        const list = parseListBlock(block);
        if (list) {
          return (
            <List key={index} ordered={list.ordered}>
              {list.items.map((item, itemIndex) => (
                <ListItem key={itemIndex} checked={item.checked}>
                  <MarkdownContent
                    content={item.text}
                    onLinkClick={onLinkClick}
                    onImageClick={onImageClick}
                    maxCodeBlockHeight={maxCodeBlockHeight}
                  />
                </ListItem>
              ))}
            </List>
          );
        }

        // Check for image
        const imageMatch = block.match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
        if (imageMatch) {
          return <Image key={index} src={imageMatch[2]} alt={imageMatch[1]} onClick={onImageClick} />;
        }

        // Check for link
        const linkMatch = block.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
        if (linkMatch) {
          return (
            <Paragraph key={index}>
              <Link href={linkMatch[2]} onClick={onLinkClick}>
                {linkMatch[1]}
              </Link>
            </Paragraph>
          );
        }

        // Default: render as paragraph with inline formatting
        return (
          <Paragraph key={index}>
            <InlineMarkdown
              content={block}
              onLinkClick={onLinkClick}
            />
          </Paragraph>
        );
      })}
    </>
  );
};

// Component for inline markdown formatting
interface InlineMarkdownProps {
  content: string;
  onLinkClick?: (url: string) => void;
}

const InlineMarkdown: React.FC<InlineMarkdownProps> = ({ content, onLinkClick }) => {
  // Extract inline code spans FIRST: their content must never be touched
  // by the other rules (otherwise `some_var_name` gets italicized inside
  // the code and the backticks are rendered literally). The spans are
  // parked behind placeholder tokens and restored at the very end.
  const codeSpans: string[] = [];
  const withPlaceholders = content.replace(/`([^`]+)`/g, (_: string, code: string) => {
    codeSpans.push(code);
    return `\u0000${codeSpans.length - 1}\u0000`;
  });

  // Every pass runs over a list of segments: rendered nodes pass through
  // untouched, plain strings get the pattern applied. Processing one single
  // string per pass instead would finalize the text BEFORE each match of an
  // earlier pass - later passes never saw it, so mixed formatting in one
  // paragraph ("*em* before **bold**", links before bold) kept its literal
  // markers.
  let segments: React.ReactNode[] = [withPlaceholders];

  // Process bold (**text**)
  segments = runInlinePass(segments, /\*\*(.*?)\*\*/g, (text) => (
    <Strong>{text}</Strong>
  ));

  // Process italic (*text* or _text_). The underscore variant requires
  // whitespace/punctuation boundaries so snake_case words stay intact.
  // Group 1 captures the character before the marker (so `**` is not
  // matched as italic); it is re-emitted as plain text by runInlinePass.
  segments = runInlinePass(segments, /(^|[^*])\*([^*]+)\*|(^|[\s(])_([^_]+)_(?=$|[\s).,;:!?])/g, (text) => (
    <Emphasis>{text}</Emphasis>
  ), [2, 4], [1, 3]);

  // Process strikethrough (~~text~~)
  segments = runInlinePass(segments, /~~(.*?)~~/g, (text) => (
    <Strikethrough>{text}</Strikethrough>
  ));

  // Process inline math ($...$ or \(...\))
  segments = runMathPass(segments);

  // Process links. The replacer receives the extracted label as `text`,
  // then ALL capture groups - for this pattern group 2 is the URL. (The
  // old call passed the label again as the second argument, so the URL
  // never reached the anchor and inline links rendered without href.)
  segments = runInlinePass(segments, /\[([^\]]+)\]\(([^)]+)\)/g, (text, _label, link) => (
    <Link href={link} onClick={onLinkClick}>
      {text}
    </Link>
  ));

  // Restore the extracted code spans in their placeholders. This is also
  // where every element gets its key: the nodes come out of several
  // passes, so only this loop sees the final flat list and can assign
  // unique keys. The restore recurses INTO rendered elements: a formatting
  // pass can carry a placeholder inside its children (e.g. "**fett `code`
  // mehr**" -> <Strong> with the raw NUL token as child), and a
  // top-level-only loop would render that token literally.
  const keyCounter = { n: 0 };
  const restored: React.ReactNode[] = [];
  let restoreKey = 0;
  for (const part of segments) {
    for (const piece of restorePlaceholders(part, codeSpans, keyCounter)) {
      restored.push(React.isValidElement(piece) ? React.cloneElement(piece, { key: `n${restoreKey++}` }) : piece);
    }
  }

  return <>{restored}</>;
};

// Replace NUL-delimited placeholders with the extracted code spans,
// recursing into element children so placeholders inside
// <Strong>/<Link>/... are restored too. Returns a flat list of nodes.
function restorePlaceholders(
  node: React.ReactNode,
  codeSpans: string[],
  keyRef: { n: number }
): React.ReactNode[] {
  if (typeof node === 'string') {
    // The NUL character cannot appear in message text - that is exactly
    // why it is used as the placeholder sentinel for extracted code spans.
    // eslint-disable-next-line no-control-regex
    const pieces = node.split(/\u0000(\d+)\u0000/);
    if (pieces.length === 1) {
      return pieces[0] ? [node] : [];
    }
    const out: React.ReactNode[] = [];
    for (let i = 0; i < pieces.length; i++) {
      if (i % 2 === 0) {
        if (pieces[i]) {
          out.push(pieces[i]);
        }
      } else {
        out.push(
          <InlineCode key={`code-${keyRef.n++}`}>{codeSpans[Number(pieces[i])]}</InlineCode>
        );
      }
    }
    return out;
  }
  if (React.isValidElement(node)) {
    const props = node.props as { children?: React.ReactNode };
    if (props.children === undefined || props.children === null) {
      return [node];
    }
    const childList = Array.isArray(props.children) ? props.children : [props.children];
    const restoredChildren = childList.flatMap((child) => restorePlaceholders(child, codeSpans, keyRef));
    return [React.cloneElement(node, undefined, restoredChildren)];
  }
  return [node];
}

// One inline-formatting pass over a segment list. The regex is applied to
// every plain-string segment; already-rendered nodes pass through
// untouched. Patterns with a prefix group (e.g. italic) consume a leading
// character to anchor the match; it is re-emitted as plain text so nothing
// is lost.
function runInlinePass(
  segments: React.ReactNode[],
  regex: RegExp,
  replacer: (text: string, ...args: string[]) => React.ReactNode,
  contentGroups: number[] = [1, 2, 3],
  prefixGroup?: number | number[]
): React.ReactNode[] {
  const prefixGroups = prefixGroup === undefined ? [] : Array.isArray(prefixGroup) ? prefixGroup : [prefixGroup];
  const out: React.ReactNode[] = [];

  for (const segment of segments) {
    if (typeof segment !== 'string') {
      out.push(segment);
      continue;
    }
    regex.lastIndex = 0;
    let match: RegExpExecArray | null;
    let lastIndex = 0;
    while ((match = regex.exec(segment)) !== null) {
      // Add text before the match
      if (match.index > lastIndex) {
        out.push(segment.substring(lastIndex, match.index));
      }

      for (const group of prefixGroups) {
        if (match[group]) {
          out.push(match[group]);
        }
      }

      // Add the formatted text. Elements are keyed centrally in the
      // restore loop below - a per-pass counter would collide across
      // passes (the same index is reached in every pass).
      const text = contentGroups.map((g) => match?.[g] ?? '').find(Boolean) ?? '';
      out.push(replacer(text, ...match.slice(1)));

      lastIndex = match.index + match[0].length;
      regex.lastIndex = lastIndex;
    }
    out.push(segment.substring(lastIndex));
  }
  return out;
}

// Inline math pass over a segment list (see runInlinePass)
function runMathPass(segments: React.ReactNode[]): React.ReactNode[] {
  const regex = /(^|[^\w$\\])\$([^$\n]+?)\$(?=$|[^\w$\\])|\\\(([\s\S]*?)\\\)/g;
  const out: React.ReactNode[] = [];
  for (const segment of segments) {
    if (typeof segment !== 'string') {
      out.push(segment);
      continue;
    }
    regex.lastIndex = 0;
    let lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(segment)) !== null) {
      const leading = match[1] ?? '';
      const mathStart = match.index + leading.length;
      if (mathStart > lastIndex) {
        out.push(segment.substring(lastIndex, mathStart));
      }
      const tex = (match[2] ?? match[3] ?? '').trim();
      out.push(<MathInline tex={tex} />);
      lastIndex = match.index + match[0].length;
    }
    out.push(segment.substring(lastIndex));
  }
  return out;
}

export default React.memo(MarkdownRenderer);
