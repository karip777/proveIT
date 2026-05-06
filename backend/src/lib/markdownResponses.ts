import type { Response } from 'express';

export function sendMarkdown(res: Response, markdown: string): void {
  res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
  res.send(markdown);
}

export function escapeMarkdown(value: string): string {
  return value.replace(/[\\`*_{}[\]()#+\-.!|>]/g, '\\$&');
}

export function markdownLink(label: string, url: string): string {
  return `[${escapeMarkdown(label)}](${url})`;
}
