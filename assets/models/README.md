# Page-finding model

`document.tflite` is **DocAligner** (lcnet100 heatmap model) by Ze Yuan / DocsaidLab, https://github.com/DocsaidLab/DocAligner,
licensed under the Apache License 2.0 (`DOCALIGNER_LICENSE.txt`). It takes a 256 x 256 colour picture (values 0..1)
and returns four 128 x 128 heatmaps, one per page corner (top-left, top-right, bottom-right, bottom-left).

It was made from the unmodified ONNX file `lcnet100_h_e_bifpn_256_fp32.onnx` (as published in
https://github.com/pow4you/DocAlignerJS, also Apache-2.0) in two steps:

1. `tools/docaligner_rewrite_einsum.py` replaces the network's 20 `Einsum` weighted sums (`sum(w[i] * x[i])`) with
   Reshape, Mul and ReduceSum. The results are identical (checked: largest difference 0). This is needed because
   the TFLite runtime on the phone cannot run the custom operation the converter would otherwise make.
2. `onnx2tf -i model_noeinsum.onnx -o out`, keeping the float32 file (`model_noeinsum_float32.tflite`). The float16 file
   does not load in the standard TFLite interpreter.

The TFLite model matches the ONNX model to about 1e-6 on test pictures. It only uses built-in TFLite operations.

Any other model with the same job can replace it: a corner model with four heatmap channels, or a segmentation model
that returns a page / not-page mask. Sizes, layouts and types are read from the model (`src/imaging/mlDetect.ts`).
