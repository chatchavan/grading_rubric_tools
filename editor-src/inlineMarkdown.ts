// Inline Markdown (bold, italic, code, strikethrough, links) → HTML, for the preview.
// Uses the parser of the text editor, so both panes agree on what is formatted.

import { Autolink, Strikethrough, parser as commonmark, type Element } from '@lezer/markdown'

export const inlineExtensions = [Strikethrough, Autolink]
const parser = commonmark.configure(inlineExtensions)

const TAGS: Record<string, string> = { StrongEmphasis: 'strong', Emphasis: 'em', Strikethrough: 's', InlineCode: 'code' }
const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
const escapeHtml = (s: string): string => s.replace(/[&<>"']/g, (c) => ESCAPES[c]!)

// `children` exists on every Element but is not in the published types
const childrenOf = (e: Element): Element[] => (e as unknown as { children?: Element[] }).children ?? []
const nameOf = (e: Element): string => parser.nodeSet.types[e.type]!.name

/** Renders one line of text. All text is escaped; HTML in the source is shown as typed. */
export function renderInline(text: string): string {
  const range = (from: number, to: number, elements: Element[]): string => {
    let html = ''
    let pos = from
    for (const e of elements) {
      if (e.from < pos || e.to > to) continue
      html += escapeHtml(text.slice(pos, e.from)) + element(e)
      pos = e.to
    }
    return html + escapeHtml(text.slice(pos, to))
  }
  const link = (url: string, label: string): string => {
    const href = /^www\./i.test(url) ? `https://${url}` : /^[^\s:/]+@[^\s:/]+$/.test(url) ? `mailto:${url}` : url
    // only web and mail links: a rubric file must not be able to run script
    if (!/^(https?:|mailto:)/i.test(href)) return label
    return `<a href="${escapeHtml(href)}" target="_blank" rel="noopener" onclick="event.stopPropagation()">${label}</a>`
  }
  const element = (e: Element): string => {
    const name = nameOf(e)
    const kids = childrenOf(e)
    const source = text.slice(e.from, e.to)
    const tag = TAGS[name]
    if (tag && kids.length >= 2) {
      return `<${tag}>${range(kids[0]!.to, kids[kids.length - 1]!.from, kids.slice(1, -1))}</${tag}>`
    }
    if (name === 'Escape') return escapeHtml(source.slice(1))
    if (name === 'URL') return link(source, escapeHtml(source))
    if (name === 'Autolink' || name === 'Link') {
      const url = kids.find((k) => nameOf(k) === 'URL')
      const marks = kids.filter((k) => nameOf(k) === 'LinkMark')
      if (name === 'Autolink' && url) return element(url)
      if (url && marks.length >= 2) {
        const [open, close] = [marks[0]!.to, marks[1]!.from]
        const target = text.slice(url.from, url.to).replace(/^<(.*)>$/, '$1')
        return link(target, range(open, close, kids.filter((k) => k.from >= open && k.to <= close)))
      }
      return range(e.from, e.to, kids.filter((k) => nameOf(k) !== 'LinkMark')) // `[text]` is not a link
    }
    return escapeHtml(source)
  }
  return range(0, text.length, parser.parseInline(text, 0))
}
