import { describe, expect, it } from 'vitest';
import { ffprobeArgs, parseFfprobeOutput, parseRational } from '../../src/adapters/ffmpeg/ffprobe';

const videoOutput = {
  streams: [
    {
      codec_type: 'video',
      codec_name: 'h264',
      width: 1280,
      height: 720,
      avg_frame_rate: '30000/1001',
      r_frame_rate: '30000/1001',
    },
    { codec_type: 'audio', codec_name: 'aac' },
  ],
  format: { duration: '12.345678', format_name: 'mov,mp4,m4a,3gp,3g2,mj2' },
};

describe('parseFfprobeOutput', () => {
  it('extrai vídeo com áudio', () => {
    expect(parseFfprobeOutput(JSON.stringify(videoOutput))).toEqual({
      ok: true,
      value: {
        kind: 'video',
        durationUs: 12_345_678,
        width: 1280,
        height: 720,
        fps: { num: 30000, den: 1001 },
        audio: true,
        videoCodec: 'h264',
        audioCodec: 'aac',
        formatName: 'mov,mp4,m4a,3gp,3g2,mj2',
      },
    });
  });

  it('trata áudio com capa embutida como áudio', () => {
    const out = {
      streams: [
        { codec_type: 'audio', codec_name: 'mp3' },
        {
          codec_type: 'video',
          codec_name: 'mjpeg',
          width: 500,
          height: 500,
          disposition: { attached_pic: 1 },
        },
      ],
      format: { duration: '3.0' },
    };
    expect(parseFfprobeOutput(JSON.stringify(out))).toMatchObject({
      ok: true,
      value: { kind: 'audio', audio: true },
    });
  });

  it.each([
    ['JSON inválido', 'nope', 'FFPROBE_BAD_OUTPUT'],
    ['sem streams', JSON.stringify({ streams: [], format: { duration: '1' } }), 'MEDIA_NO_STREAMS'],
    [
      'sem duração',
      JSON.stringify({ ...videoOutput, format: { duration: 'N/A' } }),
      'MEDIA_NO_DURATION',
    ],
    [
      'duração zero',
      JSON.stringify({ ...videoOutput, format: { duration: '0.000' } }),
      'MEDIA_NO_DURATION',
    ],
    [
      'vídeo sem dimensões',
      JSON.stringify({ streams: [{ codec_type: 'video' }], format: { duration: '1' } }),
      'MEDIA_NO_DIMENSIONS',
    ],
  ])('rejeita %s', (_label, text, code) => {
    expect(parseFfprobeOutput(text)).toMatchObject({ ok: false, error: { code } });
  });
});

describe('parseRational', () => {
  it('aceita frações positivas e rejeita 0/0', () => {
    expect(parseRational('25/1')).toEqual({ num: 25, den: 1 });
    expect(parseRational('0/0')).toBeUndefined();
    expect(parseRational('abc')).toBeUndefined();
  });
});

describe('ffprobeArgs', () => {
  it('passa o caminho como argumento separado, sem shell', () => {
    const tricky = 'C:\\pasta & del\\"x".mp4';
    const args = ffprobeArgs(tricky);
    expect(args.at(-1)).toBe(tricky);
    expect(args.at(-2)).toBe('-i');
  });
});
