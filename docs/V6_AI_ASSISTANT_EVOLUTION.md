# V6 Local AI Assistant Evolution & Factual Safety Boundaries

## 1. New V6 Intents & Query Coverage
Extended [`frontend/src/assistantTools.ts`](../frontend/src/assistantTools.ts) and [`frontend/src/localAiClient.ts`](../frontend/src/localAiClient.ts) cleanly while preserving all V5.1 & V5.2 deterministic rules and factual validation gates:

- **Corridor Weather (`get_weather_forecast`):** Registered across `ToolName`, `VALID_TOOLS`, `ToolRuntimeState.corridorWeather`, and `deterministicIntentRuleRouter`. Answers `"Is rain expected along my journey?"`, `"Will storm wind affect our corridor?"` strictly from verified live/cached Open-Meteo `CorridorWeatherResponse` records — never fabricating temperatures or rain when offline without cache.
- **Distance & Clock Arrival Time (`get_remaining_journey`):** Expanded regex and classifier training to cover `"How many kilometres are left?"`, `"How long will it take?"`, and `"arrival time"`, surfacing remaining km, ETA duration, and explicit disclosure `"Estimated arrival time — live traffic unavailable"`.
- **Same-Session Provisioning & Quick Chips:** [`frontend/src/components/AssistantPanel.tsx`](../frontend/src/components/AssistantPanel.tsx) includes a direct **`Weather`** quick chip and reads live `corridorWeather` without requiring page reload.

## 2. Guardrails Preserved Without Regression
- Prompt injection & SQL injection attempts blocked before tool routing (`search_places` abstention).
- Missing local database (`0 local places`) cleanly displays plain-language status + recovery CTA (`Download Essential Offline Setup` or `Repair database`).
- Multi-turn follow-up (`"shortest detour"`, `"take me there"`, `"continue to my original destination"`, `"add stop"`) confirms route replacement before altering active navigation.
