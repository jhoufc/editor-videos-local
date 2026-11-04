import { describe, expect, it } from 'vitest';
import { formatUs, isMicroseconds, parseSecondsToUs } from '../../src/domain/time';

describe('parseSecondsToUs', () => {
  it('converte texto decimal sem erro de ponto flutuante', () => {
    expect(parseSecondsToUs('10.000000')).toBe(10_000_000);
    expect(parseSecondsToUs('0.1')).toBe(100_000);
    expect(parseSecondsToUs('2.002000')).toBe(2_002_000);
    expect(parseSecondsToUs('5')).toBe(5_000_000);
  });

  it('arredonda além de microssegundos', () => {
    expect(parseSecondsToUs('1.0000004')).toBe(1_000_000);
    expect(parseSecondsToUs('1.0000005')).toBe(1_000_001);
  });

  it('rejeita textos inválidos', () => {
    for (const bad of ['', 'N/A', '-1', '1e3', 'abc', '1.2.3']) {
      expect(parseSecondsToUs(bad)).toBeNull();
    }
  });
});

describe('isMicroseconds', () => {
  it('aceita apenas inteiros não negativos', () => {
    expect(isMicroseconds(0)).toBe(true);
    expect(isMicroseconds(1.5)).toBe(false);
    expect(isMicroseconds(-1)).toBe(false);
    expect(isMicroseconds(Number.NaN)).toBe(false);
    expect(isMicroseconds('1')).toBe(false);
  });
});

describe('formatUs', () => {
  it('formata minutos e horas', () => {
    expect(formatUs(0)).toBe('0:00.000');
    expect(formatUs(61_500_000)).toBe('1:01.500');
    expect(formatUs(3_600_000_000)).toBe('1:00:00.000');
  });
});
