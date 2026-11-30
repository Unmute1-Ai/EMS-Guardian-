/**
 * ElevenLabs Voice Service
 * High-quality TTS for alerts, status changes, and reports
 * Uses Flash model for lowest latency (~75ms)
 *
 * Agency voices:
 * - EMS: calm, clear medical voice
 * - FIRE: strong command voice
 * - POLICE: steady tactical voice
 */

import { ElevenLabsClient } from "@elevenlabs/elevenlabs-js";
import { buildTimestampedFilename, downloadBlob } from "../lib/download";
import { withAdvisoryId3Tag } from "../lib/id3Tag";

export type Agency = "EMS" | "FIRE" | "POLICE";

// Constructed on first use for the same reason as geminiService: a keyless
// build must not throw at module-evaluation time and blank the app.
let clientInstance: ElevenLabsClient | null = null;

function getClient(): ElevenLabsClient {
  if (!clientInstance) {
    clientInstance = new ElevenLabsClient({
      apiKey: process.env.ELEVENLABS_API_KEY || (import.meta as any).env?.VITE_ELEVENLABS_API_KEY,
    });
  }
  return clientInstance;
}

// Replace these with your preferred voice IDs from the ElevenLabs dashboard
const VOICES: Record<Agency, string> = {
  EMS: "pNInz6obpgDQGcFmaJgB", // calm, clear medical
  FIRE: "EXAVITQu4vr4xnSDxMaL", // strong command
  POLICE: "21m00Tcm4TlvDq8ikWAM", // steady tactical
};

/** Most recent announcement blob, kept so users can save the audio they heard. */
export interface LastAnnouncement {
  blob: Blob;
  agency: Agency;
  spokenAt: Date;
}

let lastAnnouncement: LastAnnouncement | null = null;

export function getLastAnnouncement(): LastAnnouncement | null {
  return lastAnnouncement;
}

/**
 * DOM edge: download the most recent announcement as an advisory-tagged MP3.
 * Returns the filename, or null when nothing has been spoken yet.
 */
export async function saveLastAnnouncement(): Promise<string | null> {
  if (!lastAnnouncement) return null;
  const { blob, agency, spokenAt } = lastAnnouncement;
  const tagged = await withAdvisoryId3Tag(blob);
  const filename = buildTimestampedFilename(
    `guardian-announcement-${agency.toLowerCase()}`,
    "mp3",
    spokenAt,
  );
  downloadBlob(tagged, filename);
  return filename;
}

let currentAudio: HTMLAudioElement | null = null;

/**
 * Speak text using the agency-specific voice.
 * Automatically stops any currently playing speech.
 */
export async function speak(text: string, agency: Agency = "EMS"): Promise<void> {
  if (!text.trim()) return;

  // Stop any existing playback
  if (currentAudio) {
    currentAudio.pause();
    currentAudio = null;
  }

  try {
    const audioStream = await getClient().textToSpeech.stream(VOICES[agency], {
      text: text.slice(0, 1000), // safety limit
      modelId: "eleven_flash_v2_5", // lowest latency
      outputFormat: "mp3_44100_128",
    });

    // Convert stream to blob and play
    const chunks: Uint8Array[] = [];
    for await (const chunk of audioStream) {
      if (chunk instanceof Uint8Array) {
        chunks.push(chunk);
      }
    }

    const blob = new Blob(chunks as BlobPart[], { type: "audio/mpeg" });
    const url = URL.createObjectURL(blob);

    lastAnnouncement = { blob, agency, spokenAt: new Date() };

    currentAudio = new Audio(url);
    currentAudio.volume = 0.9;

    await currentAudio.play();

    currentAudio.onended = () => {
      URL.revokeObjectURL(url);
      currentAudio = null;
    };
  } catch (err) {
    console.error("ElevenLabs speak error:", err);
  }
}

/** Quick helpers for common first-responder phrases */
export const announce = {
  agencySelected: (agency: Agency) =>
    speak(`${agency} selected. Guardian online.`, agency),

  statusInService: (agency: Agency) =>
    speak("Unit is 10-8, in service.", agency),

  statusOutOfService: (agency: Agency) =>
    speak("Unit is 10-7, out of service.", agency),

  safetyAlert: (message: string, agency: Agency) =>
    speak(`Safety alert. ${message}`, agency),

  mayday: (agency: Agency = "FIRE") =>
    speak("Mayday, Mayday, Mayday. Firefighter down.", agency),
};
