export type CameraFacingMode = 'user' | 'environment';

export function watchCameraTrackEnd(
  stream: MediaStream,
  onEnded: () => void,
): () => void {
  const tracks = stream.getVideoTracks();
  let notified = false;
  const handleEnded = () => {
    if (notified) return;
    notified = true;
    onEnded();
  };

  if (tracks.length === 0 || tracks.some((track) => track.readyState === 'ended')) {
    handleEnded();
    return () => undefined;
  }

  tracks.forEach((track) => track.addEventListener('ended', handleEnded, { once: true }));
  return () => {
    tracks.forEach((track) => track.removeEventListener('ended', handleEnded));
  };
}

export function releaseCameraStream(
  video: Pick<HTMLVideoElement, 'srcObject'> | null,
  stream: MediaStream,
): void {
  if (video?.srcObject === stream) video.srcObject = null;
  stream.getTracks().forEach((track) => track.stop());
}

export function getCameraErrorMessage(error: unknown): string {
  const name = error && typeof error === 'object' && 'name' in error
    ? error.name
    : undefined;

  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Camera access was denied. Allow camera permission and use a secure HTTPS origin.';
    case 'NotFoundError':
      return 'No camera was found. Connect a camera or choose another input mode.';
    case 'NotReadableError':
      return 'The camera is unavailable. Close other apps using it, then try again.';
    case 'OverconstrainedError':
      return 'The camera does not support the requested settings. Try another camera.';
    default:
      return 'Could not start the camera. Check browser support and camera permissions, then try again.';
  }
}

export function getCameraConstraints(
  facingMode: CameraFacingMode = 'user',
): MediaStreamConstraints[] {
  return [
    { video: { facingMode, width: { ideal: 640 }, height: { ideal: 480 } } },
    { video: { facingMode } },
    { video: true },
  ];
}

function shouldRetryCameraRequest(error: unknown): boolean {
  if (!error || typeof error !== 'object' || !('name' in error)) return true;
  const name = error.name;
  return name !== 'NotAllowedError' && name !== 'SecurityError' && name !== 'AbortError';
}

export async function requestCameraStream<TStream>(
  getUserMedia: (constraints: MediaStreamConstraints) => Promise<TStream>,
  onRetry: (error: unknown, nextAttempt: number) => void = () => undefined,
  facingMode: CameraFacingMode = 'user',
): Promise<TStream> {
  const constraints = getCameraConstraints(facingMode);
  let lastError: unknown;

  for (let index = 0; index < constraints.length; index += 1) {
    try {
      return await getUserMedia(constraints[index]);
    } catch (error) {
      lastError = error;
      if (index < constraints.length - 1 && shouldRetryCameraRequest(error)) {
        onRetry(error, index + 2);
        continue;
      }
      throw error;
    }
  }

  throw lastError;
}
