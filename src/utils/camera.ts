export type CameraFacingMode = 'user' | 'environment';

export function getCameraConstraints(
  facingMode: CameraFacingMode = 'user',
): MediaStreamConstraints[] {
  return [
    { video: { facingMode, width: { ideal: 640 }, height: { ideal: 480 } } },
    { video: { facingMode } },
    { video: true },
  ];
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
      if (index < constraints.length - 1) onRetry(error, index + 2);
    }
  }

  throw lastError;
}
