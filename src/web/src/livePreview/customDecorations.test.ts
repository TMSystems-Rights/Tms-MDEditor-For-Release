/**
 * 利用者が定義した正規表現のコンパイルと、プレビュー行への mark 反映を検証する
 * 不正な正規表現は戻り値の名前で見、DOM は作らない
 * @file
 */
import { syntaxTree } from '@codemirror/language';
import { EditorSelection, EditorState } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { CreateTmsMarkdownSupport } from '../editor/createTmsMarkdown';
import { CollectCustomDecorationEntries, CollectCustomDecorationRangesFromText, CompileCustomDecorationRules, CreateCustomDecorationsExtensions, IsSafeCssClassName } from './customDecorations';
import { CollectSourceLineNumbers } from './cursorLine';
import { VIEW_MODE_FIELD } from './livePreviewPlugin';

/**
 * カスタム装飾ルールを載せたテスト用状態を作る
 * @param doc - ドキュメント全文
 * @param options - カーソルと初期ルール。省略時は先頭カーソルでルール無し
 * @returns 表示モードと装飾ルールを持つ状態
 */
function CreateState(
	doc: string,
	options: {
		cursor?: number;
		rules?: ReturnType<typeof CompileCustomDecorationRules>['rules'];
	} = {}
): EditorState {
	return EditorState.create({
		// 装飾対象の本文
		doc,
		// 空のキャレット。省略時は文書先頭で、その行はソース表示
		selection: EditorSelection.cursor(options.cursor ?? 0),
		// ライブプレビューと、渡された装飾ルール
		// ライブプレビュー固定と、省略時は空の装飾ルール
		extensions: [CreateTmsMarkdownSupport(), VIEW_MODE_FIELD.init(() => 'live-preview'), ...CreateCustomDecorationsExtensions(options.rules ?? [])]
	});
}

describe('customDecorations', () => {
	it('isSafeCssClassName は安全なクラス名のみ許可する', () => {
		expect(IsSafeCssClassName('tms-underline')).toBe(true);
		expect(IsSafeCssClassName('_foo')).toBe(true);
		expect(IsSafeCssClassName('a1')).toBe(true);
		expect(IsSafeCssClassName('1bad')).toBe(false);
		expect(IsSafeCssClassName('has space')).toBe(false);
		expect(IsSafeCssClassName('a;alert(1)')).toBe(false);
	});

	it('不正な正規表現・cssClass は invalidNames に入りルールから除外する', () => {
		// 正しいルールだけ残し、不正と無効は名前で返す
		const RESULT = CompileCustomDecorationRules([
			{
				// 残すルールの名前
				name: 'ok',
				// 有効。false だとルールから外れる
				enabled: true,
				// キャプチャ付きの区切り
				pattern: '_v(.+?)_v',
				// キャプチャへ付けるクラス
				cssClass: 'tms-underline'
			},
			{
				// 不正な正規表現として名前を返す
				name: 'bad-regex',
				// 閉じていないグループ。コンパイルできない
				pattern: '(',
				// クラスは正しくてもパターンが不正なら除外
				cssClass: 'tms-underline'
			},
			{
				// 不正なクラスとして名前を返す
				name: 'bad-class',
				// パターン自体は正しい
				pattern: 'x(y)z',
				// 空白を含むクラス。ルールに載せない
				cssClass: 'bad class'
			},
			{
				// 無効。invalidNames には入れない
				name: 'disabled',
				// 無効。ルールから外れる
				enabled: false,
				// パターンは正しい
				pattern: 'a(b)c',
				// クラスも正しいが、無効なので使わない
				cssClass: 'ok-class'
			}
		]);

		expect(RESULT.rules.map((rule) => rule.name)).toEqual(['ok']);
		expect(RESULT.invalidNames).toEqual(['bad-regex', 'bad-class']);
	});

	it('テキスト座標でキャプチャと区切りを返す', () => {
		// このケースで使うコンパイル済みルール。不正なら空
		const { rules: RULES } = CompileCustomDecorationRules([
			{
				// 下線ルールの名前
				name: '下線',
				// 区切りの内側をキャプチャする
				pattern: '_v(.+?)_v',
				// 区切り自体は隠す
				hideDelimiters: true,
				// キャプチャへ付けるクラス
				cssClass: 'tms-underline'
			}
		]);
		// 基準 10 からの範囲。区切りとキャプチャの両方
		const RANGES           = CollectCustomDecorationRangesFromText('前 _v中_v 後', RULES, 10);
		expect(RANGES).toHaveLength(1);
		// 基準 10 を足した座標と、隠すかどうか
		expect(RANGES[0]).toMatchObject({
			// 区切りを含む開始
			fullFrom: 12,
			// キャプチャの開始
			from: 14,
			// キャプチャの終了
			to: 15,
			// 区切りを含む終了
			fullTo: 17,
			// キャプチャへ付けるクラス
			cssClass: 'tms-underline',
			// 区切りを隠す
			hideDelimiters: true
		});
	});

	it('下線ルールでキャプチャ部分へ mark、デリミタを hide する', () => {
		// このケースで使うコンパイル済みルール。不正なら空
		const { rules: RULES } = CompileCustomDecorationRules([
			{
				// 下線ルールの名前
				name: '下線',
				// 区切りの内側をキャプチャする
				pattern: '_v(.+?)_v',
				// 区切り自体は隠す
				hideDelimiters: true,
				// キャプチャへ付けるクラス
				cssClass: 'tms-underline'
			}
		]);
		// カーソルは 1 行目。対象は 2 行目（プレビュー行）
		const STATE            = CreateState('cursor here\nhello _v装飾サンプル文字列_v end', {
			// 先頭カーソル。その行はソース表示で装飾しない
			cursor: 0,
			// このケースの装飾ルール
			rules: RULES
		});
		// プレビュー行の装飾。カーソル行は含まない
		const ENTRIES          = CollectCustomDecorationEntries(STATE, CollectSourceLineNumbers(STATE), RULES);

		// 下線クラスの mark。区切りは含まない
		const MARKS = ENTRIES.filter((entry) => entry.decoration.spec.class === 'tms-underline');
		expect(MARKS).toHaveLength(1);
		expect(STATE.doc.sliceString(MARKS[0]!.from, MARKS[0]!.to)).toBe('装飾サンプル文字列');

		// クラスを付けず隠す範囲。空の範囲は含めない
		const HIDDEN = ENTRIES.filter((entry) => entry.decoration.spec.class === undefined && entry.to > entry.from);
		expect(HIDDEN.length).toBeGreaterThanOrEqual(2);
		expect(HIDDEN.filter((entry) => STATE.doc.sliceString(entry.from, entry.to) === '_v')).toHaveLength(2);
	});

	it('_v 区切りの対象が同一行に複数あっても個別に装飾する', () => {
		// このケースで使うコンパイル済みルール。不正なら空
		const { rules: RULES } = CompileCustomDecorationRules([
			{
				// 下線ルールの名前
				name: '下線',
				// 区切りの内側をキャプチャする
				pattern: '_v(.+?)_v',
				// 区切り自体は隠す
				hideDelimiters: true,
				// キャプチャへ付けるクラス
				cssClass: 'tms-underline'
			}
		]);
		// 先頭カーソル。同じ行の 2 箇所はプレビュー
		const STATE            = CreateState('cursor here\n_v下線aa_v と _v下線bb_v', {
			// 先頭カーソル。その行はソース表示で装飾しない
			cursor: 0,
			// このケースの装飾ルール
			rules: RULES
		});
		// 同じ行の 2 箇所の装飾
		const ENTRIES          = CollectCustomDecorationEntries(STATE, CollectSourceLineNumbers(STATE), RULES);

		// 下線クラスの mark。2 件に分かれる
		const MARKS = ENTRIES.filter((entry) => entry.decoration.spec.class === 'tms-underline');
		expect(MARKS.map((entry) => STATE.doc.sliceString(entry.from, entry.to))).toEqual(['下線aa', '下線bb']);

		// クラスを付けず隠す範囲。区切り 4 つ
		const HIDDEN = ENTRIES.filter((entry) => entry.decoration.spec.class === undefined && entry.to > entry.from);
		expect(HIDDEN.filter((entry) => STATE.doc.sliceString(entry.from, entry.to) === '_v')).toHaveLength(4);
	});

	it('カーソル行ではカスタム装飾を適用しない', () => {
		// このケースで使うコンパイル済みルール。不正なら空
		const { rules: RULES } = CompileCustomDecorationRules([
			{
				// 下線ルールの名前
				name: '下線',
				// 区切りの内側をキャプチャする
				pattern: '_v(.+?)_v',
				// 区切り自体は隠す
				hideDelimiters: true,
				// キャプチャへ付けるクラス
				cssClass: 'tms-underline'
			}
		]);
		// 装飾対象と同じ行にカーソルを置く文書
		const DOC              = 'hello _v下線aa_v end';
		// キャプチャの開始。この行はソース表示になる
		const CURSOR           = DOC.indexOf('下線aa');
		// カーソル行では装飾を付けない状態
		const STATE            = CreateState(DOC, {
			// キャプチャ上のカーソル。その行全体をソース表示にする
			cursor: CURSOR,
			// 下線ルール。カーソル行では使わない
			rules: RULES
		});
		// その行の装飾。空になる
		const ENTRIES          = CollectCustomDecorationEntries(STATE, CollectSourceLineNumbers(STATE), RULES);
		expect(ENTRIES).toHaveLength(0);
	});

	it('Lezer ツリーが存在する状態でもコンパイル済みルールを読める', () => {
		// このケースで使うコンパイル済みルール。不正なら空
		const { rules: RULES } = CompileCustomDecorationRules([
			{
				// foo をマークするルールの名前
				name: 'mark-foo',
				// 単語 foo だけをキャプチャする
				pattern: '\\b(foo)\\b',
				// キャプチャへ付けるクラス
				cssClass: 'tms-underline'
			}
		]);
		// 先頭カーソル。foo はプレビュー側
		const STATE            = CreateState('cursor\nfoo bar foo', {
			// 先頭カーソル。その行はソース表示で装飾しない
			cursor: 0,
			// このケースの装飾ルール
			rules: RULES
		});
		expect(syntaxTree(STATE).type.name).toBeTruthy();
		// 構文木がある状態で読んだ装飾
		const ENTRIES = CollectCustomDecorationEntries(STATE);
		// foo へ付けた mark。2 件
		const MARKS   = ENTRIES.filter((entry) => entry.decoration.spec.class === 'tms-underline');
		expect(MARKS).toHaveLength(2);
	});
});
