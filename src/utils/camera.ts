const CAMERA_CONSTRAINTS: MediaStreamConstraints[] = [
  { video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } } },
  { video: { facingMode: 'user' } },
  { video: true },
];

export async function requestCameraStream<TStream>(
  getUserMedia: (constraints: MediaStreamConstraints) => Promise<TStream>,
  onRetry: (error: unknown, nextAttempt: number) => void = () => undefined,
): Promise<TStream> {
  let lastError: unknown;

  for (let index = 0; index < CAMERA_CONSTRAINTS.length; index += 1) {
    try {
      return await getUserMedia(CAMERA_CONSTRAINTS[index]);
    } catch (error) {
      lastError = error;
      if (index < CAMERA_CONSTRAINTS.length - 1) onRetry(error, index + 2);
    }
  }

  throw lastError;
}
