# InterNyay Scan

Expo (React Native, TypeScript) app that scans legal documents, recognises English and Hindi text on the device, and uploads them to the existing InterNyay backend.

## Requirements

- Node 20+, a development build (Expo Go is not supported: native scanner and OCR modules)
- Backend with the scan overlay applied (`internyay-backend-scan-overlay.zip`)

## Setup

```
cp .env.example .env
npm install
npx expo run:android
npx expo run:ios
```

`EXPO_PUBLIC_API_BASE_URL` must end with `/api` and use HTTPS in production.

EAS builds: `eas build --profile development --platform all`.

## Structure

- `app/` screens (expo-router): login, tabs (Home, My Scans, Documents, Profile), edit, crop, review, ocr, folder
- `src/api/` HTTP client with JWT and `X-Refreshed-Token` handling, endpoints, queries
- `src/imaging/` Skia pipeline: perspective crop, filters, shadow removal, brightness and contrast, rotation, edge detection
- `src/ocr/` ML Kit recognition (Latin and Devanagari) and paragraph structuring; `app/ocr.tsx` is the read-only text viewer
- `src/pipeline/` import (camera, gallery, PDF) and page preparation
- `src/upload/` local queue (SQLite), multipart upload with progress, retry, cleanup
- `tests/` unit tests for geometry, edge detection and text structuring (`npm test`)

## Page editor

The edit screen has a scrolling tool row and a bottom bar.

- Retake, Crop, Rotate, Filters, Adjust and Delete work on the current page.
- A magnified circle follows your finger whenever you drag a crop corner or paint on the page (markup, magic eraser, cleanup), so you can see the exact spot under it.
- Add text puts a text box on any page. Drag it to move it, drag its corner to resize it, and change its colour, size and white background. Delete removes it. Text you have added cannot be re-worded; delete it and add it again.
- OCR reads the current page (or all pages) on the device and shows the text so it can be copied or shared. The same read-only screen opens from Review (View scanned text) and from a saved document's menu. Recognition does not run in the web build.
- Magic eraser fills painted areas with the surrounding paper colour. Cleanup wipes painted areas to white.
- Markup draws with a pen or highlighter. Every brush screen has undo and Done; Cancel discards.
- Resize places all pages on A3, A4, A5, US letter or US legal paper (portrait or landscape) with white margins, or keeps the scan size (Auto fit). Pinch with two fingers on the paper, or drag its handles, to set a custom shape.
- Keep scanning opens the camera directly. Share builds a PDF and opens the share sheet. Save PDF goes to the Save to InterNyay screen; the arrow offers save to phone, share and preview.

Strokes and text are stored per page in normalized coordinates (`src/imaging/marks.ts`) and drawn after crop, rotation and brightness/contrast, so they survive rotation but are cleared when a page is re-cropped. The web build shows a notice instead of the editors.

## Camera

`app/camera.tsx` is the in-app camera used by every camera scan. Document mode captures a page and finds its edges automatically. ID card mode shows a card-shaped frame, crops each shot to it and alternates between the front and the back. The light button turns the torch on, Add photo imports from the gallery without leaving the camera, and Done returns to the page editor with everything captured. Retake still uses the platform scanner.

## Appearance

Profile > Appearance offers System, Light and Dark. System follows the phone's dark mode setting and the choice is remembered. Colours live in `src/palette.ts` (one palette per theme, checked for contrast in `tests/palette.test.ts`). Screens read them with `useTheme()` and build styles with `useStyles(makeStyles)` from `src/theme.ts`; scanned pages always stay white.

## Upload flow

1. Pages are rendered at the chosen PDF quality and recognised on the device.
2. The scan is queued locally under an upload id, then posted to `POST /api/documents/scan`.
3. The backend builds the searchable PDF and creates one document record. A client or case is optional; when chosen, the document is linked to them.
4. On success the local files are deleted. On failure the scan stays in My Scans for retry; the upload id makes retries idempotent.

## Notes

- Camera capture, edge detection, auto-capture, flash and autofocus come from the platform scanners (ML Kit Document Scanner on Android, VisionKit on iOS).
- Pending scans live in the app cache directory and are not included in device backups. The OS may clear them under storage pressure.
- Signing out deletes local scans, downloads and settings.
