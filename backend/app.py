"""
RF-DETR Object Detection Backend — Modal + TensorRT
====================================================
Model: RF-DETR Medium (576x576), 8 construction-site classes
GPU:   L4 (fp16 TensorRT engine)
"""

from __future__ import annotations

import base64
import io
import json
import os
import subprocess
from pathlib import Path

import modal
import numpy as np

# ---------------------------------------------------------------------------
# Constants
# ---------------------------------------------------------------------------

ONNX_PATH   = "/onnx/inference_model.onnx"
ENGINE_PATH = "/engine/rt-detr.engine"
INPUT_RES   = 576   # rfdetr_medium was trained at 576 × 576
NUM_CLASSES = 8
CLASS_NAMES = [
    "pedestrian",
    "car",
    "truck",
    "dump_truck",
    "excavator",
    "backhoe_loader",
    "wheel_loader",
    "heavy_machinery",
]

# ImageNet normalisation constants
_MEAN = np.array([0.485, 0.456, 0.406], dtype=np.float32)
_STD  = np.array([0.229, 0.224, 0.225], dtype=np.float32)


def _check_cudart(err) -> None:
    """Raise on any non-success cudart return code.

    cuda-python functions return a tuple `(err, *outputs)` — unwrap if needed.
    """
    from cuda import cudart
    if isinstance(err, tuple):
        err = err[0]
    if err != cudart.cudaError_t.cudaSuccess:
        raise RuntimeError(f"cudart error: {err}")

# ---------------------------------------------------------------------------
# Modal image — CUDA 12.2 base + TensorRT via NVIDIA index
# ---------------------------------------------------------------------------

cuda_image = (
    modal.Image.from_registry(
        "nvidia/cuda:12.2.0-devel-ubuntu22.04",
        add_python="3.10",
    )
    .run_commands(
        "apt-get update -y && apt-get install -y libgl1-mesa-glx libglib2.0-0",
    )
    .pip_install(
        "tensorrt-cu12==10.3.0",     # CUDA-12 build — matches base image
        "cuda-python==12.6.0",       # official NVIDIA bindings (pure wheel)
        "opencv-python-headless",
        "onnx",
        "numpy<2",                    # TRT 10.3 has ABI issues with numpy 2.x
        "pillow",
        "fastapi[standard]",
        extra_index_url="https://pypi.nvidia.com",
    )
)

# Volumes
# - onnx_vol   : holds the source ONNX (uploaded once via `modal volume put rfdetr-models`)
# - engine_vol : caches the compiled TensorRT engine across cold starts
onnx_vol   = modal.Volume.from_name("rfdetr-models",      create_if_missing=False)
engine_vol = modal.Volume.from_name("rfdetr-engine-vol",  create_if_missing=True)

app = modal.App("rfdetr-detection")


# ---------------------------------------------------------------------------
# Detector class — GPU container with persistent TensorRT engine
# ---------------------------------------------------------------------------

@app.cls(
    image=cuda_image,
    gpu="L4",
    scaledown_window=60,
    volumes={
        "/onnx":   onnx_vol,
        "/engine": engine_vol,
    },
)
class Detector:
    """Loads (or compiles) the TensorRT engine on first start, then serves
    inference requests via a web endpoint."""

    # ------------------------------------------------------------------ #
    # Lifecycle                                                            #
    # ------------------------------------------------------------------ #

    @modal.enter()
    def setup(self) -> None:
        import tensorrt as trt
        from cuda import cudart

        self.trt    = trt
        self.cudart = cudart
        self.logger = trt.Logger(trt.Logger.WARNING)

        # Initialise CUDA runtime on this device
        _check_cudart(cudart.cudaSetDevice(0))
        err, self.stream = cudart.cudaStreamCreate()
        _check_cudart(err)

        if not Path(ENGINE_PATH).exists():
            self._compile_engine()

        with open(ENGINE_PATH, "rb") as fh:
            engine_data = fh.read()

        runtime      = trt.Runtime(self.logger)
        self.engine  = runtime.deserialize_cuda_engine(engine_data)
        self.context = self.engine.create_execution_context()
        self._allocate_buffers()

    def _compile_engine(self) -> None:
        """Compile ONNX → TensorRT fp16 engine using the Python API
        (trtexec is not shipped with the pip `tensorrt` package)."""
        print("No TRT engine found — compiling ONNX → TensorRT (fp16)…")
        trt = self.trt

        os.makedirs(os.path.dirname(ENGINE_PATH), exist_ok=True)

        builder = trt.Builder(self.logger)
        network = builder.create_network(
            1 << int(trt.NetworkDefinitionCreationFlag.EXPLICIT_BATCH)
        )
        parser  = trt.OnnxParser(network, self.logger)
        with open(ONNX_PATH, "rb") as fh:
            if not parser.parse(fh.read()):
                errors = "\n".join(str(parser.get_error(i)) for i in range(parser.num_errors))
                raise RuntimeError(f"ONNX parse failed:\n{errors}")

        config = builder.create_builder_config()
        config.set_memory_pool_limit(trt.MemoryPoolType.WORKSPACE, 4 << 30)   # 4 GB
        if builder.platform_has_fast_fp16:
            config.set_flag(trt.BuilderFlag.FP16)

        serialized = builder.build_serialized_network(network, config)
        if serialized is None:
            raise RuntimeError("TensorRT engine build returned None.")
        with open(ENGINE_PATH, "wb") as fh:
            fh.write(serialized)

        print(f"Engine compiled — {Path(ENGINE_PATH).stat().st_size / 1e6:.1f} MB")
        engine_vol.commit()   # persist compiled engine across cold starts

    def _allocate_buffers(self) -> None:
        """TRT 10.x tensor-based API using cuda-python for device memory."""
        cudart  = self.cudart
        engine  = self.engine
        trt     = self.trt
        context = self.context

        self.h_inputs:  dict[str, np.ndarray] = {}
        self.h_outputs: dict[str, np.ndarray] = {}
        self.d_inputs:  dict[str, int]        = {}
        self.d_outputs: dict[str, int]        = {}
        self.output_shapes: dict[str, tuple]  = {}
        self.input_name: str | None = None

        for i in range(engine.num_io_tensors):
            name     = engine.get_tensor_name(i)
            shape    = tuple(engine.get_tensor_shape(name))
            np_dtype = trt.nptype(engine.get_tensor_dtype(name))
            mode     = engine.get_tensor_mode(name)
            size     = int(np.prod(shape))

            h_mem = np.empty(size, dtype=np_dtype)
            err, d_mem = cudart.cudaMalloc(h_mem.nbytes)
            _check_cudart(err)
            context.set_tensor_address(name, int(d_mem))

            if mode == trt.TensorIOMode.INPUT:
                self.h_inputs[name] = h_mem
                self.d_inputs[name] = int(d_mem)
                self.input_name     = name
            else:
                self.h_outputs[name]     = h_mem
                self.d_outputs[name]     = int(d_mem)
                self.output_shapes[name] = shape

    # ------------------------------------------------------------------ #
    # Pre / Post processing                                                #
    # ------------------------------------------------------------------ #

    def _preprocess(self, image_bytes: bytes) -> np.ndarray:
        import cv2

        arr = np.frombuffer(image_bytes, dtype=np.uint8)
        img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
        if img is None:
            raise ValueError("Cannot decode image bytes.")
        img = cv2.cvtColor(img, cv2.COLOR_BGR2RGB)
        img = cv2.resize(img, (INPUT_RES, INPUT_RES), interpolation=cv2.INTER_LINEAR)
        img = img.astype(np.float32) / 255.0
        img = (img - _MEAN) / _STD
        img = np.ascontiguousarray(img.transpose(2, 0, 1)[None])   # NCHW
        return img

    @staticmethod
    def _cxcywh_to_xyxy_norm(boxes: np.ndarray) -> np.ndarray:
        """Convert normalised cx,cy,w,h → normalised x1,y1,x2,y2 clamped to [0,1]."""
        cx, cy, w, h = boxes[:, 0], boxes[:, 1], boxes[:, 2], boxes[:, 3]
        x1 = np.clip(cx - w / 2, 0.0, 1.0)
        y1 = np.clip(cy - h / 2, 0.0, 1.0)
        x2 = np.clip(cx + w / 2, 0.0, 1.0)
        y2 = np.clip(cy + h / 2, 0.0, 1.0)
        return np.stack([x1, y1, x2, y2], axis=-1)

    def _postprocess(
        self,
        dets:   np.ndarray,   # [N, 4]  cxcywh normalised
        logits: np.ndarray,   # [N, C]  raw logits
        conf_threshold: float = 0.25,
    ) -> tuple[list, list, list]:
        scores_all = 1.0 / (1.0 + np.exp(-logits))   # sigmoid → [N, C]

        max_scores = scores_all.max(axis=-1)
        max_labels = scores_all.argmax(axis=-1)

        mask = max_scores >= conf_threshold
        if not mask.any():
            return [], [], []

        boxes_filt  = dets[mask]
        scores_filt = max_scores[mask]
        labels_filt = max_labels[mask]

        # Sort descending, keep top-100
        order       = np.argsort(scores_filt)[::-1][:100]
        boxes_xyxy  = self._cxcywh_to_xyxy_norm(boxes_filt[order])

        return (
            boxes_xyxy.tolist(),
            labels_filt[order].tolist(),
            scores_filt[order].tolist(),
        )

    # ------------------------------------------------------------------ #
    # Inference                                                            #
    # ------------------------------------------------------------------ #

    def _run_trt(self, image_bytes: bytes) -> tuple[np.ndarray, np.ndarray]:
        cudart  = self.cudart
        context = self.context
        stream  = self.stream

        img = self._preprocess(image_bytes)

        # Host → device
        input_name = self.input_name
        np.copyto(self.h_inputs[input_name], img.ravel())
        h_in = self.h_inputs[input_name]
        _check_cudart(cudart.cudaMemcpyAsync(
            self.d_inputs[input_name], h_in.ctypes.data, h_in.nbytes,
            cudart.cudaMemcpyKind.cudaMemcpyHostToDevice, stream,
        ))

        # TRT 10.x execute with pre-bound tensor addresses
        context.execute_async_v3(stream_handle=stream)

        # Device → host
        for name, d_mem in self.d_outputs.items():
            h_out = self.h_outputs[name]
            _check_cudart(cudart.cudaMemcpyAsync(
                h_out.ctypes.data, d_mem, h_out.nbytes,
                cudart.cudaMemcpyKind.cudaMemcpyDeviceToHost, stream,
            ))
        _check_cudart(cudart.cudaStreamSynchronize(stream))

        output_names = list(self.h_outputs.keys())

        # outputs[0] = dets [1, N, 4], outputs[1] = logits [1, N, C]
        dets   = self.h_outputs[output_names[0]].reshape(self.output_shapes[output_names[0]])
        logits = self.h_outputs[output_names[1]].reshape(self.output_shapes[output_names[1]])

        # Remove batch dimension
        if dets.ndim == 3:
            dets = dets[0]
        if logits.ndim == 3:
            logits = logits[0]

        return dets, logits

    # ------------------------------------------------------------------ #
    # Web endpoint                                                         #
    # ------------------------------------------------------------------ #

    @modal.fastapi_endpoint(method="POST", docs=True)
    def detect(self, request: dict) -> dict:
        """
        Accepts JSON: { "image": "<base64-encoded image>", "conf_threshold": 0.25 }
        Returns JSON: { "bboxes": [[x1,y1,x2,y2], …], "labels": ["car", …], "scores": [0.9, …], … }
        """
        from fastapi.responses import JSONResponse

        image_b64 = request.get("image")
        if not image_b64:
            return JSONResponse({"error": "No 'image' field in request body."}, status_code=400)

        conf_threshold = float(request.get("conf_threshold", 0.25))

        try:
            image_bytes = base64.b64decode(image_b64)
            dets, logits = self._run_trt(image_bytes)
            bboxes, label_ids, scores = self._postprocess(dets, logits, conf_threshold)
        except Exception as exc:
            return JSONResponse({"error": str(exc)}, status_code=500)

        return {
            "bboxes":      bboxes,
            "labels":      [CLASS_NAMES[i] for i in label_ids],
            "label_ids":   label_ids,
            "scores":      scores,
            "class_names": CLASS_NAMES,
            "input_res":   INPUT_RES,
        }
