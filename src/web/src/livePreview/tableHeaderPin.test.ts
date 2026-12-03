/**
 * 表見出しを留める移動量と、データ行が裏に入ったかの判定を検証する
 * CSS は読み取り専用で、スクロールする DOM は作らない
 * @file
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { BuildTableHeaderPinFrames, IsTableHeaderCovering, ResolveTableHeaderPinSpan, type TableHeaderPinFrame } from './tableHeaderPin';

/**
 * 見出し固定のクラス名が載っているかを見る、ライブプレビュー CSS
 * テスト中は読み取るだけで、書き換えない
 */
const LIVE_PREVIEW_CSS = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../styles/livePreview.css'), 'utf8');

/**
 * キーフレームをスクロール位置で線形補間する
 * @param frames - キーフレーム
 * @param scroll - スクロール量
 * @param maxScroll - 最大スクロール量
 * @returns translateY
 */
function TranslateAt(frames: TableHeaderPinFrame[], scroll: number, maxScroll: number): number {
	// スクロール位置を 0〜1 に正規化した割合。maxScroll が 0 のときは無限大になり得る
	const PROGRESS = scroll / maxScroll;
	// 先頭キーフレーム。配列が空なら undefined
	const FIRST    = frames[0];
	// 末尾キーフレーム。1 件なら first と同じ
	const LAST     = frames[frames.length - 1];
	// 端が欠けるか、割合が先頭以下のときは先頭の移動量。空配列は 0
	if (!FIRST || !LAST || PROGRESS <= FIRST.offset) {
		return FIRST?.translateY ?? 0;
	}

	for (let index = 1; index < frames.length; index += 1) {
		// 区間の手前。欠けるとこの区間は使わない
		const PREV = frames[index - 1];
		// 区間の奥。割合がこれを超えたら次の区間へ進む
		const NEXT = frames[index];
		// 両端が揃い、割合が next 以下の区間だけ補間する。どちらか欠けると進まない
		if (!PREV || !NEXT || PROGRESS > NEXT.offset) {
			continue;
		}

		// 区間内の割合。0 が prev、1 が next
		const RATIO = (PROGRESS - PREV.offset) / (NEXT.offset - PREV.offset);
		return PREV.translateY + RATIO * (NEXT.translateY - PREV.translateY);
	}

	return LAST.translateY;
}

describe('表見出しの固定', () => {
	it('見出しへ到達するまではずらさず、通過した量だけ下げ、表の下端で止める', () => {
		// 見出しの文書上端。ここより手前では移動量 0
		const HEADER_DOC_TOP = 200;
		// 表の下端で止まる移動量。これを超えて下げない
		const MAX_TRAVEL     = 80;
		// 補間に使うスクロールの最大。0 だと固定しない
		const MAX_SCROLL     = 1000;
		// 到達前・通過中・下端のキーフレーム
		const FRAMES         = BuildTableHeaderPinFrames(HEADER_DOC_TOP, MAX_TRAVEL, MAX_SCROLL);
		expect(TranslateAt(FRAMES, 100, MAX_SCROLL)).toBe(0);
		expect(TranslateAt(FRAMES, 200, MAX_SCROLL)).toBe(0);
		expect(TranslateAt(FRAMES, 230, MAX_SCROLL)).toBeCloseTo(30);
		expect(TranslateAt(FRAMES, 280, MAX_SCROLL)).toBeCloseTo(80);
		expect(TranslateAt(FRAMES, 600, MAX_SCROLL)).toBeCloseTo(80);
	});

	it('データ行が見出しの裏に入ったときだけ仕切りを出す', () => {
		expect(IsTableHeaderCovering(100, 200, 0)).toBe(false);
		expect(IsTableHeaderCovering(201, 200, 0)).toBe(true);
		expect(IsTableHeaderCovering(100, 200, 8)).toBe(true);
	});

	it('文書先頭の表は最初からスクロール量だけ下げ、最大量で止める', () => {
		// 文書先頭の表。最初からスクロール量だけ下げ、40 で止まる
		const FRAMES = BuildTableHeaderPinFrames(0, 40, 500);
		expect(TranslateAt(FRAMES, 0, 500)).toBe(0);
		expect(TranslateAt(FRAMES, 25, 500)).toBeCloseTo(25);
		expect(TranslateAt(FRAMES, 400, 500)).toBeCloseTo(40);
	});

	it('表の枠が縦スクロールするときは、見える高さだけ見出しを動かす', () => {
		// 枠が縦スクロールするときの固定範囲。見える高さだけ動く
		const SPAN = ResolveTableHeaderPinSpan(true, 500, 240, 80, 40, 2000);
		// 文書上端と、見える範囲での移動上限
		expect(SPAN).toEqual({
			// 見出しの文書上端。引数の表位置
			headerDocTop: 500,
			// 見える高さから見出し高を引いた移動量
			maxTravel: 200
		});
		// その範囲のキーフレーム。スクロール最大は枠より大きい
		const FRAMES = BuildTableHeaderPinFrames(SPAN.headerDocTop, SPAN.maxTravel, 3000);
		expect(TranslateAt(FRAMES, 500, 3000)).toBeCloseTo(0);
		expect(TranslateAt(FRAMES, 560, 3000)).toBeCloseTo(60);
		expect(TranslateAt(FRAMES, 900, 3000)).toBeCloseTo(200);
	});

	it('列選択の余白があるときは、その上端から留め、見出し自身の移動量は増やさない', () => {
		// 余白 26px。基準は見出しより前。移動量は見出しの高さだけを除いたまま
		expect(ResolveTableHeaderPinSpan(false, 100, 400, 120, 36, 700, 26)).toEqual({
			// 見出し 120 から余白を引いた位置。文書先頭より前にはしない
			headerDocTop: 94,
			// 余白を足さない移動量。700 - 120 - 36
			maxTravel: 544
		});
		// 見出しが余白より文書先頭に近いときは、基準を 0 で止める
		expect(ResolveTableHeaderPinSpan(false, 0, 400, 10, 36, 700, 26).headerDocTop).toBe(0);
	});

	it('枠内スクロールで列選択が出ているときは、見える高さから余白も引く', () => {
		// 枠内スクロール。基準は枠の上端のまま。移動量だけ余白分短い
		expect(ResolveTableHeaderPinSpan(true, 500, 240, 80, 40, 2000, 26)).toEqual({
			// 基準は枠の上端。見出し位置は使わない
			headerDocTop: 500,
			// 見える高さから見出しと余白を引いた量。240 - 40 - 26
			maxTravel: 174
		});
	});

	it('文書スクロールでは列選択が上端に着いてから、見出しはその余白分だけ下に残る', () => {
		// 見出し 500、余白 26、表の下端 2000、見出し高 40
		const SPAN   = ResolveTableHeaderPinSpan(false, 0, 800, 500, 40, 2000, 26);
		// 補間に使う最大スクロール。表より大きい
		const FRAMES = BuildTableHeaderPinFrames(SPAN.headerDocTop, SPAN.maxTravel, 3000);
		expect(TranslateAt(FRAMES, 474, 3000)).toBeCloseTo(0);
		expect(TranslateAt(FRAMES, 500, 3000)).toBeCloseTo(26);
		expect(TranslateAt(FRAMES, 600, 3000)).toBeCloseTo(126);
	});

	it('表の枠が縦スクロールしないときは、表の下端まで見出しを動かす', () => {
		// 縦スクロールしない表の固定範囲。下端まで動ける
		expect(ResolveTableHeaderPinSpan(false, 100, 400, 120, 36, 700)).toEqual({
			// 見出しの文書上端。スクロールしないときは見出し位置
			headerDocTop: 120,
			// 表の下端まで動ける量
			maxTravel: 544
		});
	});

	it('スクロールできないときと、見出しが表より高いときは固定しない', () => {
		expect(BuildTableHeaderPinFrames(10, 40, 0)).toEqual([]);
		expect(BuildTableHeaderPinFrames(10, 0, 400)).toEqual([]);
	});

	it('見出し背景は不透明で、固定セルは選択より後の規則で手前に置く', () => {
		expect(LIVE_PREVIEW_CSS).toMatch(/\.cm-md-table th\s*\{[^}]*background:\s*#253c45;/);
		expect(LIVE_PREVIEW_CSS).not.toMatch(/background:\s*#253c45ed/);
		// 選択規則の位置。見つからなければ -1
		const SELECTED_AT = LIVE_PREVIEW_CSS.indexOf('.cm-md-table-cell-selected');
		// 固定セル規則の位置。選択より後ろなら手前に描く
		const PIN_AT      = LIVE_PREVIEW_CSS.indexOf('.cm-md-table-pin-cell');
		expect(SELECTED_AT).toBeGreaterThan(-1);
		expect(PIN_AT).toBeGreaterThan(SELECTED_AT);
		expect(LIVE_PREVIEW_CSS).toMatch(/\.cm-md-table-pin-cell\s*\{[^}]*position:\s*sticky;/);
		expect(LIVE_PREVIEW_CSS).toMatch(/\.cm-md-table-pin-cell\s*\{[^}]*top:\s*0;/);
		expect(LIVE_PREVIEW_CSS).toMatch(/\.cm-md-table-structure-column-band\s*\{[^}]*position:\s*sticky;/);
		expect(LIVE_PREVIEW_CSS).toMatch(/\.cm-md-table-structure-column-band\s*\{[^}]*top:\s*-26px;/);
		expect(LIVE_PREVIEW_CSS).toMatch(/\.cm-md-table-structure-column-band\s*\{[^}]*margin-top:\s*-26px;/);
		expect(LIVE_PREVIEW_CSS).toMatch(/\.cm-md-table-structure-column-band\s*\{[^}]*height:\s*26px;/);
		expect(LIVE_PREVIEW_CSS).toMatch(/\.cm-md-table-structure-column-band\s*\{[^}]*background-color:\s*var\(--tms-mde-color-bg\);/);
		expect(LIVE_PREVIEW_CSS).toMatch(/\.cm-md-table-structure-column-band\s*\{[^}]*background-image:\s*linear-gradient\(var\(--tms-mde-color-active-line\),\s*var\(--tms-mde-color-active-line\)\);/);
		expect(LIVE_PREVIEW_CSS).toMatch(/\.cm-md-table-structure-row-head\s*\{[^}]*position:\s*sticky;/);
		expect(LIVE_PREVIEW_CSS).toMatch(/\.cm-md-table-structure-row-head\s*\{[^}]*top:\s*0;/);
		expect(LIVE_PREVIEW_CSS).toMatch(/\.cm-md-table-structure-row-head\s*\{[^}]*background-color:\s*var\(--tms-mde-color-bg\);/);
		expect(LIVE_PREVIEW_CSS).toMatch(/\.cm-md-table-structure-row-head\s*\{[^}]*background-image:\s*linear-gradient\(var\(--tms-mde-color-active-line\),\s*var\(--tms-mde-color-active-line\)\);/);
		expect(LIVE_PREVIEW_CSS).not.toMatch(/cm-md-table-structure-controls-visible \.cm-md-table-pin-cell\s*\{[^}]*top:\s*26px;/);
		expect(LIVE_PREVIEW_CSS).toMatch(/\.cm-md-table-pin-cell\s*\{[^}]*z-index:\s*2;/);
		expect(LIVE_PREVIEW_CSS).toMatch(/\.cm-md-table-pin-cell::before\s*\{[^}]*top:\s*-3px;/);
		expect(LIVE_PREVIEW_CSS).toMatch(/\.cm-md-table-pin-cell::after\s*\{[^}]*height:\s*22px;/);
		expect(LIVE_PREVIEW_CSS).toMatch(/#7dcec8/);
		expect(LIVE_PREVIEW_CSS).toMatch(/\.cm-md-table-pin-covering::after\s*\{[^}]*opacity:\s*1;/);
	});
});
