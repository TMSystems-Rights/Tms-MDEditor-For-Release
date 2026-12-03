/**
 * HTML 表ブロックの判定と、表示前のサニタイズ結果を検証する
 * 本番の isHtmlTableBlock と sanitizeHtmlTable だけを呼び、DOM は作らない
 * @file
 */
import { describe, expect, it } from 'vitest';
import { IsHtmlTableBlock, SanitizeHtmlTable } from './htmlTable';

describe('htmlTable', () => {
	it('table で始まるブロックだけを表と判定する', () => {
		expect(IsHtmlTableBlock('<table><tr><td>A</td></tr></table>')).toBe(true);
		expect(IsHtmlTableBlock('  <TABLE><tr><td>A</td></tr></TABLE>')).toBe(true);
		expect(IsHtmlTableBlock('<p>table</p>')).toBe(false);
	});

	it('許可タグと colspan を残し script を落とす', () => {
		// 許可タグと colspan を残し、script と onclick を落とした表
		const HTML = SanitizeHtmlTable('<table><tr><th colspan="2" onclick="alert(1)">見出し</th></tr><tr><td>A<script>x()</script></td><td>B</td></tr></table>');
		expect(HTML).toContain('<table>');
		expect(HTML).toContain('colspan="2"');
		expect(HTML).not.toContain('onclick');
		expect(HTML).not.toContain('script');
		expect(HTML).toContain('見出し');
		expect(HTML).toContain('A');
		expect(HTML).toContain('B');
	});
});
