/**
 * Whisper (OpenAI) transcription provider.
 * Requires OPENAI_API_KEY. Use response_format: verbose_json for segments with timestamps.
 */
import OpenAI from "openai";
import { createReadStream } from "fs";
import type { NormalizedTranscript, TranscriptionProvider } from "./types";
import type { TranscriptSegment } from "../job-output-types";

/** Whisper verbose_json response shape */
interface WhisperVerboseResponse {
  text?: string;
  language?: string;
  duration?: number;
  segments?: Array<{ start: number; end: number; text: string }>;
}

export function createWhisperProvider(): TranscriptionProvider {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    throw new Error(
      "OPENAI_API_KEY is not set. Required for Whisper transcription."
    );
  }

  const openai = new OpenAI({ apiKey });

  return {
    async transcribe(audioPath: string): Promise<NormalizedTranscript> {
      const transcription = await openai.audio.transcriptions.create({
        file: createReadStream(audioPath) as unknown as File,
        model: "whisper-1",
        response_format: "verbose_json",
        timestamp_granularities: ["segment"],
      });

      const resp = transcription as WhisperVerboseResponse;
      const segments: TranscriptSegment[] = (resp.segments ?? []).map((s) => ({
        start: s.start,
        end: s.end,
        text: s.text?.trim() ?? "",
      }));

      return {
        segments: segments.filter((s) => s.text.length > 0),
        language: resp.language,
      };
    },
  };
}
