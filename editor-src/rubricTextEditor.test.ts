import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EditorSelection, EditorState, type StateCommand } from '@codemirror/state'
import { deleteLines, indentList, moveLineOnly, newPlainBullet } from './commands.ts'
import { renderInline } from './inlineMarkdown.ts'

/** Runs a command on `doc` with the cursor at `|`. */
function run(cmd: StateCommand, doc: string): string {
  const at = doc.indexOf('|')
  let state = EditorState.create({ doc: doc.replace('|', ''), selection: EditorSelection.cursor(at) })
  cmd({ state, dispatch: (tr) => { state = tr.state } })
  const d = state.doc.toString(), h = state.selection.main.head
  return d.slice(0, h) + '|' + d.slice(h)
}

test('list commands', () => {
  assert.equal(run(indentList(1), '- a|\n\t- b\n- c'), '\t- a|\n\t\t- b\n- c')
  assert.equal(run(indentList(-1), '- a\n\t- b|'), '- a\n- b|')
  assert.equal(run(moveLineOnly(-1), '- a\n\t- b|x\n- c'), '\t- b|x\n- a\n- c')
  assert.equal(run(deleteLines, '- one\n- tw|o\n- three'), '- one\n- th|ree')
  assert.equal(run(newPlainBullet, '- 1. a|'), '- 1. a\n- |')
})

test('inline Markdown', () => {
  const cases: Array<[string, string]> = [
    ['**bold text** and *it* / _it_', '<strong>bold text</strong> and <em>it</em> / <em>it</em>'],
    ['***both*** `a*b*` ~~old~~', '<em><strong>both</strong></em> <code>a*b*</code> <s>old</s>'],
    ['**a *b* c**', '<strong>a <em>b</em> c</strong>'],
    ['snake_case_name, 2 * 3 * 4, **open', 'snake_case_name, 2 * 3 * 4, **open'],
    ['\\*plain\\* [x] <b>&', '*plain* [x] &lt;b&gt;&amp;'],
    ['**<img src=x onerror=alert(1)>**', '<strong>&lt;img src=x onerror=alert(1)&gt;</strong>'],
    ['[x](javascript:alert(1))', 'x'],
    ['1. not a list', '1. not a list'],
  ]
  for (const [md, html] of cases) assert.equal(renderInline(md), html)
  assert.match(renderInline('[**a**](https://e.org/?a=1&b="2")'), /^<a href="https:\/\/e\.org\/\?a=1&amp;b=&quot;2&quot;" .*><strong>a<\/strong><\/a>$/)
  assert.match(renderInline('see https://e.org.'), /^see <a href="https:\/\/e\.org" .*>https:\/\/e\.org<\/a>\.$/)
})
