const MAX_FRAME_BYTES = 16 * 1024 * 1024;

/** DVRIP messages are transport chunks, not necessarily complete video frames. */
export function createSecurusMediaAssembler() {
  let buffered = Buffer.alloc(0);
  let frame = null;

  return {
    push(payload) {
      if (!Buffer.isBuffer(payload)) throw new Error('Invalid Securus media payload');
      if (buffered.length + payload.length > MAX_FRAME_BYTES + 16) {
        throw new Error('Securus media frame exceeds the size limit');
      }
      buffered = Buffer.concat([buffered, payload]);
      const frames = [];
      for (;;) {
        if (!frame) {
          if (buffered.length < 4) break;
          const type = buffered[3];
          if (buffered[0] !== 0 || buffered[1] !== 0 || buffered[2] !== 1
              || ![0xfc, 0xfd, 0xfe, 0xf0, 0xfa, 0xf9].includes(type)) {
            throw new Error('Invalid Securus media frame header');
          }
          // Securus FD/FE keyframes have a 16-byte header; FC interframes
          // have an 8-byte header. Non-video packets, including 0xF0 on
          // some recorders, carry a 16-bit length in the 8-byte header.
          const keyframe = type === 0xfd || type === 0xfe;
          const headerSize = keyframe ? 16 : 8;
          if (buffered.length < headerSize) break;
          const video = [0xfc, 0xfd, 0xfe].includes(type);
          const length = keyframe ? buffered.readUInt32LE(12)
            : video ? buffered.readUInt32LE(4) : buffered.readUInt16LE(6);
          if (length > MAX_FRAME_BYTES || (video && length === 0)) {
            throw new Error('Invalid Securus media frame length');
          }
          frame = { length, video, codec: keyframe ? (buffered[4] === 0x12 ? 'hevc' : 'h264') : null };
          buffered = buffered.subarray(headerSize);
        }
        if (buffered.length < frame.length) break;
        const data = buffered.subarray(0, frame.length);
        buffered = buffered.subarray(frame.length);
        if (frame.video) {
          // Keep the complete Annex-B frame, including all slices and codec
          // parameter sets. A continuation need not contain any start code.
          const startCode = data.length >= 4 && data[0] === 0 && data[1] === 0
            && (data[2] === 1 || (data[2] === 0 && data[3] === 1));
          if (!startCode) throw new Error('Invalid Securus video frame start code');
          frames.push({ data, codec: frame.codec });
        }
        frame = null;
        if (!buffered.length) break;
      }
      return frames;
    },
    finish({ discardIncomplete = false } = {}) {
      if (!discardIncomplete && (frame || buffered.length)) {
        throw new Error('Incomplete Securus media frame');
      }
      frame = null;
      buffered = Buffer.alloc(0);
    },
  };
}
