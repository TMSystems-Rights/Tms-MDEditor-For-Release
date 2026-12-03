/**
 * インラインコードとフェンスのトークン色が、言語ロード後に付くことを検証する
 * 画面は持たず、構文木と Decoration の範囲だけを見る
 * @file
 */
import { syntaxTree } from '@codemirror/language';
import { highlightTree } from '@lezer/highlight';
import { EditorState } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { CollectCodeHighlightRanges } from './codeHighlight';
import { ResolveCodeLanguage } from './codeLanguage';
import { CreateTmsMarkdownSupport } from './createTmsMarkdown';
import { CollectInlineCodeHighlightEntries } from './inlineCodeHighlight';
import { TMS_HIGHLIGHT_STYLE } from './markdownHighlightStyle';

/**
 * TMS の Markdown サポートを有効にした EditorState を作る
 * @param doc - 構文木を作る Markdown 本文
 * @returns 言語サポートだけを付けた状態。選択は先頭
 */
function CreateState(doc: string): EditorState {
	return EditorState.create({
		// 構文木を作る本文。選択は先頭のまま
		doc,
		// トークン色を付ける Markdown サポート
		extensions: [CreateTmsMarkdownSupport()]
	});
}

describe('inlineCodeHighlight', () => {
	it('フェンス javascript は言語ロード後にトークン色が付く', async () => {
		// javascript の言語定義。未ロードだとトークン色は付かない
		const DESCRIPTION = ResolveCodeLanguage('javascript');
		expect(DESCRIPTION).not.toBeNull();
		await DESCRIPTION!.load();

		// const を含むフェンス。ロード後にトークンへ分かれる
		const DOC                   = '```javascript\nconst x = 1;\n```';
		// その構文木。選択は先頭
		const STATE                 = CreateState(DOC);
		// ハイライトが塗った断片。空のままなら色が付いていない
		const HIGHLIGHTED: string[] = [];
		highlightTree(syntaxTree(STATE), TMS_HIGHLIGHT_STYLE, (from, to) => {
			HIGHLIGHTED.push(STATE.doc.sliceString(from, to));
		});

		expect(HIGHLIGHTED.join(' ')).toContain('const');
	});

	it('インライン `{java}` はスペースなしでもトークン装飾を付ける', async () => {
		// java の言語定義。接頭辞の直後から本文になる
		const DESCRIPTION = ResolveCodeLanguage('java');
		expect(DESCRIPTION).not.toBeNull();
		await DESCRIPTION!.load();

		// 接頭辞と本文の間に空白が無いインラインコード
		const DOC     = '`{java}String a = b;`';
		// その構文木
		const STATE   = CreateState(DOC);
		// 文書全体のトークン装飾。接頭辞は範囲に入らない
		const ENTRIES = CollectInlineCodeHighlightEntries(STATE, 0, STATE.doc.length);

		expect(ENTRIES.length).toBeGreaterThan(0);
		expect(ENTRIES.every((entry) => entry.decoration.spec.class)).toBe(true);
		// 装飾範囲をつないだ本文。型名が見え、接頭辞は見えない
		const HIGHLIGHTED = ENTRIES.map((entry) => STATE.doc.sliceString(entry.from, entry.to)).join('');
		expect(HIGHLIGHTED).toContain('String');
		expect(STATE.doc.sliceString(ENTRIES[0]!.from, ENTRIES[0]!.to)).not.toContain('{java}');
	});

	it('インライン `{java}` 直後の空白はトークン装飾に含めない', async () => {
		// java の言語定義。接頭辞の後ろの空白を装飾に混ぜない
		const DESCRIPTION = ResolveCodeLanguage('java');
		expect(DESCRIPTION).not.toBeNull();
		await DESCRIPTION!.load();

		// 接頭辞の直後に空白が 3 つあるインラインコード
		const DOC     = '`{java}   String a = b;`';
		// その構文木
		const STATE   = CreateState(DOC);
		// 文書全体のトークン装飾
		const ENTRIES = CollectInlineCodeHighlightEntries(STATE, 0, STATE.doc.length);
		// 各装飾の文字列。空白で始まるものがあれば失敗
		const TEXTS   = ENTRIES.map((entry) => STATE.doc.sliceString(entry.from, entry.to));

		expect(ENTRIES.length).toBeGreaterThan(0);
		expect(TEXTS.join('')).toContain('String');
		expect(TEXTS.some((text) => text.startsWith(' '))).toBe(false);
	});

	it('未知言語のインライン接頭辞はハイライトしない', () => {
		// カタログに無い言語名。トークン装飾は空になる
		const STATE   = CreateState('`{notalang}String a = b;`');
		// 文書全体のトークン装飾。1 件も無いことを見る
		const ENTRIES = CollectInlineCodeHighlightEntries(STATE, 0, STATE.doc.length);
		expect(ENTRIES).toEqual([]);
	});

	it('javascript パーサは const をトークン化する', async () => {
		// javascript の言語定義。パーサ単体で const が分かれる
		const DESCRIPTION = ResolveCodeLanguage('javascript');
		await DESCRIPTION!.load();
		// ロード後の Lezer 言語。未設定なら範囲は取れない
		const LANGUAGE = DESCRIPTION!.support?.language;
		expect(LANGUAGE).toBeDefined();
		// const を含む 1 文のトークン範囲。空ならパーサが分かっていない
		const RANGES = CollectCodeHighlightRanges('const x = 1;', LANGUAGE!);
		expect(RANGES.length).toBeGreaterThan(0);
	});
});
