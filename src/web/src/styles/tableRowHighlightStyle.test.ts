/**
 * 表の行ハイライトの色の変数と、アイコンを表示モードだけに出す規則を、エディタと書き出しの CSS で検証する
 * @file
 */

/* eslint-disable-next-line spaced-comment */
/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { EXPORT_PREVIEW_CSS, EXPORT_THEME_DARK_CSS, EXPORT_THEME_LIGHT_CSS } from '../export/exportCss';

/** このテストファイルがある styles ディレクトリ */
const STYLES_DIR = dirname(fileURLToPath(import.meta.url));

/** 行ハイライトの種類。行マーカーの要素名の末尾と同じ */
const KINDS = ['success', 'warn', 'error', 'info'] as const;

/** 種類ごとに、行の背景と、左端の線とアイコンの色の 2 つずつある色の変数名 */
const COLOR_VARIABLES = KINDS.flatMap((kind) => [`--tms-mde-color-table-row-${kind}-bg:`, `--tms-mde-color-table-row-${kind}-accent:`]);

describe('表の行ハイライトの CSS', () => {
	// テーマ変数を読む CSS 本文。テスト中は書き換えない
	const BASE_CSS         = readFileSync(join(STYLES_DIR, 'base.css'), 'utf8');
	// 表の見た目を読む CSS 本文。テスト中は書き換えない
	const LIVE_PREVIEW_CSS = readFileSync(join(STYLES_DIR, 'livePreview.css'), 'utf8');

	it('色の変数を、ライト、ダーク、明示のライトの 3 つのテーマすべてで定義する', () => {
		COLOR_VARIABLES.forEach((name) => {
			expect(BASE_CSS.split(name).length - 1).toBe(3);
		});
	});

	it('エディタは、種類ごとにアイコンを決め、選択ヘッダーを出していない表だけに出す', () => {
		KINDS.forEach((kind) => {
			expect(LIVE_PREVIEW_CSS).toContain(`tr.tms-highlight-row-${kind} {`);
		});
		expect(LIVE_PREVIEW_CSS).toContain("--tms-mde-table-row-icon: '\\2713';");
		expect(LIVE_PREVIEW_CSS).toContain("div.cm-md-table-wrap:not(.cm-md-table-structure-controls-visible) tr[class*='tms-highlight-row-']>td[data-table-column='0']:not(.cm-md-table-cell-editing)::before {");
		expect(LIVE_PREVIEW_CSS).toContain('content: var(--tms-mde-table-row-icon);');
		// 行の疑似要素は表の 1 列分を占めてセルを右へずらすため、行には付けない
		expect(LIVE_PREVIEW_CSS).not.toContain("tr[class*='tms-highlight-row-']::before");
	});

	it('書き出しは、両テーマの色の変数とアイコンの規則を持つ', () => {
		COLOR_VARIABLES.forEach((name) => {
			expect(EXPORT_THEME_LIGHT_CSS).toContain(name);
			expect(EXPORT_THEME_DARK_CSS).toContain(name);
		});
		expect(EXPORT_PREVIEW_CSS).toContain('--tms-mde-table-row-icon: "\\2713";');
		expect(EXPORT_PREVIEW_CSS).toContain('content: var(--tms-mde-table-row-icon);');
	});
});
