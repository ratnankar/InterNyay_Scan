# InterNyay Scan

Expo (React Native, TypeScript) app that scans legal documents, recognises English and Hindi text on the device, and uploads them to the existing InterNyay backend.

## Requirements

- Node 20+, a development build (Expo Go is not supported: native camera, OCR and TFLite modules)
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

- `app/` screens (expo-router): login, tabs (Home, My Scans, Documents, Profile), camera, edit, crop, resize, annotate, review, ocr, markup, pdf, folder, workspaces, workspace. Files ending in `.web.tsx` replace a screen in the web build
- `src/api/` HTTP client with JWT and `X-Refreshed-Token` handling, endpoints, queries
- `src/auth/` secure token storage and Google sign-in
- `src/imaging/` Skia pipeline: perspective crop, filters, shadow removal, brightness and contrast, rotation, edge detection (OpenCV, TFLite model and JavaScript search), markup strokes
- `src/ocr/` ML Kit recognition (Latin and Devanagari) and paragraph structuring; `app/ocr.tsx` is the read-only text viewer
- `src/pipeline/` import (camera, gallery, PDF) and page preparation
- `src/pdf/` local PDF export: `pdfWriter.ts` stores each page JPEG untouched in the PDF (no print engine), so the PDF is exactly as sharp as the rendered page; `app/pdf.tsx` is the phone viewer
- `src/upload/` local queue (SQLite), multipart upload with progress, retry, cleanup
- `src/workspace/`, `src/store/workspace.ts` workspace canvas logic, text selection, word cache and sync
- `src/store/`, `src/db/` zustand stores and the local SQLite database
- `src/components/` shared UI, camera, markup tray, workspace board and dock
- `tests/` unit tests for geometry, edge detection, text structuring, markup, workspace and more (`npm test`); type checking is `npm run typecheck`

## Page editor

The edit screen has a scrolling tool row and a bottom bar.

- Retake, Crop, Rotate, Filters, Adjust and Delete work on the current page. Filters shows a small preview of the page for every filter, and an Apply to all pages switch (shared with Adjust) puts the chosen filter, brightness and contrast on every page.
- A magnified circle follows your finger whenever you drag a crop corner or paint on the page (markup, magic eraser, cleanup), so you can see the exact spot under it.
- Add text puts a text box on any page. Drag it to move it, drag its corner to resize it, and change its colour, size and white background. Delete removes it. Text you have added cannot be re-worded; delete it and add it again.
- OCR reads text on the device from any page, document or file. The pages sit one under the other and scroll like a document; there are no Image / Text / All pages switches. Each page is read as it comes into view (and the one after it, so it is ready when you get there), one at a time, and its words appear over the page when the reading is done. On the Edit screen the list opens at the current page. Every document card has Read text (OCR), which downloads the PDF and reads it, and Home has Read text (OCR) to read any PDF or photo from the phone. Tap a word to pick it, or press and hold on a word and drag across the text; round handles at the start and end of the pick can be dragged to adjust it, and a quick drag that starts on a word still scrolls. Each page has a Select all link. Copy and Share send the picked words, or, with nothing picked, all the text read so far (with a Page n heading when there is more than one page). The zoom buttons make the pages wider (up to 300%) and the page can then be moved sideways. Review's View scanned text shows the text already read for the upload, without the image. In the web build the same screens work with Tesseract.js (English and Hindi) and pdf.js, both loaded from a CDN on first use, so the browser needs internet access and the first read downloads the language data.
- Magic eraser rebuilds the paper under the painted area from the clean paper around it. Ink, print and stains nearby are left out of that estimate, so they do not smear into the repair, and only the ink under the brush is replaced (grown by a pixel so its faint edge goes too); clean paper keeps its grain. Cleanup wipes painted areas to white. Both have soft edges, a red brush ring in the magnifier, and Undo / Redo. On every brush screen, pinch with two fingers to zoom (up to 6×) and move the page for exact work; the Fit button returns to the whole page.
- Markup is laid out like the phone's own Markup: a dark tray with a colour circle at the left and a row of drawn tools (pen, pencil, highlighter, fountain pen, eraser, lasso) with a shapes tile at the right, and Cancel, the title and Done underneath. Tap a tool to pick it; tap the picked tool or the colour circle to change its colour and thickness. The eraser removes whole strokes it touches (the touched strokes turn red until you lift). The lasso circles strokes to select them; drag the selection to move it, or Delete it. The shapes tile draws a line, rectangle, oval or arrow by dragging. Undo, Redo, Add text and Remove all are along the top. Cancel discards; Done keeps. The magic eraser, cleanup and text screens use the same tray.
- Resize places all pages on A3, A4, A5, US letter or US legal paper (portrait or landscape) with white margins, or keeps the scan size (Auto fit). On the paper, pinch with two fingers to make the photo bigger or smaller and drag with one finger to move it (or use the Photo slider; Reset puts it back). The paper itself never changes shape with your fingers.
- Keep scanning opens the camera directly. Share builds a PDF and opens the share sheet. Save PDF goes to the Save to InterNyay screen; the arrow offers save to phone, share and preview.

Strokes and text are stored per page in normalized coordinates (`src/imaging/marks.ts`) and drawn after crop, rotation and brightness/contrast, so they survive rotation but are cleared when a page is re-cropped. The web build shows a notice instead of the editors. Downloaded documents are kept in the cache (one folder per document) so opening, sharing and reading the same document again is instant; the phone viewer scrolls with one finger, pinch-zooms with two (or the zoom buttons), shows the page number, has an OCR button that reads from the page on screen, shows page 1 as soon as it is drawn and loads the rest while you read. Saved documents can be previewed and saved on the web: the PDF is fetched with your sign-in and shown in the browser's own viewer (`app/pdf.web.tsx`).

## Markup on any document

Markup works on documents that already exist, not only on scans being made: Markup in a saved document's menu, the pencil in the PDF viewer, or Home > Markup for any PDF or photo on the phone (`app/markup.tsx`, `src/store/markup.ts`).

- The pages are drawn as private pictures in the cache (`markupShots` in `src/ocr/fileSource.ts`) and scroll one under the other.  One finger draws on any page, two fingers zoom and move.
- Nothing is written to the original: the downloaded PDF, the file on the phone and the PDF on the InterNyay web app are left exactly as they were. Marks live only in the `useMarkup` store, which is emptied when the screen closes and on sign-out. Only Save a copy makes anything new (below).
- Save a copy draws every page with its marks into a new PDF named "<name> (marked).pdf", kept on the phone (Open / Share). When the markup started from a saved InterNyay document, the same pages are also uploaded as a new document with that document's case, client and type, and every document list shows it directly above the original (`marksBesideOriginals` in `src/utils/docSearch.ts`, matched by the "(marked)" name). If the upload fails it waits in My Scans for retry. The original is never changed. Leaving without saving asks first.
- Like the scan editor, this is not in the web build, which shows a notice.

## Smart scanner (phone's own document scanner)

When Profile > Scan settings > Scanner is set to Phone scanner (the default is Live camera), Scan on Home, in a folder and on Review, plus Keep scanning and Retake in the editor, open the phone's own document scanner, which has its own fixed screen: Google's ML Kit Document Scanner on Android and Apple's VisionKit on iOS, through `react-native-document-scanner-plugin` (`src/pipeline/systemScanner.ts`). It finds the page edges live, captures by itself and returns pages that are already cropped and straightened, so those pages are kept whole with no page search (`importFromScanner` in `src/pipeline/importPages.ts`). The app's own camera (below) is the default, is used when the phone scanner is not available (an older development build, no Google Play services, camera access refused) and always for ID card mode. The web build has no phone scanner. Adding the package needs a new development build (`npm install`, then `eas build` or `npx expo run:android` / `run:ios`).

## Camera

Camera scans open the app's own camera (`app/camera.tsx`, `src/components/InAppCamera.tsx`) with Auto, Manual and ID card modes; Done goes straight to the page editor. In Auto mode the page is found by a TFLite page-finding model (`src/imaging/docModel.ts`, `src/imaging/mlDetect.ts`). The model shipped in `assets/models/document.tflite` is DocAligner (Apache-2.0, see `assets/models/README.md`), which gives four corner heatmaps; each heatmap's bright spot is the centre of that corner, and the four corners are snapped to the real edges. A segmentation model (a page / not-page mask) also works if the file is replaced (its mask is reduced to four corners), and a new model file needs a new development build. Without a model, or if it fails to load, the OpenCV and JavaScript searches described below are used. The OpenCV search runs on a 640 px frame (searched at 320).

`src/components/InAppCamera.tsx` is built on VisionCamera 5. Auto mode outlines the page with the same box and corner handles as the Crop screen. The page is searched on the live video itself: a small upright luma frame arrives on VisionCamera's frame thread, is searched natively with OpenCV when the build has it (the camera thread hands a shrunken frame to the main thread, and a few frames of the JavaScript search fill in whenever OpenCV misses), otherwise at its full small size (about 320 px on the long edge), with the thorough search while no page is locked and the quick one while one is followed (`src/imaging/frames.ts`, `src/imaging/autoCrop.ts`, both workletized), so the JS thread and the UI are not blocked. Both searches (OpenCV and JavaScript) look for the page on a half-size copy of that frame and then snap the corners to the real edges at the full small size, which makes each look about 6 times cheaper; while the JavaScript search keeps finding a page that OpenCV missed, it stays in charge, and OpenCV is tried again once it stops. About 14 looks a second are made. A page is only shown when its four sides sit on real image edges, so a finger or cable on the edge is not drawn as part of the page. The preview fills its box (`resizeMode="cover"`), which is what the point mapping assumes. Each result is only a target: the points are eased towards it on the UI thread every frame (Reanimated and Skia shared values), tiny changes are ignored so they do not tremble, and a sudden big jump is believed only when the next look agrees or is very certain (`src/imaging/liveTracker.ts`). The page is searched again on the captured photo and for the Crop screen's Auto button, which therefore answers at once; when the photo's own search finds nothing, the box that was on screen a moment before the shutter is kept (`reconcileQuad` in `src/imaging/live.ts`); while the page holds still, the live box averages its last three looks so it does not tremble. Pages down to about 9% of the picture are accepted. ID card mode shows the four corners of a card-shaped area labelled "ID card" and crops each shot to it. The light button turns the torch on, Add photo imports from the gallery without leaving the camera, and Done returns to the page editor with everything captured. Retake opens the same camera for a single page and replaces the page being retaken.

## Edge detection and text reading

For still photos (gallery import and Crop's Auto button) `src/imaging/nativeDetect.ts` first looks for the page with OpenCV (`react-native-fast-opencv`, native, needs a new development build): two Otsu masks (dark side, then bright side) and Canny edges give contours, each reduced to a four-sided shape and ranked by the same edge checks described below. The cuts are made one at a time and the search stops as soon as one finds a page scoring 0.8 or more, which saves about 40% of the native calls without changing what is found. When it finds nothing convincing, or the module is not in the build, the JavaScript detector below runs instead. Photos with no page found at a score of 0.6 or more get no crop box. For photos the model's answer, the OpenCV search and the JavaScript search are all judged by the same edge check (`judgeQuad`): a model answer whose four sides sit on real edges is taken at once, and otherwise the best supported answer of the three wins (the model keeps a small advantage), so a wrong model answer on an unusual photo no longer decides the crop. Every imported or captured photo is decoded once, already shrunk to the working size (`WORKING_EDGE`) with its EXIF rotation applied, and saved once; the page is looked for on that copy while it is copied into the draft, so the full-size picture is never re-saved or held in memory (`src/pipeline/importPages.ts`). ID card shots are cut from that same decode in memory: the guide box is kept as shares of the photo (`shareUnderBox` and `shareToRect` in `src/imaging/geometry.ts`), so it holds at any resolution.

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

- Camera capture, edge detection, flash and autofocus come from the in-app camera (VisionCamera). It needs a development build (`npx expo prebuild` or `eas build`); Expo Go cannot run it.
- Pending scans live in the app cache directory and are not included in device backups. The OS may clear them under storage pressure.
- Signing out deletes local scans, downloads and settings.

## PDF quality

Presets live in `src/constants.ts` (`QUALITY`): High 3200 px / JPEG 92, Balanced 2400 px / 85, Small 1700 px / 72, measured on the longest edge. Imported photos are kept up to `WORKING_EDGE` (3200 px) so High has real detail to work with. The phone viewer draws pages up to 2400 px wide (`PAGE_PX` in `app/pdf.tsx`). `react-native-pdf-thumbnail` cannot enlarge a page on its own, so `patches/` changes that; `npm install` applies the patch, and a new native build is needed after changing it.

## Original / Marked in the viewer

When a document has a marked copy (or is one), the PDF viewer shows an Original / Marked switch under the title (`markedPair` in `src/utils/docSearch.ts`). Tapping the other side downloads that document and replaces the viewer with it. The switch is hidden while marking up. The pair is matched by the "(marked)" name and the same case and client; the newest copy is shown.

## Markup drawing (no flash)

In the PDF viewer (`app/pdf.tsx`) and the Markup list (`app/markup.tsx`), strokes are drawn straight onto the page with Skia as vector paths, instead of redrawing the page as a new picture after every stroke and swapping it in. Strokes show at once, stay sharp at any zoom and no longer flash. The saved copy is still rendered from the same strokes (`renderToFile`). Touches that move less than 0.75 px are skipped, and the live ink stays up one frame after the pen is lifted so the committed stroke is drawn before it goes. The highlighter on screen is a plain 45% yellow; the saved PDF multiplies it with the page, so text under it stays darker there.

## Workspace (LiquidText style)

A document opens as a plain PDF. The pencil on a document (and the Workspace row on the home tab) opens the document's **Workspace**: a strip of the case's documents on the left, the PDF in the middle and the workspace canvas on the right, with one tool bar underneath. The `<>` handle switches between both, only the PDF, or only the workspace.

- **Tool dock:** one floating dock (`src/components/WorkspaceDock.tsx`; tap outside the panel to close it) over the bottom of the screen. The bar shows Select, Pen, Marker, Eraser, Colour, InkBox, a More arrow and Hide. More opens a panel above it with colour swatches, a thickness slider and a grid (InkBox, Heading, Undo, Redo, Fit, Zoom out / in, Files). Open / expanded state is remembered.
- **Colours everywhere:** the Colour button, the colour of a selected card and the colour of a new link all open the same panel (`src/components/ColorPopup.tsx`): 24 ready colours, "My colours" (up to 8) and a circular colour wheel (`ColorWheel.tsx`) with a brightness slider and a hex field. Tap + to mix a colour: the ready colours step aside and Use applies the colour and keeps it (press and hold a saved colour to remove it).
- **Cards:** double tap a card to edit its text. The pen, marker and eraser draw on the canvas behind the cards.
- **Pen size:** Size sets the thickness of the pen and the marker, on the PDF and on the canvas. Each canvas stroke keeps its own thickness.
- **Text Select:** as soon as the workspace opens the pages around the one on screen are read on the device (and cached in `src/workspace/wordCache.ts`), so selecting never waits. Press on text and drag: the selection snaps to whole words and is shaded as tight boxes per run of words, so margins, gaps between table columns and blank space are never highlighted (`src/workspace/textSelect.ts`). A box dragged over text takes its words from the page text the same way. Lifting the finger adds the excerpt card at once (its picture is cut out afterwards). Dragging over a picture, or a page with no readable text, cuts out a rectangle. Collected text stays highlighted in yellow on the page, with a blue bar beside it, a tick on the left edge and a scroll thumb on the right.
- **Blue arrow (source link):** the arrow on an excerpt scrolls the PDF to the exact words the excerpt was taken from, flashes just those lines, and draws a blue connector line from the card to the source for a few seconds. Excerpts from another document open that document at the same spot (`focus` and `mark` route parameters, `focusParam` / `parseFocus` in `src/workspace/logic.ts`). Tap a yellow highlight or its blue bar and the canvas centres on its card. Line positions are kept on the phone (`src/workspace/sourceLines.ts`); picks made before that, or on another device, get their lines from the page text once it is read, and a picture keeps a thin outline.
- **Cards:** excerpts, InkBoxes and headings have soft shadows, a source line with a page chip, and a text / picture switch. A selected card shows a resize handle and a bar with Edit, Link, Duplicate, quick colours, the colour wheel and Delete. A selected card's links show a button on the line to remove it.
- **Canvas:** dotted sheet that follows light and dark mode, curved links with ring ends and their own colour, Fit to show everything, and Undo / Redo for ink, erasing, moves, resizes, colours, text edits, links, duplicates and deleted cards.
- **Add Photo (+ in the strip):** take a picture or pick one; it becomes a picture card.
- **Remembered:** each document opens where you left it (page, zoom, and the Workspace layout), and each canvas opens where you left it.
- **Sync:** saved on the phone first (SQLite) and synced to InterNyay (`/api/workspaces`, backend migration `V81__workspaces.sql`). Newest edit wins; works offline. Profile > Open my workspaces lists them all.
- Code: `app/pdf.tsx`, `src/components/WorkspaceBoard.tsx`, `src/components/WorkspaceDock.tsx`, `src/components/ColorPopup.tsx`, `src/components/ColorWheel.tsx`, `src/workspace/*`, `src/store/workspace.ts`, `app/workspaces.tsx`, `app/workspace.tsx`.

## Page detector: speed and accuracy notes

- The model gets a **colour** picture (BGR, as DocAligner was trained). Photos pass colour from the decoded image; the live camera builds it from the frame's colour planes. Frames without colour planes fall back to grey.
- On first load the app tries the platform accelerator (Android GPU, iOS Core ML), keeps it only if its output matches the CPU and it is more than 1.25x faster; otherwise it stays on the CPU.
- The camera looks every 70 ms while the page outline is moving and every 260 ms once it is steady.
- Resampling tables are cached, so the per-look work is lighter.
