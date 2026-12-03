/**
 * 範囲選択の CSS 変数と、選択レイヤーの重なりを検証する
 * @file
 */

/* eslint-disable-next-line spaced-comment */
/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/** このテストファイルがある styles ディレクトリ */
const STYLES_DIR = dirname(fileURLToPath(import.meta.url));

describe('範囲選択の CSS 変数', () => {
	// 色と透過度の変数を読む CSS 本文。テスト中は書き換えない
	const BASE_CSS         = readFileSync(join(STYLES_DIR, 'base.css'), 'utf8');
	// 選択レイヤーの重なりを読む CSS 本文。テスト中は書き換えない
	const SHELL_CSS        = readFileSync(join(STYLES_DIR, 'shell.css'), 'utf8');
	// ライブプレビュー側の選択スタイルを読む CSS 本文。テスト中は書き換えない
	const LIVE_PREVIEW_CSS = readFileSync(join(STYLES_DIR, 'livePreview.css'), 'utf8');

	it('色と透過度を CSS 変数として公開する', () => {
		expect(BASE_CSS).toContain('--tms-mde-color-selection:');
		expect(BASE_CSS).not.toContain('--tms-mde-color-selection-rgb:');
		expect(BASE_CSS).toContain('--tms-mde-selection-opacity:');
		expect(BASE_CSS).toContain('--tms-mde-selection-opacity-focused:');
		expect(BASE_CSS).toContain('color-mix(in srgb, var(--tms-mde-color-selection)');
		expect(BASE_CSS).toContain('calc(var(--tms-mde-selection-opacity) * 100%)');
		expect(BASE_CSS).toContain('--tms-mde-selection-layer-z-index: 1');
	});

	it('選択レイヤーを行背景より前面に描画する', () => {
		expect(SHELL_CSS).toContain('.cm-layer.cm-selectionLayer');
		expect(SHELL_CSS).toContain('z-index: var(--tms-mde-selection-layer-z-index) !important');
		expect(SHELL_CSS).toContain('pointer-events: none');
	});

	it('キャレット色は color-mix より前に定義する', () => {
		// :root、ダーク、ライトの 3 ブロック。キャレット変数が color-mix より前かを見る
		const BLOCKS = [BASE_CSS.slice(BASE_CSS.indexOf(':root {'), BASE_CSS.indexOf('body.tms-mde-theme-dark')), BASE_CSS.slice(BASE_CSS.indexOf('body.tms-mde-theme-dark'), BASE_CSS.indexOf('body.tms-mde-theme-light')), BASE_CSS.slice(BASE_CSS.indexOf('body.tms-mde-theme-light'))];

		BLOCKS.forEach((block) => {
			// キャレット色の定義位置。見つからなければ -1
			const CARET_AT = block.indexOf('--tms-mde-color-caret:');
			// color-mix の定義位置。キャレット変数より後ろであることを見る
			const MIX_AT   = block.indexOf('color-mix(');
			expect(CARET_AT).toBeGreaterThan(-1);
			expect(MIX_AT).toBeGreaterThan(-1);
			expect(CARET_AT).toBeLessThan(MIX_AT);
		});
	});

	it('描画キャレットを選択レイヤーより前面に固定しネイティブキャレットを隠す', () => {
		expect(BASE_CSS).toContain('--tms-mde-caret-layer-z-index: 150');
		expect(SHELL_CSS).toContain('.cm-layer.cm-cursorLayer');
		expect(SHELL_CSS).toContain('z-index: var(--tms-mde-caret-layer-z-index) !important');
		expect(SHELL_CSS).toContain('caret-color: transparent !important');
		expect(SHELL_CSS).toContain('border-left-color: var(--tms-mde-color-caret) !important');
	});

	it('表セル選択は縞模様より後に定義し、選択色で範囲を示す', () => {
		// 縞模様の定義位置。選択色はこの後ろに無いと上書きされる
		const ZEBRA_AT    = LIVE_PREVIEW_CSS.indexOf('.cm-md-table tr:nth-child(even) td');
		// セル選択の最後の定義位置。縞模様より後ろであることを見る
		const SELECTED_AT = LIVE_PREVIEW_CSS.lastIndexOf('cm-md-table-cell-selected');
		expect(ZEBRA_AT).toBeGreaterThan(-1);
		expect(SELECTED_AT).toBeGreaterThan(ZEBRA_AT);
		expect(LIVE_PREVIEW_CSS).toContain('tr:nth-child(even) td.cm-md-table-cell-selected');
		expect(LIVE_PREVIEW_CSS).toContain('var(--tms-mde-color-selection)');
		expect(LIVE_PREVIEW_CSS).toContain('cm-md-table-sel-n');
	});

	it('行番号ガターを CM ライト既定色ではなくテーマ変数で塗る', () => {
		expect(SHELL_CSS).toContain('.cm-editor .cm-gutters');
		expect(SHELL_CSS).toContain('background-color: var(--tms-mde-color-surface) !important');
		expect(SHELL_CSS).toContain('.cm-editor .cm-gutterElement');
		expect(SHELL_CSS).toContain('color: var(--tms-mde-color-text-muted) !important');
		expect(SHELL_CSS).toContain('.cm-editor .cm-activeLineGutter');
		expect(SHELL_CSS).toContain('background-color: var(--tms-mde-color-active-line) !important');
	});
});
