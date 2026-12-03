/**
 * タブ名、ウィンドウ名、改行ラベルと、大ファイル判定を確認する
 * @file
 */
import { describe, expect, it } from 'vitest';
import { AnalyzeEol, BuildTabTitle, BuildWindowTitle, FormatEolLabel, IsLargeFile, NormalizeEol } from './format';

describe('format utils', () => {
	it('builds tab title from file path', () => {
		expect(BuildTabTitle('C:\\docs\\sample.md')).toBe('sample.md');
		expect(BuildTabTitle(null)).toBe('無題');
	});

	it('builds window title with dirty mark', () => {
		expect(BuildWindowTitle('sample.md', true)).toBe('*sample.md - TMS-MDEditor');
		expect(BuildWindowTitle('sample.md', false)).toBe('sample.md - TMS-MDEditor');
	});

	it('builds window title from full path when available', () => {
		expect(BuildWindowTitle('sample.md', false, 'C:\\docs\\sample.md')).toBe('C:\\docs\\sample.md - TMS-MDEditor');
		expect(BuildWindowTitle('sample.md', true, 'C:\\docs\\sample.md')).toBe('*C:\\docs\\sample.md - TMS-MDEditor');
	});

	it('formats mixed eol label', () => {
		expect(FormatEolLabel('crlf', true)).toBe('CRLF(混在)');
	});

	it('normalizes mixed eol to lf', () => {
		expect(NormalizeEol('a\r\nb\nc', 'lf')).toBe('a\nb\nc');
	});

	it('detects large file by threshold', () => {
		expect(IsLargeFile(2_112_033, 2 * 1024 * 1024)).toBe(true);
		expect(IsLargeFile(undefined, 2 * 1024 * 1024)).toBe(false);
	});

	it('detects mixed eol', () => {
		expect(AnalyzeEol('a\r\nb\nc')).toEqual({
			// 先に現れた改行。CRLF が主
			primary: 'crlf',
			// LF も混ざる。主だけでは表せない
			mixed: true
		});
	});
});
