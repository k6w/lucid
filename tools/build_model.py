"""Builds public/models/nafnet64 from the released weights.

    python -m venv venv && venv/bin/pip install numpy onnx safetensors
    curl -LO https://huggingface.co/Illaitar/dbis/resolve/main/dbis-NAFNet-UniMotionDeblur/dbis-NAFNet-UniMotionDeblur.safetensors
    venv/bin/python tools/build_model.py dbis-NAFNet-UniMotionDeblur.safetensors public/models/nafnet64

Writes the weights at 8 bits per output channel, split into files that Git and GitHub Pages accept,
and two small ONNX graphs (float16 and float32) whose tensors point into the expanded weights
(src/neural/model.ts does the expanding). The network is NAFNet-64 with its scale and shift
parameters already folded into the neighbouring convolutions.

Two details keep half precision safe: normalisation statistics are computed in float32, and the
global average is taken one axis at a time, because summing 384 x 384 values overflows float16.
"""
import hashlib
import json
import sys
from pathlib import Path

import numpy as np
import onnx
from onnx import TensorProto as T
from onnx import helper as H
from safetensors.numpy import load_file

SOURCE_SHA256 = "fe56ca6a6cc8f2bb8b86e59992c77b3e06925d4a88e3902ddf57fa0b2e6b58f0"
PART_BYTES = 18 * 1024 * 1024
ENC, MID, DEC = (1, 1, 1, 28), 1, (1, 1, 1, 1)


def pack(weights):
    """The joined weight file and the table that describes it."""
    blob, tensors = bytearray(), []
    for name in sorted(weights):
        a = weights[name].astype("<f4")
        entry = dict(name=name, shape=list(a.shape), kind="q8" if a.ndim == 4 else "f4", offset=len(blob))
        if a.ndim == 4:
            flat = a.reshape(a.shape[0], -1)
            step = np.maximum(np.abs(flat).max(1), 1e-12) / 127
            blob += step.astype("<f4").tobytes()
            blob += np.clip(np.rint(flat / step[:, None]), -127, 127).astype(np.int8).tobytes()
        else:
            blob += a.tobytes()
        blob += bytes(-len(blob) % 4)
        tensors.append(entry)
    return bytes(blob), tensors


def graph(weights, tensors, dtype):
    half = dtype == T.FLOAT16
    width = 2 if half else 4
    nodes, inits, offset = [], [], 0
    for t in tensors:
        count = int(np.prod(t["shape"]))
        p = T(name=t["name"], data_type=dtype, dims=t["shape"], data_location=T.EXTERNAL)
        for key, value in (("location", "weights.bin"), ("offset", offset), ("length", count * width)):
            p.external_data.add(key=key, value=str(value))
        inits.append(p)
        offset += count * width
    const = onnx.numpy_helper.from_array
    inits += [const(np.array(1e-6, np.float32), "eps")] + [const(np.array([a], np.int64), f"axis{a}") for a in (1, 2, 3)]

    def op(kind, *inputs, outputs=1, **attrs):
        out = [f"t{len(nodes)}_{j}" for j in range(outputs)]
        nodes.append(H.make_node(kind, list(inputs), out, **attrs))
        return out[0] if outputs == 1 else out

    def conv(x, key, **attrs):
        inputs = [x, f"{key}.weight"] + ([f"{key}.bias"] if f"{key}.bias" in weights else [])
        return op("Conv", *inputs, kernel_shape=list(weights[f"{key}.weight"].shape[2:]), **attrs)

    def mean(x, axis):
        return op("ReduceMean", x, f"axis{axis}", keepdims=1)

    def norm(x):
        if half:
            x = op("Cast", x, to=T.FLOAT)
        d = op("Sub", x, mean(x, 1))
        y = op("Div", d, op("Sqrt", op("Add", mean(op("Mul", d, d), 1), "eps")))
        return op("Cast", y, to=T.FLOAT16) if half else y

    def gate(x):
        a, b = op("Split", x, outputs=2, axis=1, num_outputs=2)
        return op("Mul", a, b)

    def block(x, p):
        channels = weights[f"{p}conv2.weight"].shape[0]
        g = gate(conv(conv(norm(x), f"{p}conv1"), f"{p}conv2", pads=[1] * 4, group=channels))
        attention = conv(mean(mean(g, 3), 2), f"{p}sca")
        y = op("Add", x, conv(op("Mul", g, attention), f"{p}conv3"))
        return op("Add", y, conv(gate(conv(norm(y), f"{p}conv4")), f"{p}conv5"))

    x, skips = conv("input", "intro", pads=[1] * 4), []
    for i, n in enumerate(ENC):
        for j in range(n):
            x = block(x, f"encoders.{i}.{j}.")
        skips.append(x)
        x = conv(x, f"downs.{i}", strides=[2, 2])
    for j in range(MID):
        x = block(x, f"middle_blks.{j}.")
    for i, n in enumerate(DEC):
        x = op("Add", op("DepthToSpace", conv(x, f"ups.{i}.0"), blocksize=2, mode="CRD"), skips[-1 - i])
        for j in range(n):
            x = block(x, f"decoders.{i}.{j}.")
    nodes.append(H.make_node("Add", [conv(x, "ending", pads=[1] * 4), "input"], ["output"]))

    def io(name):
        return H.make_tensor_value_info(name, dtype, [1, 3, "h", "w"])

    body = H.make_graph(nodes, "nafnet64", [io("input")], [io("output")], inits)
    return H.make_model(body, opset_imports=[H.make_opsetid("", 18)], ir_version=9).SerializeToString()


def main(source, out):
    if hashlib.sha256(Path(source).read_bytes()).hexdigest() != SOURCE_SHA256:
        raise SystemExit("unexpected source weights (SHA-256 differs)")
    weights = load_file(source)
    blob, tensors = pack(weights)
    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)
    parts = []
    for i in range(0, len(blob), PART_BYTES):
        data, name = blob[i : i + PART_BYTES], f"weights.{i // PART_BYTES}.bin"
        (out / name).write_bytes(data)
        parts.append(dict(file=name, bytes=len(data), sha256=hashlib.sha256(data).hexdigest()))
    for name, dtype in (("fp16", T.FLOAT16), ("fp32", T.FLOAT)):
        (out / f"nafnet64.{name}.onnx").write_bytes(graph(weights, tensors, dtype))
    manifest = dict(id=hashlib.sha256(blob).hexdigest()[:12], bytes=len(blob), parts=parts, tensors=tensors)
    (out / "model.json").write_text(json.dumps(manifest, separators=(",", ":")) + "\n")
    print(manifest["id"], len(blob), "bytes in", len(parts), "parts")


if __name__ == "__main__":
    main(*sys.argv[1:])
