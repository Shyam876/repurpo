/**
 * Transcription provider selector and exports.
 * Set TRANSCRIPTION_PROVIDER=whisper | assemblyai in .env to choose the implementation.
 */
import type { TranscriptionProvider, TranscriptionProviderName } from "./types";
import {
  TRANSCRIPTION_PROVIDER_WHISPER,
  TRANSCRIPTION_PROVIDER_ASSEMBLYAI,
} from "./types";
import { createWhisperProvider } from "./whisper";
import { createAssemblyAIProvider } from "./assemblyai";

const ENV_PROVIDER = "TRANSCRIPTION_PROVIDER";

const PROVIDERS: Record<TranscriptionProviderName, () => TranscriptionProvider> =
  {
    [TRANSCRIPTION_PROVIDER_WHISPER]: createWhisperProvider,
    [TRANSCRIPTION_PROVIDER_ASSEMBLYAI]: createAssemblyAIProvider,
  };

/**
 * Returns the transcription provider based on TRANSCRIPTION_PROVIDER env.
 * Defaults to "whisper" if unset. Throws if the value is invalid or the provider fails to init (e.g. missing API key).
 */
export function getTranscriptionProvider(): TranscriptionProvider {
  const raw = process.env[ENV_PROVIDER]?.toLowerCase().trim() ?? "whisper";
  const name = raw as TranscriptionProviderName;

  if (name !== TRANSCRIPTION_PROVIDER_WHISPER && name !== TRANSCRIPTION_PROVIDER_ASSEMBLYAI) {
    throw new Error(
      `Invalid ${ENV_PROVIDER}=${raw}. Use "whisper" or "assemblyai".`
    );
  }

  return PROVIDERS[name]();
}

export type { NormalizedTranscript, TranscriptionProvider } from "./types";
export {
  TRANSCRIPTION_PROVIDER_WHISPER,
  TRANSCRIPTION_PROVIDER_ASSEMBLYAI,
} from "./types";
