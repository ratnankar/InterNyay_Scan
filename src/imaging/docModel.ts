import type { ModelSource } from 'react-native-fast-tflite'

// The document-segmentation model that finds the page on the camera and on photos.
//
// To switch it on:
//   1. Put the model in assets/models/ (for example assets/models/document.tflite).
//   2. Replace `null` below with:  require('../../assets/models/document.tflite')
//   3. Make a new development build (the TFLite library is native).
//
// The model only needs an image input and a "page / not page" output (a mask, one value per pixel). Input size and
// layout (NHWC or NCHW), input type (uint8 or float32) and output layout are read from the model itself, see
// mlDetect.ts. While this is null, or when the model cannot load, the OpenCV and JavaScript detectors are used.
export const DOC_MODEL_SOURCE: ModelSource | null = null

// 'nnapi' / 'android-gpu' / 'core-ml' are faster but do not run every model; the CPU (empty list) always works.
export const DOC_MODEL_DELEGATES: ('nnapi' | 'android-gpu' | 'core-ml' | 'metal')[] = []

// How float32 inputs are scaled: 'unit' is 0..1, 'signed' is -1..1. uint8 inputs are always passed as 0..255.
export const DOC_MODEL_INPUT_RANGE: 'unit' | 'signed' = 'unit'

// A pixel counts as "page" when the model is at least this sure.
export const DOC_MODEL_THRESHOLD = 0.5
