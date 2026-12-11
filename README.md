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
- `src/pdf/` local PDF export: `pdfWriter.ts` stores each page JPEG untouched in the PDF (no print engine), so the PDF is exactly as sharp as the rendered page; `app/pdf.tsx` is the phone viewer
- `src/upload/` local queue (SQLite), multipart upload with progress, retry, cleanup
- `tests/` unit tests for geometry, edge detection and text structuring (`npm test`)

## Page editor

The edit screen has a scrolling tool row and a bottom bar.

- Retake, Crop, Rotate, Filters, Adjust and Delete work on the current page. Filters shows a small preview of the page for every filter, and an Apply to all pages switch (shared with Adjust) puts the chosen filter, brightness and contrast on every page.
- A magnified circle follows your finger whenever you drag a crop corner or paint on the page (markup, magic eraser, cleanup), so you can see the exact spot under it.
- Add text puts a text box on any page. Drag it to move it, drag its corner to resize it, and change its colour, size and white background. Delete removes it. Text you have added cannot be re-worded; delete it and add it again.
- OCR reads text on the device from any page, document or file. On the Edit screen it reads the current page. Every document card has Read text (OCR), which downloads the PDF and reads it, and Home has Read text (OCR) to read any PDF or photo from the phone. Several pages can be read one at a time (Previous / Next) or all together. For one page, Select on image overlays every recognised word on the page: tap words, or press on a word and drag across the text; round handles at the start and end of the selection can be dragged to adjust it. Then Copy or Share just that selection. Pinch with two fingers to zoom (up to 6×) and drag the page with one finger to move it; Zoom in / Fit page does the same with a button. Full text shows everything that was read. Review's View scanned text shows the text already read for the upload, without the image. In the web build the same screens work with Tesseract.js (English and Hindi) and pdf.js, both loaded from a CDN on first use, so the browser needs internet access and the first read downloads the language data.
- Magic eraser rebuilds the paper under the painted area from the clean paper around it. Ink, print and stains nearby are left out of that estimate, so they do not smear into the repair, and only the ink under the brush is replaced (grown by a pixel so its faint edge goes too); clean paper keeps its grain. Cleanup wipes painted areas to white. Both have soft edges, a red brush ring in the magnifier, and Undo / Redo. On every brush screen, pinch with two fingers to zoom (up to 6×) and move the page for exact work; the Fit button returns to the whole page.
- Markup draws with a pen or highlighter. Every brush screen has undo and Done; Cancel discards.
- Resize places all pages on A3, A4, A5, US letter or US legal paper (portrait or landscape) with white margins, or keeps the scan size (Auto fit). On the paper, pinch with two fingers to make the photo bigger or smaller and drag with one finger to move it (or use the Photo slider; Reset puts it back). The paper itself never changes shape with your fingers.
- Keep scanning opens the camera directly. Share builds a PDF and opens the share sheet. Save PDF goes to the Save to InterNyay screen; the arrow offers save to phone, share and preview.

Strokes and text are stored per page in normalized coordinates (`src/imaging/marks.ts`) and drawn after crop, rotation and brightness/contrast, so they survive rotation but are cleared when a page is re-cropped. The web build shows a notice instead of the editors. Downloaded documents are kept in the cache (one folder per document) so opening, sharing and reading the same document again is instant; the phone viewer scrolls with one finger, pinch-zooms with two (or the zoom buttons), shows the page number, has an OCR button that reads from the page on screen, shows page 1 as soon as it is drawn and loads the rest while you read. Saved documents can be previewed and saved on the web: the PDF is fetched with your sign-in and shown in the browser's own viewer (`app/pdf.web.tsx`).

## Camera

Camera scans open the phone's own document scanner (`app/camera.tsx`, `src/pipeline/systemScanner.ts`): ML Kit Document Scanner on Android and VisionKit on iOS. Its pages arrive already cropped and then go to the page editor. It needs a new development build. Where it cannot start, the in-app camera described below is used. The ID card button on Home always opens the in-app camera in ID card mode.

`src/components/InAppCamera.tsx` is the fallback in-app camera, built on VisionCamera 5. Auto mode outlines the page with the same box and corner handles as the Crop screen. The page is searched on the live video itself: a small upright luma frame arrives on VisionCamera's frame thread, is searched natively with OpenCV when the build has it (the camera thread hands a shrunken frame to the main thread, and a few frames of the JavaScript search fill in whenever OpenCV misses), otherwise at its full small size (about 320 px on the long edge), with the thorough search while no page is locked and the quick one while one is followed (`src/imaging/frames.ts`, `src/imaging/autoCrop.ts`, both workletized), so the JS thread and the UI are not blocked. Both searches (OpenCV and JavaScript) look for the page on a half-size copy of that frame and then snap the corners to the real edges at the full small size, which makes each look about 6 times cheaper; while the JavaScript search keeps finding a page that OpenCV missed, it stays in charge, and OpenCV is tried again once it stops. About 14 looks a second are made. A page is only shown when its four sides sit on real image edges, so a finger or cable on the edge is not drawn as part of the page. The preview fills its box (`resizeMode="cover"`), which is what the point mapping assumes. Each result is only a target: the points are eased towards it on the UI thread every frame (Reanimated and Skia shared values), tiny changes are ignored so they do not tremble, and a sudden big jump is believed only when the next look agrees or is very certain (`src/imaging/liveTracker.ts`). The page is searched again on the captured photo and for the Crop screen's Auto button, which therefore answers at once; when the photo's own search finds nothing, the box that was on screen a moment before the shutter is kept (`reconcileQuad` in `src/imaging/live.ts`); while the page holds still, the live box averages its last three looks so it does not tremble. Pages down to about 9% of the picture are accepted. ID card mode shows the four corners of a card-shaped area labelled "ID card" and crops each shot to it. The light button turns the torch on, Add photo imports from the gallery without leaving the camera, and Done returns to the page editor with everything captured. Retake opens the same camera for a single page and replaces the page being retaken.

## Edge detection and text reading

For still photos (gallery import and Crop's Auto button) `src/imaging/nativeDetect.ts` first looks for the page with OpenCV (`react-native-fast-opencv`, native, needs a new development build): two Otsu masks (dark side, then bright side) and Canny edges give contours, each reduced to a four-sided shape and ranked by the same edge checks described below. The cuts are made one at a time and the search stops as soon as one finds a page scoring 0.8 or more, which saves about 40% of the native calls without changing what is found. When it finds nothing convincing, or the module is not in the build, the JavaScript detector below runs instead. Photos with no page found at a score of 0.6 or more get no crop box. Every imported or captured photo is decoded once, already shrunk to the working size (`WORKING_EDGE`) with its EXIF rotation applied, and saved once; the page is looked for on that copy while it is copied into the draft, so the full-size picture is never re-saved or held in memory (`src/pipeline/importPages.ts`). ID card shots are cut from that same decode in memory: the guide box is kept as shares of the photo (`shareUnderBox` and `shareToRect` in `src/imaging/geometry.ts`), so it holds at any resolution.

Page edges (`src/imaging/autoCrop.ts`) are found from several readings of the picture: bright page on dark, dark page on bright, shifted brightness levels, the difference from the colour along the picture's border (a white page on a wood table of the same brightness), long straight edges, and the region enclosed by strong edges. All the four-sided shapes found are then compared in one way, which favours sides where the picture differs inside and outside, so a printed border or table rule is not mistaken for the edge of the paper. Thin strips that join the page to the frame, such as a cable or a finger, are removed before the corners are taken. The colour reading is used by the camera outline, Crop's Auto button and import.

Text reading (`src/ocr/`) always runs in Auto language (there is no language setting) and runs the Latin and Devanagari readers and keeps, line by line, whichever read the line better, so a page with English and Hindi comes out complete (`merge.ts`). A page that reads as noise is tried turned 90, 270 and 180 degrees and the better reading is kept, with word boxes mapped back to the page. When a scan is prepared, each page is read from a separate render of at least 2400 px on the long side with shadows removed, and the word boxes are scaled to the saved page. In the web build Tesseract words and paragraphs of low confidence are dropped.

## Appearance

Profile > Appearance offers System, Light and Dark. System follows the phone's dark mode setting and the choice is remembered. Colours live in `src/palette.ts` (one palette per theme, checked for contrast in `tests/palette.test.ts`). Screens read them with `useTheme()` and build styles with `useStyles(makeStyles)` from `src/theme.ts`; scanned pages always stay white.

## Upload flow

1. Pages are rendered at the chosen PDF quality and recognised on the device.
2. The scan is queued locally under an upload id, then posted to `POST /api/documents/scan`.
3. The backend builds the searchable PDF and creates one document record. A client or case is optional; when chosen, the document is linked to them.
4. On success the local files are deleted. On failure the scan stays in My Scans for retry; the upload id makes retries idempotent.

## Notes

- Camera capture, edge detection, flash and autofocus come from the system document scanner, or from the in-app camera (VisionCamera) as a fallback. It needs a development build (`npx expo prebuild` or `eas build`); Expo Go cannot run it.
- Pending scans live in the app cache directory and are not included in device backups. The OS may clear them under storage pressure.
- Signing out deletes local scans, downloads and settings.


## PDF quality

Presets live in `src/constants.ts` (`QUALITY`): High 3200 px / JPEG 92, Balanced 2400 px / 85, Small 1700 px / 72, measured on the longest edge. Imported photos are kept up to `WORKING_EDGE` (3200 px) so High has real detail to work with. The phone viewer draws pages up to 2400 px wide (`PAGE_PX` in `app/pdf.tsx`). `react-native-pdf-thumbnail` cannot enlarge a page on its own, so `patches/` changes that; `npm install` applies the patch, and a new native build is needed after changing it.
