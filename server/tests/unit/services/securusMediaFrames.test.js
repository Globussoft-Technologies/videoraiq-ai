import { describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import ffmpeg from 'ffmpeg-static';
import { createSecurusMediaAssembler } from '../../../core/v2/NVR/securusMediaFrames.js';

const annexB = Buffer.from([0, 0, 0, 1, 0x65]);
function packet(data, type = 0xfd, codec = 2) {
  const header = Buffer.alloc(type === 0xfc || type === 0xfa ? 8 : 16);
  header.set([0, 0, 1, type, codec]);
  if (type === 0xfa) header.writeUInt16LE(data.length, 6);
  else header.writeUInt32LE(data.length, header.length - 4);
  return Buffer.concat([header, data]);
}

describe('Securus DVRIP media frame assembly', () => {
  it.each([2, 0x12])('preserves a large split keyframe for codec marker %s', codec => {
    const original = Buffer.concat([annexB, Buffer.alloc(90000, 0x55)]);
    const payload = packet(original, 0xfd, codec);
    const assembler = createSecurusMediaAssembler();
    expect(assembler.push(payload.subarray(0, 32768))).toEqual([]);
    expect(assembler.push(payload.subarray(32768, 65536))).toEqual([]);
    const [frame] = assembler.push(payload.subarray(65536));
    expect(frame.codec).toBe(codec === 2 ? 'h264' : 'hevc');
    expect(frame.data.equals(original)).toBe(true);
    assembler.finish();
  });
  it.each([1, 3, 4, 8, 12, 15, 16])('handles a header split after byte %s', split => {
    const payload = packet(annexB);
    const assembler = createSecurusMediaAssembler();
    expect(assembler.push(payload.subarray(0, split))).toEqual([]);
    expect(assembler.push(payload.subarray(split))[0].data).toEqual(annexB);
    assembler.finish();
  });
  it('handles unsplit frames, interframes, and multiple frames within one transport message', () => {
    const assembler = createSecurusMediaAssembler();
    const inter = Buffer.from([0, 0, 1, 0x41, 0x23]);
    const frames = assembler.push(Buffer.concat([packet(annexB), packet(inter, 0xfc)]));
    expect(frames).toEqual([{ data: annexB, codec: 'h264' }, { data: inter, codec: null }]);
    assembler.finish();
  });
  it('consumes audio without passing it to the video decoder', () => {
    const assembler = createSecurusMediaAssembler();
    const frames = assembler.push(Buffer.concat([packet(Buffer.alloc(160), 0xfa), packet(annexB)]));
    expect(frames).toEqual([{ data: annexB, codec: 'h264' }]);
    assembler.finish();
  });
  it('does not emit a partial frame at EOF or reuse it in another recording', () => {
    const assembler = createSecurusMediaAssembler();
    const payload = packet(Buffer.concat([annexB, Buffer.alloc(50000)]));
    expect(assembler.push(payload.subarray(0, 32768))).toEqual([]);
    expect(() => assembler.finish()).toThrow('Incomplete');
    expect(createSecurusMediaAssembler().push(packet(annexB))[0].data).toEqual(annexB);
  });
  it('rejects invalid frame sizes and invalid video data before decoder input', () => {
    const oversized = packet(annexB);
    oversized.writeUInt32LE(32 * 1024 * 1024, 12);
    expect(() => createSecurusMediaAssembler().push(oversized)).toThrow('length');
    expect(() => createSecurusMediaAssembler().push(packet(Buffer.alloc(32)))).toThrow('start code');
  });
  it('decodes a real H.264 keyframe larger than 32 KB after transport reassembly', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'securus-frame-test-'));
    try {
      const { stdout: original } = await promisify(execFile)(ffmpeg, [
        '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=15',
        '-frames:v', '1', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '12', '-f', 'h264', 'pipe:1',
      ], { encoding: 'buffer', windowsHide: true, maxBuffer: 4 * 1024 * 1024 });
      expect(original.length).toBeGreaterThan(32768);
      const payload = packet(original);
      const assembler = createSecurusMediaAssembler();
      const frames = [];
      for (let offset = 0; offset < payload.length; offset += 32768) {
        frames.push(...assembler.push(payload.subarray(offset, offset + 32768)));
      }
      assembler.finish();
      expect(frames).toHaveLength(1);
      expect(frames[0].data.equals(original)).toBe(true);
      const file = path.join(directory, 'reassembled.h264');
      await writeFile(file, frames[0].data);
      const { stderr } = await promisify(execFile)(ffmpeg, [
        '-hide_banner', '-loglevel', 'error', '-err_detect', 'explode', '-f', 'h264', '-i', file, '-f', 'null', '-',
      ], { windowsHide: true });
      expect(stderr).toBe('');
    } finally { await rm(directory, { recursive: true, force: true }); }
  }, 20000);
});
