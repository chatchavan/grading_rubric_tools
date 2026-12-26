// List-editing commands, copied from the Notes panel of discussion-exam-processor
// (src/renderer/src/notes/commands.ts). Left out: headings, timestamps and transcript links, which a rubric has no use for.
// No DOM; tested in rubricTextEditor.test.ts.

import { type ChangeSpec, type EditorState, type StateCommand } from '@codemirror/state'

const LIST_RE = /^([ \t]*)([-*+]|\d+[.)])[ \t]/

/** Indent width in columns (tab = 4). */
export function indentCols(text: string): number {
  let w = 0
  for (const c of /^[ \t]*/.exec(text)![0]) w += c === '\t' ? 4 : 1
  return w
}

const blank = (s: string): boolean => !s.trim()

/** Last line number (1-based) of the list item on line `n`: its children are the following lines indented deeper. */
export function itemEndLine(state: EditorState, n: number): number {
  const ind = indentCols(state.doc.line(n).text)
  let end = n
  for (let k = n + 1; k <= state.doc.lines; k++) {
    const t = state.doc.line(k).text
    if (blank(t)) break
    if (indentCols(t) <= ind) break
    end = k
  }
  return end
}

/** Ctrl+1 / Ctrl+2: move only the cursor's line (not its children) up or down; the column is kept. */
export const moveLineOnly = (dir: -1 | 1): StateCommand => ({ state, dispatch }) => {
  const head = state.selection.main.head
  const line = state.doc.lineAt(head)
  const n = line.number + dir
  if (n < 1 || n > state.doc.lines) return true
  const other = state.doc.line(n)
  const col = head - line.from
  const [a, z] = dir < 0 ? [other, line] : [line, other]
  const insert = dir < 0 ? `${line.text}\n${other.text}` : `${other.text}\n${line.text}`
  const anchor = (dir < 0 ? a.from : a.from + other.text.length + 1) + col
  dispatch(state.update({ changes: { from: a.from, to: z.to, insert }, selection: { anchor }, scrollIntoView: true, userEvent: 'move.line' }))
  return true
}

/** Ctrl+D / Cmd+D: delete the cursor's line(s); the cursor keeps its column on the line that moves up. */
export const deleteLines: StateCommand = ({ state, dispatch }) => {
  const r = state.selection.main
  const first = state.doc.lineAt(r.from), last = state.doc.lineAt(r.to)
  const col = r.head - state.doc.lineAt(r.head).from
  let from = first.from, to = last.to
  if (last.number < state.doc.lines) to += 1
  else if (first.number > 1) from -= 1
  const tr = state.update({ changes: { from, to }, userEvent: 'delete.line', scrollIntoView: true })
  const pos = Math.min(tr.newDoc.length, tr.changes.mapPos(from, 1))
  const nl = tr.newDoc.lineAt(pos)
  dispatch(state.update({ changes: { from, to }, selection: { anchor: Math.min(nl.to, nl.from + col) }, userEvent: 'delete.line', scrollIntoView: true }))
  return true
}

/**
 * Enter on `- + text`, `- - text` or `- 1. text`: Markdown reads those as a list within a list and would
 * continue the inner one; here the next line is a normal bullet of the same level. On an empty item the
 * marker goes first. Returns false for every other line (the Markdown Enter then runs).
 */
export const newPlainBullet: StateCommand = ({ state, dispatch }) => {
  const r = state.selection.main
  if (!r.empty || state.selection.ranges.length > 1) return false
  const line = state.doc.lineAt(r.head)
  const m = /^([ \t]*- )(?:[+-]|\d+[.)])(?:[ \t]+|$)/.exec(line.text)
  const col = r.head - line.from
  if (!m || col < m[0].length) return false
  if (blank(line.text.slice(m[0].length))) {
    const at = line.from + m[1]!.length
    dispatch(state.update({ changes: { from: at, to: line.to }, selection: { anchor: at }, scrollIntoView: true, userEvent: 'input' }))
    return true
  }
  const from = line.from + Math.max(m[0].length, line.text.slice(0, col).trimEnd().length)
  const to = r.head + /^[ \t]*/.exec(line.text.slice(col))![0].length
  const insert = `\n${m[1]}`
  dispatch(state.update({ changes: { from, to, insert }, selection: { anchor: from + insert.length }, scrollIntoView: true, userEvent: 'input' }))
  return true
}

/** The part of a line that its wrapped lines are indented by: leading blanks and the list marker ('' = none). */
export function hangPrefix(text: string): string {
  return /^[ \t]*(?:(?:[-*+]|\d+[.)])[ \t]+)?/.exec(text)![0]
}

/** Lines (1-based numbers) touched by the selection; a list item brings its children along. */
function selectedLines(state: EditorState, withChildren: boolean): number[] {
  const set = new Set<number>()
  for (const r of state.selection.ranges) {
    const a = state.doc.lineAt(r.from).number
    let z = state.doc.lineAt(r.to).number
    if (r.to > r.from && state.doc.lineAt(r.to).from === r.to && z > a) z-- // selection ends at a line start
    for (let n = a; n <= z; n++) {
      set.add(n)
      if (withChildren && LIST_RE.test(state.doc.line(n).text)) for (let k = n + 1; k <= itemEndLine(state, n); k++) set.add(k)
    }
  }
  return [...set].sort((x, y) => x - y)
}

/**
 * Tab / Shift-Tab, Obsidian-style: on a list item (or a selection), change the level of the item and
 * its children by one tab; on plain text without a selection, Tab inserts a tab.
 */
export const indentList = (dir: 1 | -1): StateCommand => ({ state, dispatch }) => {
  const r = state.selection.main
  const onList = LIST_RE.test(state.doc.lineAt(r.head).text)
  if (dir > 0 && !onList && state.selection.ranges.every((x) => x.empty)) {
    dispatch(state.update(state.replaceSelection('\t'), { userEvent: 'input' }))
    return true
  }
  const changes: ChangeSpec[] = []
  for (const n of selectedLines(state, true)) {
    const line = state.doc.line(n)
    if (dir > 0) {
      if (!blank(line.text)) changes.push({ from: line.from, insert: '\t' })
    } else {
      const m = /^(\t| {1,4})/.exec(line.text)
      if (m) changes.push({ from: line.from, to: line.from + m[1]!.length })
    }
  }
  if (!changes.length) return true
  dispatch(state.update({ changes, userEvent: dir > 0 ? 'input.indent' : 'delete.dedent' }))
  return true
}
