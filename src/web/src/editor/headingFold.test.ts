/**
 * 見出しの折りたたみ範囲、復元、選択を隠す展開を検証する
 * 画面は持たず、EditorState の範囲と折りたたみ位置だけを見る
 * @file
 */
import { EditorState } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { CreateTmsMarkdownSupport } from './createTmsMarkdown';
import { CollectHeadingFoldRanges, GetCollapsedHeadingFroms, GetCollapsedHeadingKeys, ResolveCollapsedHeadingFroms, RestoreCollapsedHeadingKeys, RevealHeadingInCollapsedHeadings, RevealSelectionInCollapsedHeadings, RestoreCollapsedHeadings } from './headingFold';
import { codeFolding, foldEffect } from '@codemirror/language';

/**
 * 見出し折りたたみを解釈できる EditorState を作る
 * @param doc - Markdown 本文
 * @returns TMS の Markdown サポートと codeFolding を付けた状態
 */
function State(doc: string): EditorState {
	return EditorState.create({
		// 折りたたみ範囲を取る本文
		doc,
		// 見出しの構文木と、折りたたみの状態フィールド
		extensions: [CreateTmsMarkdownSupport(), codeFolding()]
	});
}

describe('headingFold', () => {
	it('ATX見出しを同じレベルまたは上位レベルの直前まで折りたたむ', () => {
		// H1 の中に H2 があり、次の同レベル H1 で範囲が切れる文書
		const EDITOR_STATE = State('# H1\n本文\n## H2\n子本文\n# H1b\n末尾');
		// 見出しごとの折りたたみ範囲。見出し行自体は含まない
		const RANGES       = CollectHeadingFoldRanges(EDITOR_STATE);

		expect(
			// レベルと、折りたたみに入る本文だけを比べる
			RANGES.map((range) => ({
				// 見出しレベル。1 が最上位で、同レベル以上の直前までが範囲
				level: range.level,
				// 見出し行を除いた折りたたみ本文
				text: EDITOR_STATE.sliceDoc(range.from, range.to)
			}))
		).toEqual([
			{
				// 最初の H1。中の H2 まで含む
				level: 1,
				// 次の H1 の直前まで
				text: '\n本文\n## H2\n子本文'
			},
			{
				// H2。親 H1 より手前で終わる
				level: 2,
				// H2 の本文だけ
				text: '\n子本文'
			},
			{
				// 2 つ目の H1。文書末尾まで
				level: 1,
				// 末尾の本文
				text: '\n末尾'
			}
		]);
	});

	it('Setext見出しを対象にし、本文のない見出しは除外する', () => {
		// Setext の直後に空見出しがある。本文の無い見出しは範囲に入らない
		const EDITOR_STATE = State('タイトル\n=====\n本文\n\n# 空\n# 次\n本文2');
		// 本文がある見出しだけ。空の `# 空` は欠ける
		const RANGES       = CollectHeadingFoldRanges(EDITOR_STATE);

		expect(RANGES).toHaveLength(2);
		expect(RANGES[0].level).toBe(1);
		expect(EDITOR_STATE.sliceDoc(RANGES[0].from, RANGES[0].to)).toContain('本文');
		expect(EDITOR_STATE.sliceDoc(RANGES[1].from, RANGES[1].to)).toBe('\n本文2');
	});

	it('コードブロック内の#を見出しとして扱わない', () => {
		// フェンス内の # は見出しにせず、外の ## だけを折りたたむ
		const EDITOR_STATE = State('~~~md\n# code\n~~~\n\n## real\nbody');
		// コード外の見出し。1 件だけになる
		const RANGES       = CollectHeadingFoldRanges(EDITOR_STATE);

		expect(RANGES).toHaveLength(1);
		expect(RANGES[0].level).toBe(2);
	});

	it('保存位置が現在の見出しと一致する場合だけ復元する', () => {
		// H1 と H2。保存位置が今の見出しと一致するかだけを見る
		let editorState = State('# A\nbody\n## B\nchild');
		// 復元候補にする見出し位置。2 件目が H2
		const RANGES    = CollectHeadingFoldRanges(editorState);
		// H2 の位置と、文書に無い 9999。一致した H2 だけが折りたたまれる
		editorState     = RestoreCollapsedHeadings(editorState, [RANGES[1].headingFrom, 9999]);

		expect(GetCollapsedHeadingFroms(editorState)).toEqual([RANGES[1].headingFrom]);
	});

	it('折りたたみ範囲内にキャレットがある場合は復元しない', () => {
		// 本文が折りたたみ範囲に入る 1 見出し
		let editorState = State('# A\nbody');
		// その折りたたみ範囲。キャレットを範囲内へ置く
		const RANGE     = CollectHeadingFoldRanges(editorState)[0];
		// 範囲の中にキャレットがある状態。復元しても折りたたまない
		editorState     = EditorState.create({
			// 本文は元のまま
			doc: editorState.doc,
			// 折りたたみ開始の 1 文字後ろ。範囲の内側
			selection: { anchor: RANGE.from + 1 },
			// 見出し解釈と折りたたみフィールド
			extensions: [CreateTmsMarkdownSupport(), codeFolding()]
		});

		expect(GetCollapsedHeadingFroms(RestoreCollapsedHeadings(editorState, [RANGE.headingFrom]))).toEqual([]);
	});

	it('折りたたみ中の見出し位置を列挙する', () => {
		// H1 と H2。両方を折りたたんだあとの位置を見る
		let editorState = State('# A\nbody\n## B\nchild');
		// 折りたたむ範囲。from と to を effect に渡す
		const RANGES    = CollectHeadingFoldRanges(editorState);
		// 全見出しを折りたたんだ状態
		editorState     = editorState.update({
			// 範囲ごとの折りたたみ。開始と終了が両方必要
			effects: RANGES.map((range) =>
				foldEffect.of({
					// 折りたたみ開始。見出しの次
					from: range.from,
					// 折りたたみ終了。次の見出しの直前
					to: range.to
				})
			)
		}).state;

		expect(GetCollapsedHeadingFroms(editorState)).toEqual(RANGES.map((range) => range.headingFrom));
	});

	it('移動先を隠している親見出しを自動展開する', () => {
		// H1 の中に H2 がある。文書末尾は H2 の折りたたみの中
		let editorState = State('# A\nbody\n## B\nchild');
		// 両方を折りたたむ範囲
		const RANGES    = CollectHeadingFoldRanges(editorState);
		// 全見出しを折りたたんだ状態
		editorState     = editorState.update({
			// 範囲ごとの折りたたみ
			effects: RANGES.map((range) =>
				foldEffect.of({
					// 折りたたみ開始。見出しの次
					from: range.from,
					// 折りたたみ終了。次の見出しの直前
					to: range.to
				})
			)
		}).state;
		// 文書末尾へキャレットを移す。隠している親を展開する対象
		editorState     = editorState.update({ selection: { anchor: editorState.doc.length } }).state;

		expect(GetCollapsedHeadingFroms(RevealSelectionInCollapsedHeadings(editorState))).toEqual([]);
	});

	it('アウトライン移動では対象見出し自身と親見出しを展開する', () => {
		// H1、H2、H3 の 3 段。H2 へ移動すると H2 と親だけ開く
		let editorState = State('# A\nbody\n## B\nchild\n### C\nleaf');
		// 3 段すべての折りたたみ範囲。1 件目が H2
		const RANGES    = CollectHeadingFoldRanges(editorState);
		// 全見出しを折りたたんだ状態
		editorState     = editorState.update({
			// 範囲ごとの折りたたみ
			effects: RANGES.map((range) =>
				foldEffect.of({
					// 折りたたみ開始。見出しの次
					from: range.from,
					// 折りたたみ終了。次の見出しの直前
					to: range.to
				})
			)
		}).state;

		// H2 を移動先にしたあとの折りたたみ。H3 だけ残る
		const REVEALED = RevealHeadingInCollapsedHeadings(editorState, RANGES[1].headingFrom);

		expect(GetCollapsedHeadingFroms(REVEALED)).toEqual([RANGES[2].headingFrom]);
	});

	it('表示範囲外を含む長い文書でも全見出しを列挙する', () => {
		// 600 件の H2。画面外でも列挙が欠けると件数が合わない
		const MARKDOWN     = Array.from({ length: 600 }, (_, index) => `## H${index}\n本文${index}`).join('\n');
		// その全文。表示範囲の省略が起きても構文木は文書全体
		const EDITOR_STATE = State(MARKDOWN);
		// 列挙した折りたたみ範囲。件数が 600 であることを見る
		const RANGES       = CollectHeadingFoldRanges(EDITOR_STATE);

		expect(RANGES).toHaveLength(600);
		expect(RANGES.at(-1)?.headingFrom).toBe(MARKDOWN.lastIndexOf('## H599'));
	});

	it('見出しの文言から記号と余分な空白を除き、同じ見出しに番号を振る', () => {
		// 閉じの # 付き ATX、空白が続き本文の無い ATX、複数行の Setext を含む文書。2 件目の「概要」は直後に次の見出しがあり本文が無い
		const EDITOR_STATE = State('## 概要 ##\n本文\n##   概要\n## 概要\n本文2\n\n一行目\n二行目\n---\n本文3');
		// 本文を持つ見出しだけの範囲。番号は本文の無い 2 件目も数えたもの
		const RANGES       = CollectHeadingFoldRanges(EDITOR_STATE);

		expect(
			// レベル、文言、番号だけを比べる
			RANGES.map((range) => ({
				// 見出しレベル
				level: range.level,
				// 記号と余分な空白を除いた文言
				text: range.text,
				// 同じレベルと文言の中での番号
				occurrence: range.occurrence
			}))
		).toEqual([
			{
				// 閉じの ## を除いた 1 件目
				level: 2,
				// 閉じの ## は文言に入らない
				text: '概要',
				// 最初の「概要」
				occurrence: 0
			},
			{
				// 3 件目の「概要」。本文の無い 2 件目は範囲に出ないが、番号には数える
				level: 2,
				// 空白をまとめた同じ文言
				text: '概要',
				// 0 と 1 の次
				occurrence: 2
			},
			{
				// 下線が - の Setext 見出しはレベル 2
				level: 2,
				// 2 行の見出しを空白でつなぐ。下線は文言に入らない
				text: '一行目 二行目',
				// この文言では最初
				occurrence: 0
			}
		]);
	});

	it('見出しより前の本文が変わっても、レベルと文言が同じ見出しを折りたたみ直す', () => {
		// 折りたたむ前の文書。2 件目の「## メモ」を畳む
		let before     = State('# A\n## メモ\n一つ目\n## メモ\n二つ目\n## 末尾\n本文');
		// 畳む見出し。同名の 2 件目
		const TARGET   = CollectHeadingFoldRanges(before).filter((range) => range.text === 'メモ')[1];
		// 2 件目の「## メモ」だけを折りたたんだ状態
		before         = RestoreCollapsedHeadings(before, [TARGET.headingFrom]);
		// 保存するキー。位置は含まない
		const KEYS     = GetCollapsedHeadingKeys(before);
		// 外部で冒頭に段落を足した文書。見出しの位置はすべてずれる
		const AFTER    = State('# A\n前置き\n追記した段落\n## メモ\n一つ目\n## メモ\n二つ目\n## 末尾\n本文');
		// キーから戻した折りたたみ
		const RESTORED = RestoreCollapsedHeadingKeys(AFTER, KEYS);

		expect(KEYS).toEqual([
			{
				// 見出しレベル
				level: 2,
				// 記号を除いた文言
				text: 'メモ',
				// 同名の 2 件目
				occurrence: 1
			}
		]);
		// 位置がずれても、2 件目の「## メモ」だけが畳まれる
		expect(GetCollapsedHeadingFroms(RESTORED)).toEqual([AFTER.doc.toString().lastIndexOf('## メモ')]);
		// 旧来の文書位置では、ずれた先に見出しが無いため何も畳めない
		expect(GetCollapsedHeadingFroms(RestoreCollapsedHeadings(AFTER, [TARGET.headingFrom]))).toEqual([]);
	});

	it('レベルか文言が変わった見出しは、キーから折りたたまない', () => {
		// 「## 手順」と「## 補足」を畳んだ文書
		let before     = State('## 手順\n本文\n## 補足\n本文2');
		before         = RestoreCollapsedHeadings(
			before,
			CollectHeadingFoldRanges(before).map((range) => range.headingFrom)
		);
		// 保存するキー。2 件
		const KEYS     = GetCollapsedHeadingKeys(before);
		// 「手順」をレベル 3 へ、「補足」を「補足事項」へ変えた文書
		const AFTER    = State('### 手順\n本文\n## 補足事項\n本文2');
		// キーと一致する見出しの位置。どちらも一致しない
		const RESOLVED = ResolveCollapsedHeadingFroms(AFTER, KEYS);

		expect(KEYS).toHaveLength(2);
		expect(RESOLVED).toEqual([]);
		expect(GetCollapsedHeadingFroms(RestoreCollapsedHeadingKeys(AFTER, KEYS))).toEqual([]);
	});
});
