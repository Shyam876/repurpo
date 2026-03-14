/**
 * Transcription provider abstraction.
 * Use getTranscriptionProvider() to get the implementation (Whisper or AssemblyAI).
 */
import type { TranscriptPayload } from "../job-output-types";

/** Normalized transcript shape used by all providers and runTranscriptionStage */
export type NormalizedTranscript = TranscriptPayload;

/** Interface implemented by Whisper and AssemblyAI providers */
export interface TranscriptionProvider {
  transcribe(audioPath: string): Promise<NormalizedTranscript>;
}

export const TRANSCRIPTION_PROVIDER_WHISPER = "whisper" as const;
export const TRANSCRIPTION_PROVIDER_ASSEMBLYAI = "assemblyai" as const;

export type TranscriptionProviderName =
  | typeof TRANSCRIPTION_PROVIDER_WHISPER
  | typeof TRANSCRIPTION_PROVIDER_ASSEMBLYAI;
