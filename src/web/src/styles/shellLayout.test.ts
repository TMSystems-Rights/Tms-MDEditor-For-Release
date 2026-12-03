/**
 * ペインとアウトラインのグリッド配置を、シェルの CSS から検証する
 * @file
 */

/* eslint-disable-next-line spaced-comment */
/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/** ペインとアウトラインの配置を読む CSS 本文 */
const SHELL_CSS = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'shell.css'), 'utf8');

describe('ペインエディタのスクロールレイアウト', () => {
	it('ホストと各ペインのEditorViewを高さ制約付きグリッドへ収める', () => {
		expect(SHELL_CSS).toMatch(/\.tms-mde-editor-host\s*\{[^}]*display:\s*grid;[^}]*grid-template-rows:\s*minmax\(0, 1fr\);/s);
		expect(SHELL_CSS).toMatch(/\.tms-mde-pane-editor-surface\s*\{[^}]*display:\s*grid;[^}]*grid-template-rows:\s*minmax\(0, 1fr\);/s);
		expect(SHELL_CSS).toMatch(/\.tms-mde-editor-host \.cm-scroller\s*\{[^}]*overflow:\s*auto;/s);
	});

	it('アウトラインを左右どちらにも配置できる', () => {
		expect(SHELL_CSS).toMatch(/\.tms-mde-workspace\s*\{[^}]*grid-template-areas:\s*'editor outline';/s);
		expect(SHELL_CSS).toMatch(/\.tms-mde-workspace\.is-outline-left\s*\{[^}]*grid-template-areas:\s*'outline editor';/s);
	});

	it('アウトライン一覧だけを縦スクロールさせる', () => {
		expect(SHELL_CSS).toMatch(/\.tms-mde-outline-panel\s*\{[^}]*grid-template-rows:\s*auto minmax\(0, 1fr\);/s);
		expect(SHELL_CSS).toMatch(/\.tms-mde-outline-list\s*\{[^}]*overflow-y:\s*auto;/s);
	});

	it('アウトライン境界をドラッグできるリサイズハンドルを表示する', () => {
		expect(SHELL_CSS).toMatch(/\.tms-mde-outline-panel\s*\{[^}]*width:\s*var\(--tms-mde-outline-width, 300px\);/s);
		expect(SHELL_CSS).toMatch(/\.tms-mde-outline-resizer\s*\{[^}]*cursor:\s*col-resize;/s);
		expect(SHELL_CSS).toContain('.tms-mde-workspace.is-outline-left .tms-mde-outline-resizer');
	});

	it('アウトライン階層にインデント用の縦線を表示する', () => {
		expect(SHELL_CSS).toMatch(/\.tms-mde-outline-list\s*\{[^}]*--tms-mde-outline-indent:/s);
		expect(SHELL_CSS).toMatch(/\.tms-mde-outline-row::before\s*\{[^}]*repeating-linear-gradient/s);
		expect(SHELL_CSS).toContain('.tms-mde-outline-twist');
		expect(SHELL_CSS).toContain('.tms-mde-outline-fold-all');
	});

	it('タブバーを横スクロール可能にし、各タブは縮めない', () => {
		expect(SHELL_CSS).toMatch(/\.tms-mde-pane-tab-bar-wrap\s*\{[^}]*min-width:\s*0;/s);
		expect(SHELL_CSS).toMatch(/\.tms-mde-pane-tab-bar\s*\{[^}]*min-width:\s*0;[^}]*overflow-x:\s*auto;/s);
		expect(SHELL_CSS).toMatch(/\.tms-mde-tab\s*\{[^}]*flex:\s*0 0 auto;/s);
	});

	it('タブの挿入位置を左右のマーカーで表示する', () => {
		expect(SHELL_CSS).toContain('.tms-mde-tab.is-tab-drop-before::before');
		expect(SHELL_CSS).toContain('.tms-mde-tab.is-tab-drop-after::after');
		expect(SHELL_CSS).toMatch(/\.tms-mde-tab\.is-tab-drop-before::before\s*\{[^}]*left:\s*-3px;/s);
		expect(SHELL_CSS).toMatch(/\.tms-mde-tab\.is-tab-drop-after::after\s*\{[^}]*right:\s*-3px;/s);
	});

	it('タブバー空白のダブルクリック用にテキスト選択を無効化する', () => {
		expect(SHELL_CSS).toMatch(/\.tms-mde-pane-tab-bar-wrap\s*\{[^}]*user-select:\s*none;/s);
	});

	it('開いているタブの背景をアクセント色で塗り、題名を太字にする', () => {
		expect(SHELL_CSS).toMatch(/\.tms-mde-tab\.is-active\s*\{[^}]*background:\s*color-mix\(in srgb, var\(--tms-mde-color-primary\) 28%, var\(--tms-mde-color-surface\)\);[^}]*font-weight:\s*bold;/s);
	});

	it('ホバーでタブ背景の濃さを変える', () => {
		expect(SHELL_CSS).toMatch(/\.tms-mde-tab:hover\s*\{[^}]*background:\s*color-mix\(in srgb, var\(--tms-mde-color-primary\) 16%, var\(--tms-mde-color-bg\)\);/s);
		expect(SHELL_CSS).toMatch(/\.tms-mde-tab\.is-active:hover\s*\{[^}]*background:\s*color-mix\(in srgb, var\(--tms-mde-color-primary\) 42%, var\(--tms-mde-color-surface\)\);/s);
	});

	it('空行の行末記号をBRの次行へ流さない', () => {
		// 空行の行末記号。BR だけの行と、その ::after の両方が対象
		const EMPTY_EOL_LINE = '.cm-eol-marker-line:has(> br:only-child)';
		expect(SHELL_CSS).toContain(`${EMPTY_EOL_LINE} {`);
		expect(SHELL_CSS).toContain(`${EMPTY_EOL_LINE}::after {`);
		expect(SHELL_CSS).toMatch(/\.cm-eol-marker-line:has\(> br:only-child\)::after\s*\{[^}]*position:\s*absolute;[^}]*top:\s*50%;/s);
	});
});
