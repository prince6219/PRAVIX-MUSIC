import { useEffect, useMemo, useState } from "react";
import { romanize } from "./romanize";
import type { LyricsResult } from "../types";

export type LyricsLanguage =
  | "original"
  | "romanized"
  | "en"
  | "hi"
  | "pa"
  | "ta"
  | "te"
  | "bn"
  | "mr"
  | "gu"
  | "kn"
  | "ml"
  | "ko"
  | "ja"
  | "es"
  | "fr"
  | "ar";

export const LYRICS_LANGUAGES: LyricsLanguage[] = [
  "original",
  "romanized",
  "en",
  "hi",
  "pa",
  "ta",
  "te",
  "bn",
  "mr",
  "gu",
  "kn",
  "ml",
  "ko",
  "ja",
  "es",
  "fr",
  "ar",
];

export const LYRICS_LANGUAGE_LABEL: Record<LyricsLanguage, string> = {
  original: "Original (Default)",
  romanized: "Hinglish / Romanized",
  en: "English",
  hi: "Hindi (हिन्दी)",
  pa: "Punjabi (ਪੰਜਾਬੀ)",
  ta: "Tamil (தமிழ்)",
  te: "Telugu (తెలుగు)",
  bn: "Bengali (বাংলা)",
  mr: "Marathi (मराठी)",
  gu: "Gujarati (ગુજરાતી)",
  kn: "Kannada (ಕನ್ನಡ)",
  ml: "Malayalam (മലയാളം)",
  ko: "Korean (한국어)",
  ja: "Japanese (日本語)",
  es: "Spanish (Español)",
  fr: "French (Français)",
  ar: "Arabic (العربية)",
};

const translatedCache = new Map<string, string[]>();

function lyricsKey(lyrics: LyricsResult, lang: LyricsLanguage): string {
  const head = lyrics.synced?.[0]?.text ?? lyrics.plain?.slice(0, 64) ?? "";
  const count = lyrics.synced?.length ?? lyrics.plain?.length ?? 0;
  return `${lang}:${lyrics.source}:${count}:${head}`;
}

export function useTranslatedLyrics(lyrics: LyricsResult | null, lang: LyricsLanguage): LyricsResult | null {
  const [translated, setTranslated] = useState<{ key: string; lines: string[] } | null>(null);

  const romanized = useMemo(() => {
    if (!lyrics || lang !== "romanized") return null;
    return {
      ...lyrics,
      plain: lyrics.plain
        ? lyrics.plain
            .split("\n")
            .map((l) => (l.trim() ? romanize(l) ?? l : l))
            .join("\n")
        : null,
      synced: lyrics.synced
        ? lyrics.synced.map((l) => {
            const r = l.roman ?? romanize(l.text);
            return r && r !== l.text
              ? { ...l, text: r, words: undefined, roman: undefined, bg: l.bg ? { ...l.bg, text: romanize(l.bg.text) ?? l.bg.text } : undefined }
              : l;
          })
        : null,
    };
  }, [lyrics, lang]);

  const key = useMemo(() => (lyrics ? lyricsKey(lyrics, lang) : ""), [lyrics, lang]);

  useEffect(() => {
    if (!lyrics || lang === "original" || lang === "romanized") {
      setTranslated(null);
      return;
    }
    const cached = translatedCache.get(key);
    if (cached) {
      setTranslated({ key, lines: cached });
      return;
    }
    const srcLines = lyrics.synced
      ? lyrics.synced.map((l) => l.text)
      : lyrics.plain
        ? lyrics.plain.split("\n")
        : [];
    if (!srcLines.length) {
      setTranslated(null);
      return;
    }
    let cancelled = false;
    void window.pravix
      ?.translateLyrics?.(srcLines, lang)
      .then((res) => {
        if (cancelled || !Array.isArray(res) || res.length !== srcLines.length) return;
        translatedCache.set(key, res);
        if (translatedCache.size > 100) {
          const first = translatedCache.keys().next().value;
          if (first) translatedCache.delete(first);
        }
        setTranslated({ key, lines: res });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [lyrics, lang, key]);

  if (!lyrics || lang === "original") return lyrics;
  if (lang === "romanized") return romanized;
  if (!translated || translated.key !== key) return lyrics;

  if (lyrics.synced) {
    return {
      ...lyrics,
      synced: lyrics.synced.map((l, i) => ({
        ...l,
        text: l.text.trim() ? translated.lines[i] || l.text : l.text,
        words: undefined,
      })),
    };
  }
  return {
    ...lyrics,
    plain: translated.lines.join("\n"),
  };
}
