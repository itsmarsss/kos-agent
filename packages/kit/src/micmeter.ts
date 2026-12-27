/** How loud a microphone's open stream is: read as it is asked for, nothing kept. */
export interface MicMeter {
  /** RMS from 0 to 1, or undefined where the browser gives no samples. */
  level(): number | undefined;
  close(): void;
}

/** The samples a level is taken over: some 20 ms. */
const WINDOW = 1024;

export function micMeter(stream: MediaStream): MicMeter {
  let context: AudioContext | undefined;
  try {
    context = new AudioContext();
    const heard = context.createAnalyser();
    heard.fftSize = WINDOW;
    context.createMediaStreamSource(stream).connect(heard);
    // Made after a wait for the microphone, it may begin suspended.
    void context.resume().catch(() => undefined);
    const samples = new Float32Array(WINDOW);
    const running = context;
    return {
      level: () => {
        if (running.state !== "running") return undefined;
        heard.getFloatTimeDomainData(samples);
        return Math.sqrt(samples.reduce((sum, s) => sum + s * s, 0) / WINDOW);
      },
      close: () => void running.close().catch(() => undefined),
    };
  } catch {
    // The recording goes on without its bars.
    void context?.close().catch(() => undefined);
    return { level: () => undefined, close: () => undefined };
  }
}
