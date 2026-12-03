/**
 * 言語名の抽出、インラインコードの接頭辞、カタログ解決、本文範囲を検証する
 * 動的 import の完了は待たず、同期に決まる結果だけを見る
 * @file
 */
import { describe, expect, it } from 'vitest';
import { CollectInlineCodeContentRanges, ExtractCodeLanguageName, ParseInlineCodeLanguagePrefix, ResolveCodeLanguage, ResolveFencedCodeLanguage } from './codeLanguage';
import { EditorState } from '@codemirror/state';
import { syntaxTree } from '@codemirror/language';
import { CreateTmsMarkdownSupport } from './createTmsMarkdown';

/**
 * 文書中の最初の InlineCode ノードと、それを含む状態を返す
 * 実画面は使わず、TMS の Markdown サポートだけで構文木を作る
 * @param doc - 構文木を作る Markdown 本文
 * @returns state は生成した EditorState。node は最初の InlineCode。無いときは null
 */
function FindInlineCode(doc: string) {
	// 構文木を作る状態。選択は先頭
	const STATE                                          = EditorState.create({
		// 呼び出し側の本文
		doc,
		// インラインコードのノードを得る Markdown サポート
		extensions: [CreateTmsMarkdownSupport()]
	});
	// 最初の InlineCode。無ければ null のまま
	let found: import('@lezer/common').SyntaxNode | null = null;
	syntaxTree(STATE).iterate({
		/**
		 * 最初の InlineCode を見つけたら探索を止める
		 * @param ref - 走査中のノード
		 * @param ref.name - Lezer のノード名。InlineCode のときだけ node を採用する
		 * @param ref.node - 採用する構文ノード
		 * @returns InlineCode を見つけたとき false。それ以外は未指定で探索を続ける
		 */
		enter(ref) {
			// InlineCode の最初の 1 つだけを採用し、探索を止める
			if (ref.name === 'InlineCode') {
				// 採用するノード。2 件目は見ない
				found = ref.node;
				return false;
			}
		}
	});
	// 状態と、見つかったノード。ノードが無いときは null
	return {
		// 構文木を読む状態
		state: STATE,
		// 最初の InlineCode。無ければ null
		node: found
	};
}

describe('codeLanguage', () => {
	it('フェンス情報から先頭の言語名を取り出す', () => {
		expect(ExtractCodeLanguageName('javascript')).toBe('javascript');
		expect(ExtractCodeLanguageName('js title="app.js"')).toBe('js');
		expect(ExtractCodeLanguageName('  C#  ')).toBe('C#');
		expect(ExtractCodeLanguageName('')).toBe('');
	});

	it('インライン `{java}` は直後スペースなしでも解釈し、空白は prefixLength に含める', () => {
		expect(ParseInlineCodeLanguagePrefix('{java}String a = b;')).toEqual({
			language: 'java',
			prefixLength: 6
		});
		expect(ParseInlineCodeLanguagePrefix('{java} String a = b;')).toEqual({
			language: 'java',
			prefixLength: 7
		});
		expect(ParseInlineCodeLanguagePrefix('{javascript}   const a = b;')).toEqual({
			language: 'javascript',
			prefixLength: '{javascript}   '.length
		});
		expect(ParseInlineCodeLanguagePrefix('{java}\tcode')?.prefixLength).toBe(7);
		expect(ParseInlineCodeLanguagePrefix('   const a = b;')).toBeNull();
		expect(ParseInlineCodeLanguagePrefix('{c++}int x;')?.language).toBe('c++');
		expect(ParseInlineCodeLanguagePrefix('{c#}var x;')?.language).toBe('c#');
		expect(ParseInlineCodeLanguagePrefix('{ not}code')).toBeNull();
		expect(ParseInlineCodeLanguagePrefix('java code')).toBeNull();
	});

	it('Java / JavaScript / C# / PowerShell をカタログから解決する', () => {
		expect(ResolveCodeLanguage('java')?.name).toBe('Java');
		expect(ResolveCodeLanguage('js')?.name).toBe('JavaScript');
		expect(ResolveCodeLanguage('csharp')?.name).toBe('C#');
		expect(ResolveCodeLanguage('cs')?.name).toBe('C#');
		expect(ResolveCodeLanguage('c#')?.name).toBe('C#');
		expect(ResolveCodeLanguage('powershell')?.name).toBe('PowerShell');
		expect(ResolveCodeLanguage('mermaid')).toBeNull();
		expect(ResolveCodeLanguage('not-a-lang-xyz')).toBeNull();
	});

	it('mermaid フェンスは入れ子言語にしない', () => {
		expect(ResolveFencedCodeLanguage('mermaid')).toBeNull();
		expect(ResolveFencedCodeLanguage('javascript')?.name).toBe('JavaScript');
	});

	it('InlineCode の本文範囲を返す', () => {
		// インラインコードを探した状態とノード
		const { state: STATE, node: NODE } = FindInlineCode('x `{java}String a;` y');
		expect(NODE).not.toBeNull();
		// 言語接頭辞を除いた本文範囲。ノードが無いときは見ない
		const RANGES = CollectInlineCodeContentRanges(NODE!);
		expect(RANGES).toHaveLength(1);
		expect(STATE.doc.sliceString(RANGES[0]!.from, RANGES[0]!.to)).toBe('{java}String a;');
	});
});
