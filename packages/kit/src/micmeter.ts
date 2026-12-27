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

/**
 * A meter over a stream of its own, beside the browser's recognizer, which gives no level itself. Only in a desktop
 * Chromium, which lets both hear at once: elsewhere, iOS above all, one of the two goes silent. The microphone as it
 * is, with no processing asked for, so nothing changes under the recognizer.
 */
export async function meterBeside(): Promise<MicMeter | undefined> {
  const { userAgentData } = navigator as Navigator & { userAgentData?: { mobile: boolean; brands: { brand: string }[] } };
  if (!userAgentData || userAgentData.mobile || !userAgentData.brands.some((b) => b.brand === "Chromium")) return undefined;
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  const meter = micMeter(stream);
  return {
    level: () => meter.level(),
    close: () => {
      meter.close();
      stream.getTracks().forEach((t) => t.stop());
    },
  };
}
