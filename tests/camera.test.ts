import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getCameraErrorMessage,
  releaseCameraStream,
  watchCameraTrackEnd,
} from '../src/utils/camera.ts';

test('camera release stops every track and detaches only its own preview stream', () => {
  const stopped: string[] = [];
  const stream = {
    getTracks: () => [
      { stop: () => stopped.push('video') },
      { stop: () => stopped.push('audio') },
    ],
  } as unknown as MediaStream;
  const preview = { srcObject: stream };

  releaseCameraStream(preview, stream);

  assert.deepEqual(stopped, ['video', 'audio']);
  assert.equal(preview.srcObject, null);
});

test('camera release preserves a newer stream already attached to the preview', () => {
  const stopped: string[] = [];
  const oldStream = {
    getTracks: () => [{ stop: () => stopped.push('old') }],
  } as unknown as MediaStream;
  const currentStream = {} as MediaStream;
  const preview = { srcObject: currentStream };

  releaseCameraStream(preview, oldStream);

  assert.deepEqual(stopped, ['old']);
  assert.equal(preview.srcObject, currentStream);
});

test('camera errors map browser failures to actionable guidance', () => {
  assert.match(getCameraErrorMessage({ name: 'NotAllowedError' }), /permission/i);
  assert.match(getCameraErrorMessage({ name: 'NotFoundError' }), /No camera/i);
  assert.match(getCameraErrorMessage({ name: 'NotReadableError' }), /other apps/i);
  assert.match(getCameraErrorMessage(new Error('unknown')), /Could not start/i);
});

test('camera track interruption is reported once and listener cleanup prevents stale updates', () => {
  class TestTrack extends EventTarget {
    readyState: MediaStreamTrackState = 'live';

    end() {
      this.readyState = 'ended';
      this.dispatchEvent(new Event('ended'));
    }
  }

  const track = new TestTrack();
  const stream = { getVideoTracks: () => [track] } as unknown as MediaStream;
  let interruptions = 0;
  const removeListener = watchCameraTrackEnd(stream, () => {
    interruptions += 1;
  });

  track.end();
  track.end();
  assert.equal(interruptions, 1);
  removeListener();

  const liveTrack = new TestTrack();
  const liveStream = { getVideoTracks: () => [liveTrack] } as unknown as MediaStream;
  const removePendingListener = watchCameraTrackEnd(liveStream, () => {
    interruptions += 1;
  });
  removePendingListener();
  liveTrack.end();
  assert.equal(interruptions, 1);
});

test('camera track watcher reports interruption when no video tracks exist', () => {
  const stream = { getVideoTracks: () => [] } as unknown as MediaStream;
  let interruptions = 0;
  const removeListener = watchCameraTrackEnd(stream, () => {
    interruptions += 1;
  });

  assert.equal(interruptions, 1);
  removeListener();
});
