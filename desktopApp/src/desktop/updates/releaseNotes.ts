import MarkdownIt from 'markdown-it';

const markdown = new MarkdownIt({ html: false }).disable('image');
markdown.validateLink = (url) => /^https?:\/\//i.test(url);

export function renderReleaseNotes(body: string) {
  return markdown.render(body.replace(/^\s*<!--\s*release-prepared:[^>]*-->\s*/i, ''));
}
