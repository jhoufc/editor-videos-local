import { describe, expect, it } from 'vitest';
import { commit, createHistory, redo, undo } from '../../src/domain/history';
import {
  formatTimecode,
  frameContaining,
  frameToUs,
  nearestFrame,
  snapToFrame,
} from '../../src/domain/time';
import { pxDeltaToTime, pxToTime, rulerStepUs, timeToPx } from '../../src/domain/timeline-scale';

describe('history (CA-009, CA-002-07)', () => {
  it('desfaz e refaz; nova edição descarta o ramo de refazer', () => {
    let h = createHistory('a');
    h = commit(h, 'b');
    h = commit(h, 'c');
    h = undo(h);
    expect(h.present).toBe('b');
    h = redo(h);
    expect(h.present).toBe('c');
    h = undo(undo(h));
    h = commit(h, 'x');
    expect(h.present).toBe('x');
    expect(h.future).toEqual([]);
    expect(redo(h)).toBe(h);
    expect(h.past).toEqual(['a']);
  });

  it('respeita o limite e ignora commit sem mudança', () => {
    let h = createHistory(0);
    for (let i = 1; i <= 10; i++) h = commit(h, i, 3);
    expect(h.past).toEqual([7, 8, 9]);
    expect(commit(h, h.present)).toBe(h);
    expect(undo(createHistory(1))).toEqual(createHistory(1));
  });
});

describe('grade de quadros', () => {
  const fps30 = { num: 30, den: 1 };
  const ntsc = { num: 30000, den: 1001 };

  it('converte quadros sem acumular erro em 29,97 fps', () => {
    expect(frameToUs(30, fps30)).toBe(1_000_000);
    expect(frameToUs(30000, ntsc)).toBe(1_001_000_000);
    for (const i of [0, 1, 999, 107892]) {
      expect(nearestFrame(frameToUs(i, ntsc), ntsc)).toBe(i);
      expect(frameContaining(frameToUs(i, ntsc), ntsc)).toBe(i);
    }
  });

  it('snap e quadro que contém', () => {
    expect(snapToFrame(40_000, fps30)).toBe(33_333);
    expect(snapToFrame(50_001, fps30)).toBe(66_667);
    expect(frameContaining(66_666, fps30)).toBe(1);
    expect(frameContaining(66_667, fps30)).toBe(2);
  });

  it('timecode HH:MM:SS:FF', () => {
    expect(formatTimecode(0, fps30)).toBe('00:00:00:00');
    expect(formatTimecode(frameToUs(31, fps30), fps30)).toBe('00:00:01:01');
    expect(formatTimecode(frameToUs(25 * 61 + 24, { num: 25, den: 1 }), { num: 25, den: 1 })).toBe(
      '00:01:01:24',
    );
  });
});

describe('escala da timeline', () => {
  it('converte ida e volta e nunca produz tempo negativo', () => {
    const scale = { pxPerSecond: 80 };
    expect(timeToPx(2_500_000, scale)).toBe(200);
    expect(pxToTime(200, scale)).toBe(2_500_000);
    expect(pxToTime(-50, scale)).toBe(0);
    expect(pxDeltaToTime(-40, scale)).toBe(-500_000);
  });

  it('tempo independe de zoom: a mesma posição em escalas diferentes', () => {
    const t = 3_210_000;
    for (const pxPerSecond of [5, 37, 80, 600]) {
      expect(
        Math.abs(pxToTime(timeToPx(t, { pxPerSecond }), { pxPerSecond }) - t),
      ).toBeLessThanOrEqual(1);
    }
  });

  it('passo da régua mantém espaçamento legível', () => {
    expect(rulerStepUs({ pxPerSecond: 80 })).toBe(1_000_000);
    expect(rulerStepUs({ pxPerSecond: 600 })).toBe(200_000);
    expect(rulerStepUs({ pxPerSecond: 5 })).toBe(30_000_000);
  });
});
