/**
 * V5 Multilingual Support & Reviewed Critical Templates (English + Hindi + Regional Lexicon).
 *
 * Strictly preserves proper place names and verified emergency/facility phone numbers intact.
 * Uses reviewed deterministic templates for critical navigation and emergency guidance.
 */

export type AssistantLanguage = "en" | "hi";

export function detectQueryLanguage(text: string): AssistantLanguage {
  if (/[\u0900-\u097F]/.test(text)) return "hi";
  const lower = text.toLowerCase();
  if (
    /\b(kahan|kaha|najdik|nazdik|aspatal|haspatal|dawai|madad|bachao|rasta|kitna|kitni|door|khana|thana|agla|mod|kidhar|dikhao|chahiye|batao)\b/.test(
      lower,
    ) ||
    /\bpetrol\s+pump\b/.test(lower)
  ) {
    return "hi";
  }
  return "en";
}

export const NAV_TEMPLATES_HI: Record<string, string> = {
  waiting_for_location: "स्थान की प्रतीक्षा है। लाइव जीपीएस फिक्स मिलने पर नेविगेशन सक्रिय होगा।",
  arrived: "आप अपने गंतव्य गलियारे पर पहुँच गए हैं।",
  off_route: "मार्ग से विचलन detected। स्थानीय ऑफ़लाइन मार्ग की पुनः गणना की जा रही है।",
  no_match: "डाउनलोड किए गए डेटा में कोई मेल खाने वाली सुविधा नहीं मिली।",
  emergency_notice: "भारत का एकीकृत आपातकालीन नंबर 112 है। कॉल के लिए मोबाइल नेटवर्क आवश्यक है; केवल GNSS से कॉल नहीं होती।",
};

export function localizeNavStatus(key: keyof typeof NAV_TEMPLATES_HI, lang: AssistantLanguage, enFallback: string): string {
  return lang === "hi" ? NAV_TEMPLATES_HI[key] ?? enFallback : enFallback;
}

export function formatDistanceLocalized(meters: number, lang: AssistantLanguage): string {
  if (meters >= 1000) {
    const km = (meters / 1000).toFixed(1);
    return lang === "hi" ? `${km} किमी` : `${km} km`;
  }
  const m = Math.round(meters);
  return lang === "hi" ? `${m} मी` : `${m} m`;
}

export const REGIONAL_SCRIPT_NOTES = [
  { code: "en", name: "English", status: "Supported & Evaluated (Navigation, Emergency, Assistant)" },
  { code: "hi", name: "Hindi (Devanagari + Romanized)", status: "Supported & Evaluated (Templates + Search Synonyms + Assistant)" },
  { code: "as", name: "Assamese (অসমীয়া)", status: "Place-name preservation + Hospital search alias (OSM name:as where mapped)" },
  { code: "bn", name: "Bengali (বাংলা)", status: "Place-name preservation + Emergency/Fuel lexicon + OSM name:bn matching" },
  { code: "mni", name: "Manipuri / Meitei", status: "Place-name preservation (Imphal / district directory matching)" },
  { code: "ne", name: "Nepali (नेपाली)", status: "Place-name preservation (Sikkim corridor OSM name:ne matching)" },
] as const;
