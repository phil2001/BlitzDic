"""Build ONNX model directories for fine-tuned Parakeet v3 models such as Mediform/parakeet-medical-de.

Mediform publishes only MLX-layout safetensors. The network is unchanged
nvidia/parakeet-tdt-0.6b-v3, so this script takes the ONNX export of that
base model (onnx-asr or sherpa-onnx layout) and replaces every weight
with the fine-tuned one. The exporter names many weights onnx::MatMul_1234,
so each ONNX weight is first located exactly (relative error < 1e-4) among
the base model's MLX weights (mlx-community/parakeet-tdt-0.6b-v3), and the
fine-tuned tensor of the same name replaces it. Batch norms are folded into
the depthwise convolutions as the ONNX export does. Fails on any ambiguity.

Usage: python -I scripts/export-parakeet-weights.py onnx-asr|sherpa <base-onnx-dir>
       <base-mlx.safetensors> <tuned-mlx.safetensors> <out-dir>
Writes the base directory's ONNX files with the tuned weights, their .int8
variants and the vocabulary files. The same works for any Parakeet v3
fine-tune in MLX layout, Parakeet Ultra included.
"""
import itertools
import json
import shutil
import struct
import sys
from pathlib import Path

import numpy as np
import onnx
from onnx import numpy_helper
DTYPES = {'F32': np.float32, 'F16': np.float16, 'BF16': np.uint16, 'I64': np.int64}


def load_file(path):
    """Read safetensors as float32; numpy has no bfloat16 (Parakeet Ultra MLX uses it)."""
    with open(path, 'rb') as f:
        size = struct.unpack('<Q', f.read(8))[0]
        header = json.loads(f.read(size))
        data = f.read()
    tensors = {}
    for name, info in header.items():
        if name == '__metadata__':
            continue
        start, end = info['data_offsets']
        raw = np.frombuffer(data[start:end], dtype=DTYPES[info['dtype']])
        if info['dtype'] == 'BF16':
            raw = (raw.astype(np.uint32) << 16).view(np.float32)
        if info['dtype'] == 'I64':
            continue  # Batch-norm step counters.
        tensors[name] = raw.astype(np.float32).reshape(info['shape'])
    return tensors

EPS_BN = 1e-5


def signature(name):
    return tuple(int(part) for part in name.replace('_l', '.').split('.') if part.isdigit())


def align(original, bridge):
    """Original-precision weights under the names and layout of an MLX conversion of them.

    MLX conversions may round (Parakeet Ultra: float16 original, bfloat16 MLX). Each MLX
    tensor is matched to the original tensor with the same layer numbers that equals it
    after a transpose, within rounding (relative error < 1 %); its values are then used.
    """
    pool = dict(original)
    for name in list(original):  # MLX stores one LSTM bias: input and recurrent bias summed.
        if 'bias_ih_l' in name:
            pool[name.replace('bias_ih_l', 'bias_sum_l')] = original[name] + original[name.replace('bias_ih', 'bias_hh')]
    aligned = {}
    for name, target in bridge.items():
        errors = {}  # Best error per original tensor; transposes of one tensor are one candidate.
        same_layer = [key for key, value in pool.items()
                      if value.size == target.size and signature(key) == signature(name)]
        # Names outside the numbered layers differ in their numbers ("joint_net.2" / "head").
        keys = same_layer or [key for key, value in pool.items() if value.size == target.size]
        for key in keys:
            value = pool[key]
            for perm in ([None] if value.ndim < 2 else list(itertools.permutations(range(value.ndim)))):
                candidate = value if perm is None else np.transpose(value, perm)
                if candidate.shape != target.shape:
                    continue
                err = np.linalg.norm(candidate - target) / (np.linalg.norm(target) + 1e-12)
                if err < errors.get(key, (np.inf,))[0]:
                    errors[key] = (err, candidate)
        ranked = sorted(errors.values(), key=lambda item: item[0])
        best_err, best = ranked[0] if ranked else (np.inf, None)
        second = ranked[1][0] if len(ranked) > 1 else np.inf
        if best is None or best_err > 0.01 or second < 0.05:
            raise SystemExit(f'Originalgewicht für {name} nicht eindeutig gefunden ({best_err:.4f}/{second:.4f}).')
        aligned[name] = np.ascontiguousarray(best, dtype=np.float32)
    return aligned


def lstm_gates(w):
    """MLX/PyTorch gate order i,f,g,o -> ONNX i,o,f,c along axis 0."""
    i, f, g, o = np.split(w, 4, axis=0)
    return np.concatenate([i, o, f, g], axis=0)


def candidates(st):
    """Fine-tuned tensors in ONNX layout, keyed by their source name."""
    out = {}
    for name, w in st.items():
        if name.startswith('encoder.'):
            short = name[len('encoder.'):]
        else:
            short = name
        if short.endswith('conv.depthwise_conv.weight'):
            prefix = name[:-len('depthwise_conv.weight')]
            gamma, beta = st[prefix + 'batch_norm.weight'], st[prefix + 'batch_norm.bias']
            mean, var = st[prefix + 'batch_norm.running_mean'], st[prefix + 'batch_norm.running_var']
            scale = gamma / np.sqrt(var + EPS_BN)
            out[name + '#fused'] = np.transpose(w, (0, 2, 1)) * scale[:, None, None]
            out[name + '#fusedbias'] = beta - mean * scale
            continue
        if 'batch_norm' in short:
            continue
        if 'lstm' in name:
            if name.endswith('.bias'):
                b = lstm_gates(w)
                out[name] = np.concatenate([b, np.zeros_like(b)])[None]
            else:
                out[name] = lstm_gates(w)[None]
            continue
        if w.ndim == 4:      # conv2d (out, kh, kw, in)
            out[name] = np.transpose(w, (0, 3, 1, 2))
        elif w.ndim == 3:    # conv1d (out, k, in)
            out[name] = np.transpose(w, (0, 2, 1))
        else:
            out[name] = w
            if w.ndim == 2 and 'embed' not in name:
                out[name + '#T'] = w.T  # Linear weights become MatMul inputs.
    return out


def usage(key):
    """A source tensor is used once; a fused bias counts on its own."""
    return key if key.endswith('#fusedbias') else key.split('#')[0]


def folded(key, w):
    """ONNX splits an LSTM bias into input and recurrent halves; MLX stores their sum."""
    if 'lstm' in key and key.endswith('.bias'):
        first, second = np.split(w, 2, axis=-1)
        return first + second
    return w


def replace(model_path, base_cands, tuned_cands, used, out_path, external):
    """Find each ONNX weight among the base model's tensors, then take the tuned one."""
    model = onnx.load(str(model_path))
    by_shape = {}
    for key, w in base_cands.items():
        by_shape.setdefault(tuple(w.shape), []).append(key)
    for init in model.graph.initializer:
        base = numpy_helper.to_array(init)
        if base.dtype != np.float32 or base.size < 2:
            continue
        scale = np.linalg.norm(base) + 1e-12
        matches = [key for key in by_shape.get(tuple(base.shape), [])
                   if usage(key) not in used
                   and np.linalg.norm(folded(key, base_cands[key]) - folded(key, base)) / scale < 1e-4]
        if len(matches) != 1:
            raise SystemExit(f'Keine eindeutige Zuordnung für {init.name} {base.shape}: {matches}')
        key = matches[0]
        used.add(usage(key))
        tuned = tuned_cands[key].astype(np.float32)
        change = np.linalg.norm(tuned - base) / scale
        init.CopyFrom(numpy_helper.from_array(tuned, init.name))
        print(f'{init.name:40s} <- {key:60s} Änderung {change:.4f}')
    if external:
        onnx.save(model, str(out_path), save_as_external_data=True, all_tensors_to_one_file=True,
                  location=out_path.name + '.data', size_threshold=1024)
    else:
        onnx.save(model, str(out_path))


LAYOUTS = {
    # onnx-asr (istupakov/parakeet-tdt-0.6b-v3-onnx): decoder and joiner in one file.
    'onnx-asr': {'files': [('encoder-model.onnx', True), ('decoder_joint-model.onnx', False)],
                 'copy': ['vocab.txt', 'config.json']},
    # sherpa-onnx (csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3): hotwords need this one.
    'sherpa': {'files': [('encoder.onnx', True), ('decoder.onnx', False), ('joiner.onnx', False)],
               'copy': ['tokens.txt', 'bpe.vocab']},
}


def main(layout, base_dir, base_weights, tuned_weights, out_dir, original_weights=None):
    spec = LAYOUTS[layout]
    base_dir, out_dir = Path(base_dir), Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    base_cands = candidates(load_file(base_weights))
    tuned = load_file(tuned_weights)
    if original_weights:
        tuned = align(load_file(original_weights), tuned)
    tuned_cands = candidates(tuned)
    if base_cands.keys() != tuned_cands.keys() or any(
            base_cands[k].shape != tuned_cands[k].shape for k in base_cands):
        raise SystemExit('Das feinjustierte Modell hat nicht die Struktur von Parakeet v3.')
    used = set()
    for name, external in spec['files']:
        replace(base_dir / name, base_cands, tuned_cands, used, out_dir / name, external)
    sources = {usage(k) for k in base_cands}
    missing = sources - used
    if missing:
        raise SystemExit(f'Nicht übertragene Gewichte: {sorted(missing)[:10]} ({len(missing)})')
    for name in spec['copy']:
        shutil.copy(base_dir / name, out_dir / name)
    from onnxruntime.quantization import QuantType, quantize_dynamic
    for name, _ in spec['files']:
        stem = name[:-len('.onnx')]
        quantize_dynamic(str(out_dir / name), str(out_dir / f'{stem}.int8.onnx'), weight_type=QuantType.QInt8)
    print('Fertig:', out_dir)


if __name__ == '__main__':
    if len(sys.argv) not in (6, 7) or sys.argv[1] not in LAYOUTS:
        raise SystemExit(__doc__)
    main(*sys.argv[1:7])
