import { describe, expect, it } from 'vitest';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import MarkdownRenderer, { isSafeImageUrl, isSafeUrl } from './MarkdownRenderer';

const renderToHtml = (content: string): string => {
  const host = document.createElement('div');
  const root = createRoot(host);
  flushSync(() => {
    root.render(React.createElement(MarkdownRenderer, { content }));
  });
  return host.innerHTML;
};

describe('MarkdownRenderer rendering', () => {
  it('parses bold text', () => {
    const html = renderToHtml('Vor **fett** und **nach** normal.');
    expect(html).toContain('<strong');
    expect(html).toContain('>fett<');
    expect(html).toContain('>nach<');
    expect(html).not.toContain('**');
  });

  it('parses the numbered-list-with-bold scenario from the bug report', () => {
    const content = [
      '**4. Soziale und kulturelle Faktoren:**',
      '- **Kulturelle Drucke:** In einigen kulturellen Kontexten können religiöse Normen und Erwartungen zu großen Druck auf Individuen wirken.',
    ].join('\n');
    const html = renderToHtml(content);
    expect(html).toContain('<strong');
    expect(html).toContain('>4. Soziale und kulturelle Faktoren:<');
    expect(html).toContain('>Kulturelle Drucke:<');
    expect(html).not.toContain('**');
  });

  it('parses a multi-section answer with bold headers and lists', () => {
    const content = [
      'Hier sind die Faktoren:',
      '',
      '**1. Erster Faktor:** Erklärung.',
      '',
      '4. **Soziale Faktoren:**',
      '- **Druck:** In einigen Kontexten.',
    ].join('\n');
    const html = renderToHtml(content);
    expect(html).toContain('<strong');
    expect(html).toContain('>1. Erster Faktor:<');
    expect(html).toContain('>Soziale Faktoren:<');
    expect(html).toContain('>Druck:<');
    expect(html).not.toContain('**');
  });

  it('does not mangle inline code with underscores', () => {
    const html = renderToHtml('Siehe `some_var_name` im Code.');
    expect(html).toContain('<code');
    expect(html).toContain('some_var_name');
    expect(html).not.toContain('<em');
  });

  it('renders multi-line ordered and unordered lists', () => {
    const html = renderToHtml('1. Erstens\n2. Zweitens\n\n- Punkt a\n- Punkt b');
    expect(html).toContain('<ol');
    expect(html).toContain('<ul');
    expect(html).toContain('>Erstens<');
    expect(html).toContain('>Punkt b<');
  });

  it('renders mixed inline formatting regardless of order', () => {
    // Italic BEFORE bold in the same paragraph: the italic pass must still
    // see the text (it used to be finalized as plain text by the bold pass).
    const html = renderToHtml('Vor *kursiv* und **fett** im selben Absatz.');
    expect(html).toContain('<em');
    expect(html).toContain('>kursiv<');
    expect(html).toContain('<strong');
    expect(html).toContain('>fett<');
    expect(html).not.toContain('*kursiv*');
    expect(html).not.toContain('**');
  });

  it('renders links that appear before bold text', () => {
    const html = renderToHtml('Siehe [Doku](https://example.com) und **Wichtig**.');
    expect(html).toContain('<a ');
    expect(html).toContain('href="https://example.com"');
    expect(html).toContain('>Doku<');
    expect(html).toContain('<strong');
    expect(html).not.toContain('[Doku]');
  });

  it('restores inline code inside bold/italic (no placeholder leak)', () => {
    const html = renderToHtml('Das ist **fett `code` hier** und *kursiv `x`* Ende.');
    expect(html).toContain('<strong');
    expect(html).toContain('<code');
    expect(html).toContain('>code<');
    expect(html).toContain('>x<');
    // The raw NUL placeholder must never reach the DOM
    expect(html.includes('\u0000')).toBe(false);
  });

  it('parses inline formatting inside headings', () => {
    const html = renderToHtml('# Titel **fett** und `code`');
    // Markdown h1 renders as <h2> (the chat title is the page's only <h1>)
    expect(html).toContain('<h2');
    expect(html).not.toContain('<h1');
    expect(html).toContain('<strong');
    expect(html).toContain('>fett<');
    expect(html).toContain('<code');
    expect(html).not.toContain('**');
  });

  it('drops script-scheme and backslash-protocol-relative link URLs', () => {
    // Concatenated so the eslint no-script-url rule does not flag the literal.
    const htmlJs = renderToHtml(`[klick](${'javascript'}:alert(1))`);
    expect(htmlJs).not.toContain('href=');
    const htmlBs = renderToHtml('[klick](/\\evil.example)');
    expect(htmlBs).not.toContain('evil.example');
  });
});

describe('isSafeUrl / isSafeImageUrl', () => {
  it('allows http(s), mailto, root-relative and fragment URLs', () => {
    expect(isSafeUrl('https://example.com/x')).toBe(true);
    expect(isSafeUrl('http://example.com')).toBe(true);
    expect(isSafeUrl('mailto:a@b.c')).toBe(true);
    expect(isSafeUrl('/lokaler/pfad')).toBe(true);
    expect(isSafeUrl('#anker')).toBe(true);
  });

  it('blocks script schemes and protocol-relative URLs incl. backslash variants', () => {
    // Split so the eslint no-script-url rule does not flag the literal.
    expect(isSafeUrl('java' + 'script:alert(1)')).toBe(false);
    expect(isSafeUrl('vbscript:x')).toBe(false);
    expect(isSafeUrl('data:text/html,<script>')).toBe(false);
    expect(isSafeUrl('//evil.example')).toBe(false);
    // Browsers treat '\' like '/' in special schemes: '/\evil.example'
    // resolves to 'https://evil.example/' - must not pass.
    expect(isSafeUrl('/\\evil.example')).toBe(false);
    expect(isSafeUrl('\\\\evil.example')).toBe(false);
  });

  it('image URLs: same-origin and data/blob only, no backslash bypass', () => {
    expect(isSafeImageUrl('/bild.png')).toBe(true);
    expect(isSafeImageUrl('data:image/png;base64,AAAA')).toBe(true);
    expect(isSafeImageUrl('blob:https://x/1')).toBe(true);
    expect(isSafeImageUrl('https://evil.example/pixel.png')).toBe(false);
    expect(isSafeImageUrl('//evil.example/pixel.png')).toBe(false);
    expect(isSafeImageUrl('/\\evil.example/pixel.png')).toBe(false);
  });
});
