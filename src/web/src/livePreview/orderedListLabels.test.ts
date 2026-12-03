/**
 * 番号付きリストの採番ルールで作るラベルと、キャレット位置による記号の出し分けを検証する
 * 描画 DOM は作らず、装飾エントリと純粋関数の結果だけを見る
 * @file
 */
import { EditorSelection, EditorState } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { CreateTmsMarkdownSupport } from '../editor/createTmsMarkdown';
import type { DecorationEntry } from './inlineDecorations';
import { CollectLineDecorationEntries } from './lineDecorations';
import { DEFAULT_LIST_NUMBERING, EstimateListLabelWidth, FormatListNumberText, FormatOrderedListMarker, LIST_NUMBERING_FACET, ResolveListNumbering } from './orderedListLabels';

/**
 * 番号ラベルのウィジェットが持つ表示文字列を取り出すための形
 * 本番のウィジェットは非公開フィールドに LABEL と WIDEST を持つため、テストだけ型を緩めて読む
 */
type LabelWidgetLike = {
	/** 表示ラベル。番号ラベル以外のウィジェットでは undefined */
	LABEL?: string;
	/** 兄弟で最も広いラベル。番号ラベル以外のウィジェットでは undefined */
	WIDEST?: string;
};

/**
 * TMS Markdown と採番ルール付きの EditorState を作る
 * @param doc - 本文
 * @param head - キャレット位置。文書先頭からの文字数
 * @returns 構文木と採番ルールを持つ状態
 */
function CreateListState(doc: string, head: number): EditorState {
	return EditorState.create({
		// 装飾を取る本文
		doc,
		// 空の選択。キャレットだけ置く
		selection: EditorSelection.cursor(head),
		// リストのノードを得る Markdown サポートと、既定の採番ルール
		extensions: [CreateTmsMarkdownSupport(), LIST_NUMBERING_FACET.of(ResolveListNumbering(null))]
	});
}

/**
 * 装飾エントリから、番号ラベルのウィジェットの表示文字列を順に取り出す
 * @param entries - 行装飾のエントリ
 * @returns ラベルの並び。文書位置の昇順
 */
function CollectLabels(entries: DecorationEntry[]): string[] {
	return entries
		.filter((entry) => typeof (entry.decoration.spec.widget as LabelWidgetLike | undefined)?.LABEL === 'string') // 番号ラベルのウィジェットだけ
		.sort((left, right) => left.from - right.from) // 文書の上から順に並べる
		.map((entry) => (entry.decoration.spec.widget as LabelWidgetLike).LABEL as string);
}

describe('formatListNumberText', () => {
	it('カタカナは 41 字で繰り上がり、ン の次は アア になる', () => {
		expect(FormatListNumberText('katakana', 1)).toBe('ア');
		expect(FormatListNumberText('katakana', 38)).toBe('ヨ');
		expect(FormatListNumberText('katakana', 41)).toBe('ン');
		expect(FormatListNumberText('katakana', 42)).toBe('アア');
		expect(FormatListNumberText('katakana', 82)).toBe('アン');
		expect(FormatListNumberText('katakana', 83)).toBe('イア');
	});

	it('平仮名もカタカナと同じ並びで繰り上がる', () => {
		expect(FormatListNumberText('hiragana', 6)).toBe('か');
		expect(FormatListNumberText('hiragana', 40)).toBe('を');
		expect(FormatListNumberText('hiragana', 42)).toBe('ああ');
	});

	it('英字は 26 字で繰り上がる', () => {
		expect(FormatListNumberText('upper-alpha', 26)).toBe('Z');
		expect(FormatListNumberText('upper-alpha', 27)).toBe('AA');
		expect(FormatListNumberText('lower-alpha', 28)).toBe('ab');
	});

	it('丸数字は 3 区間をまたいで ㊿ まで表し、51 以上と 0 は表せない', () => {
		expect(FormatListNumberText('circled', 1)).toBe('①');
		expect(FormatListNumberText('circled', 20)).toBe('⑳');
		expect(FormatListNumberText('circled', 21)).toBe('㉑');
		expect(FormatListNumberText('circled', 35)).toBe('㉟');
		expect(FormatListNumberText('circled', 36)).toBe('㊱');
		expect(FormatListNumberText('circled', 50)).toBe('㊿');
		expect(FormatListNumberText('circled', 51)).toBeNull();
		expect(FormatListNumberText('circled', 0)).toBeNull();
	});

	it('ローマ数字は 1〜3999 だけを表す', () => {
		expect(FormatListNumberText('lower-roman', 4)).toBe('iv');
		expect(FormatListNumberText('lower-roman', 9)).toBe('ix');
		expect(FormatListNumberText('upper-roman', 1994)).toBe('MCMXCIV');
		expect(FormatListNumberText('upper-roman', 3999)).toBe('MMMCMXCIX');
		expect(FormatListNumberText('upper-roman', 4000)).toBeNull();
		expect(FormatListNumberText('lower-roman', 0)).toBeNull();
	});

	it('全角数字は各桁を全角にし、0 も表す', () => {
		expect(FormatListNumberText('fullwidth-decimal', 10)).toBe('１０');
		expect(FormatListNumberText('fullwidth-decimal', 0)).toBe('０');
	});

	it('カナと英字は 0 を表せない', () => {
		expect(FormatListNumberText('katakana', 0)).toBeNull();
		expect(FormatListNumberText('upper-alpha', 0)).toBeNull();
	});
});

describe('formatOrderedListMarker', () => {
	it('既定のルールで、第 1 から第 8 階層の番号 2 をラベルにする', () => {
		// 各階層での番号 2 のラベル
		const LABELS = [1, 2, 3, 4, 5, 6, 7, 8].map((depth) => FormatOrderedListMarker('2.', depth, DEFAULT_LIST_NUMBERING));
		expect(LABELS).toEqual(['2.', '(2)', '②', '(イ)', '(い)', '(B)', '(b)', '(ii)']);
	});

	it('区切りが ) の記号も同じルールのラベルにする', () => {
		expect(FormatOrderedListMarker('3)', 4, DEFAULT_LIST_NUMBERING)).toBe('(ウ)');
	});

	it('第 9 階層以降はソースの記号のまま返す', () => {
		expect(FormatOrderedListMarker('2.', 9, DEFAULT_LIST_NUMBERING)).toBe('2.');
		expect(FormatOrderedListMarker('2)', 12, DEFAULT_LIST_NUMBERING)).toBe('2)');
	});

	it('文字種で表せない番号はソースの記号のまま返す', () => {
		expect(FormatOrderedListMarker('51.', 3, DEFAULT_LIST_NUMBERING)).toBe('51.');
		expect(FormatOrderedListMarker('0.', 4, DEFAULT_LIST_NUMBERING)).toBe('0.');
	});

	it('全角括弧と全角数字を組み合わせられる', () => {
		// 第 1 階層だけ全角数字と全角括弧にしたルール
		const NUMBERING = ResolveListNumbering({
			// 第 1 階層。（１）の形
			level1: {
				// 全角数字
				kind: 'fullwidth-decimal',
				// 全角括弧
				enclosure: 'fullwidth-paren'
			}
		});
		expect(FormatOrderedListMarker('1.', 1, NUMBERING)).toBe('（１）');
	});
});

describe('resolveListNumbering', () => {
	it('欠けた階層と未知の値を、その階層の既定で埋める', () => {
		// 未知の文字種を持つ第 2 階層だけの保存値
		const RESOLVED = ResolveListNumbering({
			// 第 2 階層。文字種は未知、囲みは既知
			level2: {
				// 未知の文字種。既定の decimal へ戻る
				kind: 'greek' as never,
				// 既知の囲み。そのまま残る
				enclosure: 'none'
			}
		});
		expect(RESOLVED.level2).toEqual({ kind: 'decimal', enclosure: 'none' });
		expect(RESOLVED.level8).toEqual({ kind: 'lower-roman', enclosure: 'paren' });
	});
});

describe('リスト記号の装飾', () => {
	// 第 1〜第 4 階層の番号付きリスト。第 1 階層の `1.` もソースと同じ表記のウィジェットにする
	const NESTED_DOC = ['1. a', '2. b', '    1. c', '    2. d', '        1. e', '            1. f', '            2. g', '', 'end'].join('\n');
	// 4 行目 `    2. d` の行頭位置
	const LINE4      = NESTED_DOC.split('\n').slice(0, 3).join('\n').length + 1;

	it('階層ごとの採番ルールでラベルを出す', () => {
		// キャレットはリストの外。すべての記号をラベルにする
		const STATE = CreateListState(NESTED_DOC, NESTED_DOC.length);
		expect(CollectLabels(CollectLineDecorationEntries(STATE))).toEqual(['1.', '2.', '(1)', '(2)', '①', '(ア)', '(イ)']);
	});

	it('ラベルの幅は全角を 2、半角を 1 として見積もる', () => {
		expect(EstimateListLabelWidth('(iii)')).toBe(5);
		expect(EstimateListLabelWidth('(ア)')).toBe(4);
		expect(EstimateListLabelWidth('（１）')).toBe(6);
		expect(EstimateListLabelWidth('①')).toBe(2);
	});

	it('キャレットが行頭から記号の直後までにある項目だけ、ソースの数字のまま残す', () => {
		// 記号の直後（ピリオドの後ろ）のキャレット
		const AT_MARK  = CreateListState(NESTED_DOC, LINE4 + 6);
		expect(CollectLabels(CollectLineDecorationEntries(AT_MARK))).toEqual(['1.', '2.', '(1)', '①', '(ア)', '(イ)']);

		// 行頭のキャレット。インデントの前でも数字のまま
		const AT_START = CreateListState(NESTED_DOC, LINE4);
		expect(CollectLabels(CollectLineDecorationEntries(AT_START))).toEqual(['1.', '2.', '(1)', '①', '(ア)', '(イ)']);
	});

	it('キャレットが同じ行の本文にあるときは、ラベルを出したままにする', () => {
		// 本文の先頭（記号の後ろの空白の次）のキャレット
		const AT_BODY_START = CreateListState(NESTED_DOC, LINE4 + 7);
		expect(CollectLabels(CollectLineDecorationEntries(AT_BODY_START))).toEqual(['1.', '2.', '(1)', '(2)', '①', '(ア)', '(イ)']);

		// 本文の末尾のキャレット
		const AT_BODY_END   = CreateListState(NESTED_DOC, LINE4 + 8);
		expect(CollectLabels(CollectLineDecorationEntries(AT_BODY_END))).toEqual(['1.', '2.', '(1)', '(2)', '①', '(ア)', '(イ)']);
	});

	it('前の行を行末の改行まで選んだだけでは、次の行の記号をソースに戻さない', () => {
		// 3 行目の先頭から 4 行目の行頭までの範囲選択
		const STATE = EditorState.create({
			// 装飾を取る本文
			doc: NESTED_DOC,
			// 4 行目の行頭で終わる範囲選択
			selection: EditorSelection.range(LINE4 - 9, LINE4),
			// リストのノードを得る Markdown サポートと、既定の採番ルール
			extensions: [CreateTmsMarkdownSupport(), LIST_NUMBERING_FACET.of(ResolveListNumbering(null))]
		});
		expect(CollectLabels(CollectLineDecorationEntries(STATE))).toEqual(['1.', '2.', '(2)', '①', '(ア)', '(イ)']);
	});

	it('キャレット行の箇条書きでも、本文にキャレットがあれば • に置き換える', () => {
		// 箇条書き 1 行。キャレットは本文の末尾
		const STATE   = CreateListState('- item', 6);
		// 記号 `-` の位置への replace
		const BULLETS = CollectLineDecorationEntries(STATE).filter((entry) => entry.from === 0 && entry.to === 1 && entry.decoration.spec.widget);
		expect(BULLETS.length).toBe(1);
	});

	it('箇条書きの入れ子も階層に数える', () => {
		// 箇条書きの中の番号付き。番号付きは第 2 階層
		const DOC   = ['- a', '    1. b', '', 'end'].join('\n');
		// キャレットはリストの外
		const STATE = CreateListState(DOC, DOC.length);
		expect(CollectLabels(CollectLineDecorationEntries(STATE))).toEqual(['(1)']);
	});

	it('引用とコールアウトの中のリストもラベルにする', () => {
		// 通常の引用と、コールアウト本文の入れ子の番号付きリスト
		const DOC   = ['> 1. a', '>     1. b', '', '> [!note] title', '> 1. c', '>     2. d', '', 'end'].join('\n');
		// キャレットは引用の外
		const STATE = CreateListState(DOC, DOC.length);
		expect(CollectLabels(CollectLineDecorationEntries(STATE))).toEqual(['1.', '(1)', '1.', '(2)']);
	});

	it('兄弟で最も広いラベルを各項目のウィジェットに持たせ、幅をそろえる', () => {
		// 第 8 階層の 4 項目。(iii) が最も広い
		const DOC     = ['1. a', '    1. b', '        1. c', '            1. d', '                1. e', '                    1. f', '                        1. g', '                            1. h', '                            2. i', '                            3. j', '                            4. k', '', 'end'].join('\n');
		// キャレットはリストの外
		const STATE   = CreateListState(DOC, DOC.length);
		// 第 8 階層の項目のウィジェット。文書の上から順
		const WIDGETS = CollectLineDecorationEntries(STATE)
			.map((entry) => entry.decoration.spec.widget as LabelWidgetLike | undefined) // 番号ラベルのウィジェットを取り出す
			.filter((widget): widget is LabelWidgetLike => typeof widget?.LABEL === 'string' && /^\([ivx]+\)$/.test(widget.LABEL)); // 第 8 階層のローマ数字だけ
		expect(WIDGETS.map((widget) => widget.LABEL)).toEqual(['(i)', '(ii)', '(iii)', '(iv)']);
		expect(WIDGETS.map((widget) => widget.WIDEST)).toEqual(['(iii)', '(iii)', '(iii)', '(iii)']);
	});
});
