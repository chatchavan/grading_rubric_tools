// The text editor of rubric_editor.html: the CodeMirror 6 setup of the Notes panel in discussion-exam-processor
// (src/renderer/src/notes/notesEditor.ts) without its transcript, tag and student features.
// `npm run build` bundles it into ../js/rubric-text-editor.js, a classic script (global `RubricTextEditor`)
// because ES modules do not load when the page is opened by double-click (file://).

import { EditorState, Prec, RangeSetBuilder, StateEffect, Transaction, type Extension } from '@codemirror/state'
import {
  Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate, drawSelection, dropCursor,
  highlightActiveLine, keymap, placeholder, rectangularSelection,
} from '@codemirror/view'
import { defaultKeymap, history, historyKeymap, isolateHistory } from '@codemirror/commands'
import { markdown } from '@codemirror/lang-markdown'
import { HighlightStyle, defaultHighlightStyle, indentUnit, syntaxHighlighting } from '@codemirror/language'
import { search, searchKeymap } from '@codemirror/search'
import { tags as t } from '@lezer/highlight'
import { deleteLines, hangPrefix, indentList, moveLineOnly, newPlainBullet } from './commands.ts'
import { inlineExtensions, renderInline } from './inlineMarkdown.ts'

export { renderInline }

// ---- hanging indent: wrapped lines start under the text after the bullet ----

/** Dispatched once the editor is in the page, when its font can be measured. */
const fontReady = StateEffect.define<(text: string) => number>()

/** Width in px of a line's leading blanks and list marker (a tab goes to the next multiple of 4 spaces). */
function prefixWidth(prefix: string, measure: (text: string) => number): number {
  const tab = measure(' ') * 4
  let w = 0
  for (const part of prefix.match(/\t|[^\t]+/g) ?? []) w = part === '\t' ? (Math.floor(w / tab + 0.01) + 1) * tab : w + measure(part)
  return w
}

function hangingIndent(): Extension {
  // leading tabs in a box of their own: the negative text-indent would shift their stops otherwise
  const indentMark = Decoration.mark({ class: 'cm-indent' })
  let measure: ((text: string) => number) | null = null
  const build = (view: EditorView): DecorationSet => {
    const b = new RangeSetBuilder<Decoration>()
    if (!measure) return b.finish()
    for (const { from, to } of view.visibleRanges) {
      for (let pos = from; pos <= to;) {
        const line = view.state.doc.lineAt(pos)
        const prefix = hangPrefix(line.text)
        if (prefix) b.add(line.from, line.from, Decoration.line({ class: 'cm-hang', attributes: { style: `--hang: ${prefixWidth(prefix, measure).toFixed(2)}px` } }))
        const tabs = /^[ \t]*\t[ \t]*/.exec(line.text)?.[0].length ?? 0
        if (tabs) b.add(line.from, line.from + tabs, indentMark)
        pos = line.to + 1
      }
    }
    return b.finish()
  }
  return ViewPlugin.fromClass(class {
    decorations: DecorationSet
    constructor(view: EditorView) { this.decorations = build(view) }
    update(u: ViewUpdate): void {
      let ready = false
      for (const tr of u.transactions) for (const e of tr.effects) if (e.is(fontReady)) { measure = e.value; ready = true }
      if (ready || u.docChanged || u.viewportChanged) this.decorations = build(u.view)
    }
  }, { decorations: (v) => v.decorations })
}

const highlight = HighlightStyle.define([
  { tag: t.strong, fontWeight: '600' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: t.strikethrough, textDecoration: 'line-through' },
  { tag: t.heading, fontWeight: '700' },
  { tag: t.comment, color: 'var(--faint)' },
  { tag: t.processingInstruction, color: 'var(--faint)' },
])

export interface RubricEditorOptions {
  doc?: string
  placeholder?: string
  /** After every edit by the user, undo and redo included; not after setValue. */
  onChange?(): void
}

export interface RubricEditor {
  view: EditorView
  getValue(): string
  /** Replaces the whole text. The user can undo it unless `undoable` is false. */
  setValue(text: string, undoable?: boolean): void
}

export function create(parent: HTMLElement, options: RubricEditorOptions = {}): RubricEditor {
  let settingValue = false
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: options.doc ?? '',
      extensions: [
        history(),
        drawSelection(),
        dropCursor(),
        rectangularSelection(),
        EditorState.allowMultipleSelections.of(true),
        highlightActiveLine(),
        EditorView.lineWrapping,
        EditorView.contentAttributes.of({ 'aria-label': 'Rubric in Markdown' }),
        indentUnit.of('\t'),
        EditorState.tabSize.of(4),
        markdown({ extensions: inlineExtensions }),
        syntaxHighlighting(highlight),
        syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
        hangingIndent(),
        search({ top: true }),
        placeholder(options.placeholder ?? ''),
        Prec.highest(keymap.of([
          { key: 'Ctrl-1', run: moveLineOnly(-1), preventDefault: true },
          { key: 'Ctrl-2', run: moveLineOnly(1), preventDefault: true },
          { key: 'Ctrl-d', run: deleteLines, preventDefault: true },
          { key: 'Cmd-d', run: deleteLines, preventDefault: true },
          { key: 'Enter', run: newPlainBullet },
        ])),
        keymap.of([
          { key: 'Tab', run: indentList(1), shift: indentList(-1), preventDefault: true },
          ...searchKeymap, ...defaultKeymap, ...historyKeymap,
        ]),
        EditorView.updateListener.of((u) => { if (u.docChanged && !settingValue) options.onChange?.() }),
      ],
    }),
  })
  const ctx = document.createElement('canvas').getContext('2d')!
  ctx.font = getComputedStyle(view.contentDOM).font
  view.dispatch({ effects: fontReady.of((text) => ctx.measureText(text).width) })

  return {
    view,
    getValue: () => view.state.doc.toString(),
    setValue(text, undoable = true) {
      settingValue = true
      try {
        view.dispatch({
          changes: { from: 0, to: view.state.doc.length, insert: text },
          selection: { anchor: 0 },
          annotations: [Transaction.addToHistory.of(undoable), isolateHistory.of('full')], // an undo step of its own
        })
      } finally {
        settingValue = false
      }
    },
  }
}
