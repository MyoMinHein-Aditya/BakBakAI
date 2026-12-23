# Voice Selection Fix Report — BakBak.ai

**Author:** Agent 2 (Voice Selection Engineer)  
**Date:** 2026-12-23  
**Scope:** Investigation of `"Select and save a voice first on the Voice step."` / `"Voice profile missing. Go back to Voice and save."` and end-to-end voice persistence/mapping across frontend and backend.

---

## Executive Summary

The error is caused by a **stale frontend check for `voiceProfileId`** left over from before the migration to event-scoped `EventAgent` provisioning and the backend-managed logical voice catalog (`bolna-catalog.ts`).

1. **`initVoice()`** saves `voicePack` (via `POST /api/v1/events/:eventId/agent/provision`) and writes `voicePack`, `voice`, `language`, `voiceConfirmed`, and `agentStatus` to `localStorage`. It **never** sets `voiceProfileId`.
2. **`initTest()`** and **`initLaunch()`** both require `s.voiceProfileId || ev.voiceProfileId` and throw immediately before calling `POST /api/v1/campaigns`.
3. **`POST /api/v1/campaigns`** already accepts `voiceProfileId` as `nullable().optional()` — the backend does **not** block campaign creation without `voiceProfileId`.
4. **`GET /api/v1/events/[eventId]`** already returns `agent.voicePack` (normalized), but **`initVoice()` never fetches the active event** to restore `ev.agent.voicePack` or `ev.languageCode` after a page refresh or event switch.
5. **`bolna.adapter.ts`** correctly maps logical voice IDs to verified `bulbul:v3` voices in `createAgent` and `updateAgent`, **but NOT in `createCall`**, which still checks the legacy `config.voiceMappings[input.voicePack]` env map.

> **No files were modified in `public/js/app.js`, `src/modules/voice-providers/sarvam.adapter.ts`, or `src/modules/campaigns/*`** (campaigns already allow omitted/null `voiceProfileId`).

---

## 1. Complete Audit of `voice` / `voicePack` / `voiceProfileId` in `public/js/app.js`

| Function | Line(s) | Key(s) | Read/Write | Behavior & Issue |
|---|---|---|---|---|
| `doneMap` | 99 | `s.voiceConfirmed` | Read | Controls Voice step checkmark. |
| `initVoice` | 376–378 | `s.voicePack` | Read | Defaults to `'female_1'`; maps legacy `adult_male`→`male_1`, `adult_female`→`female_1`. **Does NOT fetch `ev.agent.voicePack` from backend.** |
| `initVoice` | 379 | `s.language` | Read | Restores dropdown only from `localStorage`, not `ev.languageCode`. |
| `initVoice` | 413 | `voicePack`, `voice`, `voiceConfirmed` | Write | On card click, sets `voiceConfirmed: false`. |
| `initVoice` | 423 | `GET /voice-packs` | Fetch | Loads catalog (no provider leakage). |
| `initVoice` | 444–447 | `voicePack` | Fetch | Calls `POST /api/v1/events/:eventId/agent/provision` with `{ voicePack: selectedPack }`. |
| `initVoice` | 450–456 | `voicePack`, `voice`, `language`, `voiceConfirmed`, `agentStatus` | Write | Sets `voiceConfirmed: true`. **Never writes `voiceProfileId`.** |
| `initInvitation` | 507 | `s.voice` | Read | Uses `cap(s.voice \|\| 'shubh')` (leftover `'shubh'` fallback). |
| `initTest` | 573 | `s.voice` | Read | Uses `cap(s.voice \|\| 'shubh')` (leftover `'shubh'` fallback). |
| `initTest` | 598–599 | `s.voiceProfileId`, `ev.voiceProfileId` | Read | **ROOT CAUSE:** Throws `"Select and save a voice first on the Voice step."` because neither value ever exists. |
| `initTest` | 620 | `voiceProfileId` | Fetch | Sends `voiceProfileId` in `POST /api/v1/campaigns`. |
| `initLaunch` | 647, 658 | `s.voice` | Read | Uses `cap(s.voice \|\| 'shubh')` (leftover `'shubh'` fallback). |
| `initLaunch` | 688–689 | `s.voiceProfileId`, `ev.voiceProfileId` | Read | **ROOT CAUSE:** Throws `"Voice profile missing. Go back to Voice and save."` because neither value ever exists. |
| `initLaunch` | 694 | `voiceProfileId` | Fetch | Sends `voiceProfileId` in `POST /api/v1/campaigns`. |
| `initEvent` | 742 | `s.voicePack`, `s.voice` | Read | Uses `d.voice ? voicePackLabel(s.voicePack \|\| s.voice) : 'Not chosen'`. |
| `initEvent` | 794, 815 | state reset | Write | Resets `voiceConfirmed: false`, but does **not** clear `voicePack`, `voice`, `agentStatus`, or `voiceProfileId`. |
| `initEvent` | 840 | `s.voicePack` | Fetch | Retry button falls back to legacy `'adult_female'` instead of `'female_1'`. |

---

## 2. Backend Verification: `POST /api/v1/campaigns`

- **`src/modules/campaigns/campaigns.schemas.ts` (line 14):**
  ```ts
  voiceProfileId: z.string().trim().min(1).nullable().optional(),
  ```
- **`src/modules/campaigns/campaigns.service.ts` (lines 98–101):**
  ```ts
  const voiceProfileId = input.voiceProfileId ?? null;
  if (voiceProfileId) {
    await assertVoiceProfileAccessible(repository, actor, voiceProfileId);
  }
  ```
- **Conclusion:** `POST /api/v1/campaigns` already accepts creating a campaign with `voiceProfileId` omitted or `null`. No changes to `src/modules/campaigns/*` are required to unblock voice selection.

### Secondary Backend Observations
1. **`maxRetries: 0` mismatch:** In `initLaunch` (`app.js:685`), choosing `"No reminders"` sends `maxRetries: 0`, whereas `createCampaignSchema` (`campaigns.schemas.ts:20`) enforces `.min(1)`.
2. **`guestIds` ignored on `POST /api/v1/campaigns`:** `initTest` (`app.js:622`) passes `guestIds: [contact.id]` to `POST /api/v1/campaigns`, which strips it; `guestIds` belongs in the `POST /api/v1/campaigns/:campaignId/start` request body.

---

## 3. Backend Verification: `GET /api/v1/events/[eventId]`

- **`src/app/api/v1/events/[eventId]/route.ts` (lines 18–24):**
  ```ts
  const agent = await getPublicEventAgentStatus(event.id);
  return ok({ ...event, agent });
  ```
- **`src/modules/event-agents/event-agents.service.ts` (lines 73–90):**
  `toPublicEventAgentStatus` returns:
  - `status`: `AgentProvisioningStatus`
  - `ready`: `record.status === "PROVISIONED"`
  - `voicePack`: `normalizeVoicePack(record.voicePack)`
  - `languageCode`: `record.languageCode`
  - `agentName`: `record.agentName`
  - `lastError`: `record.status === "FAILED" ? record.lastError : null`
  - `provisionedAt`: `record.provisionedAt`
- **Conclusion:** The backend **already returns `agent.voicePack`** and `agent.languageCode`. `initVoice()` just needs to call `ensureActiveEvent()` and sync `ev.agent.voicePack` into `selectedPack` + UI state on load.

---

## 4. Backend Verification: `bolna.adapter.ts` Voice Mapping

Verified catalog in `src/modules/voice-providers/bolna-catalog.ts`:
- `male_1` (legacy `adult_male`) → `shubh` / `Shubh` / `bulbul:v3`
- `male_2` → `amit` / `Amit` / `bulbul:v3`
- `female_1` (legacy `adult_female`) → `ritu` / `Ritu` / `bulbul:v3`
- `female_2` → `ishita` / `Ishita` / `bulbul:v3`
- `child_male`, `child_female`, `custom` → `available: false` (throws `ValidationError`)

In `src/modules/voice-providers/bolna.adapter.ts`:
- **`createAgent` (line 148):** Uses `resolveVerifiedBolnaVoice(input.voicePack, input.languageCode)` ✅
  Sets `provider_config.model = "bulbul:v3"`, `voice = voiceEntry.providerVoiceName`, `voice_id = voiceEntry.providerVoiceId`.
- **`updateAgent` (line 264):** Uses `resolveVerifiedBolnaVoice(input.voicePack, input.languageCode)` ✅
  Sets `provider_config.model = "bulbul:v3"`, `voice = voiceEntry.providerVoiceName`, `voice_id = voiceEntry.providerVoiceId`.
- **`createCall` (lines 381–389):** **BUG / GAP** ❌
  ```ts
  const resolvedVoiceId =
    input.voicePack === "custom" || config.voiceMappings[input.voicePack]
      ? resolveProviderVoiceId(
          "bolna",
          config.voiceMappings,
          input.voicePack,
          input.customVoiceId
        )
      : undefined;
  ```
  `config.voiceMappings` (in `provider-config.ts:82-88`) only has env-var keys `adult_male`, `adult_female`, `child_male`, `child_female`, `custom`. It does **not** include `male_1`, `male_2`, `female_1`, or `female_2`.
  - When `input.voicePack` is `male_1`/`male_2`/`female_1`/`female_2`, `resolvedVoiceId` evaluates to `undefined` and `agent_data.voice_id` is silently omitted from `POST /call`.
  - **Recommended fix for `bolna.adapter.ts` `createCall`:** Replace lines 381–389 with `resolveVerifiedBolnaVoice` when `input.voicePack` is provided:
    ```ts
    const resolvedVoice = input.voicePack
      ? resolveVerifiedBolnaVoice(input.voicePack, input.languageCode)
      : undefined;
    const resolvedVoiceId = resolvedVoice?.providerVoiceId ?? undefined;
    ```

---

## 5. Recommended `public/js/app.js` Patch (for Coordinator)

### A. `initVoice()`: Restore persisted `ev.agent.voicePack` & `ev.languageCode` after refresh
After `renderPacks(defaultPacks); refresh();` (around line 422), add:
```js
    var CODE_TO_LANG = { 'hi-IN': 'Hindi', 'en-IN': 'English', 'mr-IN': 'Marathi' };
    var loadedPacks = defaultPacks;

    apiRequest('/voice-packs', { method: 'GET' }).then(function (res) {
      if (res.data && Array.isArray(res.data) && res.data.length > 0) {
        loadedPacks = res.data;
        renderPacks(loadedPacks);
      }
    }).catch(function () { });

    ensureActiveEvent().then(function (ev) {
      var persistedVoice = ev && ev.agent && ev.agent.voicePack;
      var persistedLang = ev && ev.languageCode && CODE_TO_LANG[ev.languageCode];
      var changed = false;

      if (persistedVoice && VOICE_PACK_LABELS[persistedVoice]) {
        var norm = persistedVoice === 'adult_male' ? 'male_1' : (persistedVoice === 'adult_female' ? 'female_1' : persistedVoice);
        if (norm !== selectedPack) {
          selectedPack = norm;
          changed = true;
        }
        write({
          voicePack: selectedPack,
          voice: voicePackLabel(selectedPack),
          voiceConfirmed: true,
          agentStatus: ev.agent.status
        });
      }
      if (persistedLang) {
        $('#language').value = persistedLang;
        write({ language: persistedLang });
        changed = true;
      }
      if (changed) {
        renderPacks(loadedPacks);
        refresh();
      }
    }).catch(function () { });
```

### B. `initTest()` (lines 597–627): Remove `voiceProfileId` blocker & pass `guestIds` to `/start`
Replace:
```js
      ensureActiveEvent().then(function (ev) {
        var voiceProfileId = s.voiceProfileId || ev.voiceProfileId;
        if (!voiceProfileId) throw new Error('Select and save a voice first on the Voice step.');
```
With:
```js
      ensureActiveEvent().then(function (ev) {
        var hasVoice = !!(s.voiceConfirmed || (ev.agent && ev.agent.voicePack));
        if (!hasVoice) throw new Error('Select and save a voice first on the Voice step.');
```
And in the `POST /campaigns` body inside `initTest` (lines 616–624):
```js
        }).then(function (contact) {
          return apiRequest('/campaigns', {
            method: 'POST',
            body: JSON.stringify({
              eventId: ev.id,
              name: 'Test Call (' + phone + ')'
            })
          }).then(function (campRes) {
            return apiRequest('/campaigns/' + encodeURIComponent(campRes.data.id) + '/start', {
              method: 'POST',
              body: JSON.stringify({ guestIds: [contact.id] })
            });
          });
        });
```
*(Also remove the extra `.then(function (campRes) ...)` right below lines 625–627 since `/start` is chained above.)*

### C. `initLaunch()` (lines 687–699): Remove `voiceProfileId` blocker
Replace:
```js
      ensureActiveEvent().then(function (ev) {
        var voiceProfileId = s.voiceProfileId || ev.voiceProfileId;
        if (!voiceProfileId) throw new Error('Voice profile missing. Go back to Voice and save.');
        return apiRequest('/campaigns', {
          method: 'POST',
          body: JSON.stringify({
            eventId: ev.id,
            voiceProfileId: voiceProfileId,
            name: (ev.title || 'Event') + ' — Launch',
            maxRetries: maxRetries
          })
        });
```
With:
```js
      ensureActiveEvent().then(function (ev) {
        var hasVoice = !!(s.voiceConfirmed || (ev.agent && ev.agent.voicePack));
        if (!hasVoice) throw new Error('Select and save a voice first on the Voice step.');
        return apiRequest('/campaigns', {
          method: 'POST',
          body: JSON.stringify({
            eventId: ev.id,
            name: (ev.title || 'Event') + ' — Launch',
            ...(maxRetries >= 1 ? { maxRetries: maxRetries } : {})
          })
        });
```

### D. Cleanup of Stale Defaults & Event Switching
- Lines 507, 573, 647, 658: Replace `cap(s.voice || 'shubh')` with `voicePackLabel(s.voicePack || s.voice || 'female_1')`.
- Lines 794, 815 (`initEvent` switcher / new event): Also clear `voicePack: null, voice: null, voiceProfileId: null, agentStatus: null`.
- Line 840 (`initEvent` retry button): Replace `'adult_female'` with `'female_1'`.
