/**
 * インライン HTML の許可判定と、プレビュー装飾への反映を検証する
 * EditorState はヘルパーが都度作り、危険な属性が mark に残らないことを見る
 * @file
 */
import { EditorSelection, EditorState } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { CreateTmsMarkdownSupport } from '../editor/createTmsMarkdown';
import { CollectHtmlDecorationEntries } from './htmlInline';
import { IsAllowedHtmlTagName, ParseHtmlTag, SanitizeClassValue, SanitizeHtmlAttributes, SanitizeStyleValue } from './htmlSanitizer';

/**
 * カーソルを1つ持つ、Markdown 対応済みのテスト用状態を作る
 * @param doc - ドキュメント全文
 * @param cursor - カーソル位置。省略時は文書先頭
 * @returns 指定の文書とカーソル、TMS Markdown 拡張を持つ状態
 */
function CreateState(doc: string, cursor: number = 0): EditorState {
	return EditorState.create({
		// 判定する HTML を含む本文
		doc,
		// 空のキャレット。省略時は文書先頭
		selection: EditorSelection.cursor(cursor),
		// インライン HTML のノードを得る Markdown サポート
		extensions: [CreateTmsMarkdownSupport()]
	});
}

describe('htmlSanitizer', () => {
	it('許可タグのみ allowed になる', () => {
		expect(IsAllowedHtmlTagName('u')).toBe(true);
		expect(IsAllowedHtmlTagName('SPAN')).toBe(true);
		expect(IsAllowedHtmlTagName('script')).toBe(false);
		expect(IsAllowedHtmlTagName('tms-mark-error')).toBe(false);

		expect(ParseHtmlTag('<u>')?.allowed).toBe(true);
		expect(ParseHtmlTag('<script>')?.allowed).toBe(false);
		expect(ParseHtmlTag('<br/>')?.kind).toBe('selfClosing');
		expect(ParseHtmlTag('</span>')?.kind).toBe('close');
	});

	it('許可属性以外と javascript: を除去する', () => {
		// style、class、onclick、javascript: の href を持つ開始タグ
		const PARSED = ParseHtmlTag('<span style="color:red; expression(alert(1))" class="ok bad!" onclick="x" href="javascript:alert(1)">');
		expect(PARSED).not.toBeNull();
		// 危険な記述と未知の属性を落とした結果。style と class だけ残る
		const SANITIZED = SanitizeHtmlAttributes(PARSED!.attributes);
		expect(SANITIZED.style).toBe('color:red');
		expect(SANITIZED.className).toBe('ok');
		expect(Object.keys(PARSED!.attributes)).toEqual(expect.arrayContaining(['style', 'class', 'onclick', 'href']));
	});

	it('sanitizeStyleValue は危険な記述を落とす', () => {
		expect(SanitizeStyleValue('color: red; background: url(javascript:alert(1))')).toBe('color: red');
		expect(SanitizeStyleValue('behavior: url(x); font-weight: bold')).toBe('font-weight: bold');
		expect(SanitizeStyleValue('color: expression(alert(1))')).toBe('');
	});

	it('sanitizeClassValue は安全なトークンのみ残す', () => {
		expect(SanitizeClassValue('foo bar')).toBe('foo bar');
		expect(SanitizeClassValue('foo"onclick=x')).toBe('');
		expect(SanitizeClassValue('a-b_c')).toBe('a-b_c');
	});
});

describe('htmlInline', () => {
	it('許可タグのマークアップを隠し、内容に mark を付ける', () => {
		// 許可タグ u。カーソルは別の行に置き、プレビュー側を装飾する
		const DOC     = 'hello <u>world</u> end\n\ncursor';
		// カーソルは最終行。対象の u はソース行にしない
		const STATE   = CreateState(DOC, DOC.length - 1);
		// 隠すタグと、内容へ付ける mark
		const ENTRIES = CollectHtmlDecorationEntries(STATE);

		expect(ENTRIES.some((entry) => STATE.doc.sliceString(entry.from, entry.to) === '<u>')).toBe(true);
		expect(ENTRIES.some((entry) => STATE.doc.sliceString(entry.from, entry.to) === '</u>')).toBe(true);

		// 内容へ付けた u の mark。タグ文字列自体は含まない
		const MARKS = ENTRIES.filter((entry) => entry.decoration.spec.tagName === 'u');
		expect(MARKS).toHaveLength(1);
		expect(STATE.doc.sliceString(MARKS[0]!.from, MARKS[0]!.to)).toBe('world');
	});

	it('br は改行 widget にする', () => {
		// 改行 widget にする br。カーソルは別の行
		const DOC     = 'a<br>b\n\ncursor';
		// カーソルは最終行。br の行はプレビュー
		const STATE   = CreateState(DOC, DOC.length - 1);
		// br の装飾。1 件だけになる
		const ENTRIES = CollectHtmlDecorationEntries(STATE);
		expect(ENTRIES).toHaveLength(1);
		expect(STATE.doc.sliceString(ENTRIES[0]!.from, ENTRIES[0]!.to)).toBe('<br>');
		expect(ENTRIES[0]!.decoration.spec.widget).toBeDefined();
	});

	it('非許可タグは装飾しない（ソースのまま）', () => {
		// 許可しない script。装飾は空になる
		const DOC     = 'a <script>x</script> b\n\ncursor';
		// カーソルは最終行
		const STATE   = CreateState(DOC, DOC.length - 1);
		// script を含む文書の装飾。1 件も無い
		const ENTRIES = CollectHtmlDecorationEntries(STATE);
		expect(ENTRIES).toHaveLength(0);
	});

	it('onclick 等は落とし、style/class のみ mark に載せる', () => {
		// style と class と onclick を持つ span。onclick は mark に残さない
		const DOC     = 'a <span style="color:red" class="note" onclick="evil()">x</span> b\n\ncursor';
		// カーソルは最終行。span の行はプレビュー
		const STATE   = CreateState(DOC, DOC.length - 1);
		// span の装飾
		const ENTRIES = CollectHtmlDecorationEntries(STATE);
		// 内容へ付けた span の mark。無ければ属性は見ない
		const MARK    = ENTRIES.find((entry) => entry.decoration.spec.tagName === 'span');
		expect(MARK).toBeDefined();
		expect(MARK!.decoration.spec.attributes?.style).toBe('color:red');
		expect(MARK!.decoration.spec.class).toContain('note');
		expect(MARK!.decoration.spec.attributes?.onclick).toBeUndefined();
	});

	it('インラインコード内の br は対象外', () => {
		// コード外の br と、インラインコード内の br。対象は外だけ
		const DOC     = 'hello<br>world and `code<br>here`\n\ncursor';
		// カーソルは最終行
		const STATE   = CreateState(DOC, DOC.length - 1);
		// br の装飾。コード内は含まないので 1 件
		const ENTRIES = CollectHtmlDecorationEntries(STATE);
		expect(ENTRIES).toHaveLength(1);
		expect(STATE.doc.sliceString(ENTRIES[0]!.from, ENTRIES[0]!.to)).toBe('<br>');
	});

	it('ネストした許可タグを処理する', () => {
		// u の中に b がある。両方の内容へ mark を付ける
		const DOC     = 'a <u>one <b>two</b> three</u> b\n\ncursor';
		// カーソルは最終行
		const STATE   = CreateState(DOC, DOC.length - 1);
		// ネストした許可タグの装飾
		const ENTRIES = CollectHtmlDecorationEntries(STATE);
		// mark に載ったタグ名。u と b の両方が入る
		const TAGS    = ENTRIES.filter((entry) => typeof entry.decoration.spec.tagName === 'string').map((entry) => entry.decoration.spec.tagName);
		expect(TAGS).toContain('u');
		expect(TAGS).toContain('b');
	});
});
