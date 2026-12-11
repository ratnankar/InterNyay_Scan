Put the page-finding model here as `document.tflite`, then follow the three steps in `src/imaging/docModel.ts`.

The model must take one image and return a page / not-page mask (one value per pixel). Input size, layout and
type are read from the model, so no code change is needed for a different model.
