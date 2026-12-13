# Argus 911 Access (New York City)

An accessible companion for reaching 911 in New York City, served at `/911/`. It brings the Argus Responder SOS board and the EMS Guardian field app together into one public page that anyone can use, whatever their disability or language.

> **Status: development.** This is an independent Unmute1AI project, not an official NYC, NYPD or FDNY service, and it has not been reviewed by NYC 911. It does not contact 911 by itself. It opens the phone's own Phone or Messages app, and the person presses Call or Send. No AI is used anywhere in this flow.

## What it does

| Screen | Who it helps | What it does |
|---|---|---|
| **Call 911** (on every screen) | Everyone | `tel:911` link. |
| **Text 911** | Deaf, hard of hearing, speech disability, nonspeaking, unsafe to talk | Builds an NYC Text-to-911 message step by step: what is happening, address and borough (GPS or typed), how to communicate, and the person's own words. The message is packed most-important-first into SMS-sized texts and opened in Messages with `sms:911`. |
| **Show my message** | Nonspeaking, Deaf, autistic, limited English | The Argus SOS symbol board. It shows the message full screen with urgency, reads it aloud with the device voice, and gives the responder reply buttons. Vibration and a slow flash are optional. |
| **Where am I?** | Blind or low vision, disoriented, visitors | GPS position plus the nearest NYC address, shown large and read aloud. It can also be added to the 911 text. |
| **I need an interpreter** | Limited English, ASL users | Tap a language. The screen then shows and plays the English sentence to say ("I speak Bengali. I need a Bengali interpreter."). The list covers NYC's Local Law 30 languages plus ASL and Yiddish. |
| **Other ways to reach 911** | Everyone | Voice with an interpreter, Text-to-911, video relay (VRS), TTY, and the LinkNYC kiosk 911 button with "Connect to VRS". |
| **My info** | Repeat users | Opt-in: remember communication needs and language, and save a home address. Stored on the device only. |
| **Settings** | Low vision, photosensitive, people in danger | Text size up to 150%, high contrast, silent mode, vibration and flash, and online address lookup on or off. |

The responder app (U1 Field at `/`) has a new **SOS** mode. It shows the same board, so a crew can hand the device to a patient.

## NYC rules it follows

From [NYC Text-to-911](https://www.nyc.gov/site/text911/index.page) (checked 2026-12-11):

- The first line of the page is "Call 911 if you can. Text 911 if you can't."
- Text-to-911 is available in English and Spanish only. The interface is in both languages, and the composer warns when text uses another script.
- The message starts with the reason, then the full address, cross streets and borough. The composer puts these first and warns when the address or borough is missing.
- Use complete words, with no emojis, photos or group chats. The composer removes emojis and flags short forms such as "pls" and "xfa".
- Tell the operator if you are Deaf. "I am Deaf…", "I cannot speak…" and "I cannot talk safely…" go right after the address.
- The operator ends the chat. This is shown after the Send button.

LinkNYC VRS and hearing-loop facts come from [MOPD emergency assistance](https://www.nyc.gov/site/mopd/resources/emergency-assistance.page). The interpreter claim ("say your language in English") is based on the NYPD Language Access Plan, which describes Language Line interpretation on 911 calls. All NYC facts are collected in [`src/nyc911/lib/nyc.ts`](../src/nyc911/lib/nyc.ts) so they can be reviewed.

### SMS details

- Each text is at most 160 GSM-7 characters, or 70 when the text needs Unicode. Spanish accents that are not in GSM-7 (á, í, ó, ú) are written without them, which keeps Spanish texts at 160 characters. Accents that are in GSM-7 (é, ñ, ü, ¿, ¡) are kept.
- If a message needs more than one text, each one ends with "(1/2)", "(2/2)" and so on. Text 1 always carries the reason and the location.
- `sms:911&body=` is used on iPhone and iPad, and `sms:911?body=` everywhere else.

## Privacy and data flow

| Data | Where it goes |
|---|---|
| Message, choices, typed text | Stays in memory on the phone until the person opens Messages. It is never stored or sent by the app. |
| GPS position | Read on the device. It is sent **only** to NYC Planning's [GeoSearch](https://geosearch.planninglabs.nyc) (`/v2/reverse`), and only when the person taps "Use my location" or "Find my location" while online lookup is on. The UI says so next to the button, and Settings can turn it off. The request uses no cookies, credentials or referrer. |
| Communication needs, language | `localStorage` (`guardian.sos.profile.v1`), only if "Remember" is on. "Can't talk safely" is never saved. |
| Home address | `localStorage` (`argus911.home.v1`), only after "Save my home address". |
| Display settings | `localStorage` (`argus911.prefs.v1`). |

"Forget everything on this device" deletes all three keys. All stored values are validated on read.

Speech uses the browser's built-in `speechSynthesis`. Depending on the OS, that voice may itself be a network voice. The app has no control over this.

## Accessibility

- Semantic HTML: one `h1` per screen, `fieldset`/`legend` groups, native radios, labeled inputs, `aria-pressed` toggles with a visible check mark, and a polite live region for status.
- Focus moves to the screen title on every screen change, and the document title and `lang` attribute update with it. The full-screen message is a modal dialog: focus is trapped, Escape closes it, the background is inert, and focus returns to the button that opened it.
- Contrast: text is at least 8.5:1 and controls at least 5.6:1 in light and dark themes. A high-contrast theme and Windows forced-colors are supported. Pressed state is never shown by color alone.
- Text scales to 150% with no horizontal scrolling at 375 px. Touch targets are at least 56 px.
- No content moves except the optional alert flash. It runs at 1 flash per second for 6 seconds and never runs with reduced motion or silent mode. Choosing "Can't talk safely" switches on silent mode.
- Works offline after the first visit. The service worker precaches `/911/`, and offline `/911/` navigations fall back to the 911 page, not the responder app.

## Deployment

- `vite build` produces `dist/911/index.html` as a second entry (`vite.config.ts`). The page has its own PWA manifest (`public/911/manifest.webmanifest`, scope `/911/`).
- In nginx, `location ^~ /911/` is the **only** path granted `geolocation=(self)`. The responder app keeps `geolocation=()` (OD-5 spec 6.3). That block repeats the security headers and allows `connect-src https://geosearch.planninglabs.nyc`. A test in `src/offline/__tests__/offlineHygiene.test.ts` enforces this.
- `Dockerfile.production` copies `911/` into the build stage.

## Verification (2026-12-11)

- `npm test`: 114 tests pass. This includes 37 new tests for the composer, NYC helpers, GeoSearch parsing, sms links, storage and interpreters, plus the ported Argus intent and profile tests.
- `npm run lint` (tsc) and `npm run build` pass.
- Browser checks ran against `vite preview` of the production build, using axe-core 4.14 with the WCAG 2.0–2.2 A/AA and best-practice rules:
  - 0 violations on all 8 screens in dark mode.
  - 0 violations in high contrast + 150% text, in English and Spanish.
  - 0 violations in the open dialog and in the responder SOS mode.
- Manual checks:
  - Keyboard-only form entry (Tab and Space on the borough radios).
  - Dialog focus trap, Escape, and focus return.
  - GPS lookup against the live GeoSearch API, with a simulated public fix.
  - Location-blocked message.
  - Precache contents.

### Not yet verified

- Real screen readers (VoiceOver on iOS, TalkBack on Android, NVDA or JAWS) and switch access. axe does not replace them.
- Real `sms:` handoff on iOS and Android devices, and how NYC's Text-to-911 system handles multi-part messages. No test message has been sent to 911. Testing needs coordination with NYC OTI and must not use live 911.
- Offline navigation on a real device in airplane mode.
- The nginx config has not been run in a container here.
- Usability testing with Deaf, blind, nonspeaking, autistic and limited-English New Yorkers. This is required before any public launch.
