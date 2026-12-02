let whisperPipelinePromise: Promise<any> | null = null;

export function getWhisperPipeline() {
  if (!whisperPipelinePromise) {
    whisperPipelinePromise = (async () => {
      const dynamicImport = new Function("url", "return import(url)");
      const transformers = await dynamicImport(
        "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.4.0/+esm"
      );
      if (transformers?.env) {
        transformers.env.allowLocalModels = false;
      }
      return transformers.pipeline(
        "automatic-speech-recognition",
        "Xenova/whisper-tiny.en"
      );
    })().catch((err) => {
      whisperPipelinePromise = null;
      throw err;
    });
  }
  return whisperPipelinePromise;
}

export function preloadWhisperModel() {
  if (typeof window === "undefined") return;
  void getWhisperPipeline().catch((err) => {
    console.warn("Whisper model preload warning:", err);
  });
}

async function decodeBlobTo16kHzMono(blob: Blob): Promise<Float32Array> {
  const AudioCtx =
    window.AudioContext || (window as any).webkitAudioContext;
  const audioCtx = new AudioCtx({ sampleRate: 16000 });
  try {
    const arrayBuffer = await blob.arrayBuffer();
    const audioBuffer = await audioCtx.decodeAudioData(arrayBuffer);
    if (audioBuffer.numberOfChannels === 1) {
      return audioBuffer.getChannelData(0);
    }
    const ch0 = audioBuffer.getChannelData(0);
    const ch1 = audioBuffer.getChannelData(1);
    const mono = new Float32Array(ch0.length);
    for (let i = 0; i < ch0.length; i++) {
      mono[i] = (ch0[i] + ch1[i]) / 2;
    }
    return mono;
  } finally {
    await audioCtx.close().catch(() => {});
  }
}

function hasSpeechEnergy(samples: Float32Array): boolean {
  let sumSq = 0;
  for (let i = 0; i < samples.length; i++) {
    sumSq += samples[i] * samples[i];
  }
  const rms = Math.sqrt(sumSq / Math.max(1, samples.length));
  return rms > 0.006;
}

function cleanWhisperText(raw: string): string {
  const trimmed = raw
    .replace(/\[BLANK_AUDIO\]/gi, "")
    .replace(/\(silence\)/gi, "")
    .replace(/\[silence\]/gi, "")
    .replace(/\[music\]/gi, "")
    .replace(/\(music\)/gi, "")
    .trim();
  return trimmed;
}

export interface LiveWhisperSession {
  processChunks: (chunks: Blob[]) => Promise<void>;
  flushFinal: (chunks: Blob[]) => Promise<string>;
  getTranscript: () => string;
}

export function createLiveWhisperSession(options: {
  onTranscript: (fullText: string) => void;
  onStatus?: (status: string) => void;
}): LiveWhisperSession {
  let accumulatedText = "";
  let lastSampleIndex = 0;
  let isProcessing = false;
  let activePromise: Promise<void> | null = null;

  const runSlice = async (chunks: Blob[], minSamples: number) => {
    if (typeof window === "undefined" || chunks.length === 0) return;

    const fullBlob = new Blob(chunks, { type: "audio/webm" });
    if (fullBlob.size === 0) return;

    let pcm: Float32Array;
    try {
      pcm = await decodeBlobTo16kHzMono(fullBlob);
    } catch {
      return;
    }

    const available = pcm.length - lastSampleIndex;
    if (available < minSamples) return;

    const slice = pcm.slice(lastSampleIndex);
    lastSampleIndex = pcm.length;

    if (!hasSpeechEnergy(slice)) return;

    options.onStatus?.("AI transcribing...");
    const transcriber = await getWhisperPipeline();
    const result = await transcriber(slice);
    const cleaned = cleanWhisperText(result?.text || "");

    if (cleaned) {
      accumulatedText = accumulatedText
        ? `${accumulatedText} ${cleaned}`.trim()
        : cleaned;
      options.onTranscript(accumulatedText);
    }
    options.onStatus?.("AI Listening...");
  };

  const processChunks = async (chunks: Blob[]) => {
    if (isProcessing) return;
    isProcessing = true;
    activePromise = (async () => {
      try {
        // Process when at least 2.5 seconds of new 16kHz audio is available
        await runSlice(chunks, 16000 * 2.5);
      } catch (err) {
        console.warn("Live Whisper chunk error:", err);
      } finally {
        isProcessing = false;
      }
    })();
    await activePromise;
  };

  const flushFinal = async (chunks: Blob[]): Promise<string> => {
    if (activePromise) {
      await activePromise.catch(() => {});
    }
    try {
      // Flush any remaining audio >= 0.4s
      await runSlice(chunks, 16000 * 0.4);
    } catch (err) {
      console.warn("Live Whisper flush error:", err);
    }
    return accumulatedText;
  };

  return {
    processChunks,
    flushFinal,
    getTranscript: () => accumulatedText,
  };
}
