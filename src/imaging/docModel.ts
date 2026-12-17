import type { ModelSource } from 'react-native-fast-tflite'

// The page-finding model that looks for the page on the camera and on photos: DocAligner (lcnet100, Apache-2.0,
// see assets/models/README.md), which gives four corner heatmaps. A segmentation model (a page / not-page mask)
// also works: replace the file and nothing else needs to change, see mlDetect.ts. If the model cannot load, the
// OpenCV and JavaScript detectors are used. Make `docModelSource` return null to turn the model off.
//
// A new model file needs a new development build (the TFLite library is native).
// Read when the model is first needed, and null if the file is not in the build.
export function docModelSource(): ModelSource | null {
  try {
    return require('../../assets/models/document.tflite') as ModelSource
  } catch {
    return null
  }
}

// 'nnapi' / 'android-gpu' / 'core-ml' are faster but do not run every model; the CPU (empty list) always works.
export const DOC_MODEL_DELEGATES: ('nnapi' | 'android-gpu' | 'core-ml' | 'metal')[] = []

// Channel order of a colour input. DocAligner's own code reads pictures with OpenCV (blue, green, red).
export const DOC_MODEL_CHANNELS: 'bgr' | 'rgb' = 'bgr'

// Tried once when the model first loads, and used only if it gives the same answer as the CPU and is clearly faster.
export const DOC_MODEL_TRIAL_DELEGATES: Record<string, ('nnapi' | 'android-gpu' | 'core-ml' | 'metal')[]> = { android: ['android-gpu'], ios: ['core-ml'] }

// How float32 inputs are scaled: 'unit' is 0..1 (DocAligner), 'signed' is -1..1. uint8 inputs are always passed as 0..255.
export const DOC_MODEL_INPUT_RANGE: 'unit' | 'signed' = 'unit'

// A pixel counts as "page" when a segmentation model is at least this sure. (Corner models use their own limit.)
export const DOC_MODEL_THRESHOLD = 0.5
