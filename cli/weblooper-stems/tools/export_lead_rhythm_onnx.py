"""Build browser artifacts for Mel-Band RoFormer Lead/Rhythm Guitar.

- lead_rhythm_core.onnx: transformer + mask estimator (band split → mask), with
  every weight stored as EXTERNAL data pointing into the original, unmodified
  checkpoint file (an uncompressed zip) — the browser fetches that file from
  Hugging Face and passes it as externalData 'weights.ckpt'.
- bands.bin: freq_indices (int32) + num_bands_per_freq (float32).
- fixture: 1 chunk of real guitar + the PyTorch model's lead output.

Usage (audio-separator env with torch + onnx; checkpoint in /tmp/audio-separator-models/):
    python cli/weblooper-stems/tools/export_lead_rhythm_onnx.py path/to/guitar.wav
Steps: export the model core (export-friendly rotary / GLU / static reshapes), point
every weight at the unmodified checkpoint (external data), fold float64 Cast
constants, and split wide Concat/Split nodes (WebGPU allows <= 10 storage buffers
per shader).
"""
import hashlib, os, sys, zipfile, json
from pathlib import Path
import numpy as np, onnx, torch, yaml
from onnx import TensorProto, numpy_helper
from einops import rearrange, pack, unpack
from audio_separator.separator.uvr_lib_v5.roformer import mel_band_roformer as mbr

ROOT = str(Path(__file__).resolve().parents[3])
CKPT = '/tmp/audio-separator-models/mel_band_roformer_lead_rhythm_guitar_listra92.ckpt'
OUT = f'{ROOT}/public/models/guitar-lead-rhythm'
cfg = yaml.load(open(f'{ROOT}/cli/weblooper-stems/src/weblooper_stems/models/config_mel_band_roformer_lead_rhythm_guitar.yaml'), Loader=yaml.FullLoader)['model']

orig = mbr.MaskEstimator
class ME(orig):
    def __init__(self, dim, dim_inputs, depth, mlp_expansion_factor=2):
        super().__init__(dim, dim_inputs, depth, mlp_expansion_factor)
mbr.MaskEstimator = ME

# Export-friendly rotary embedding (identical math; the library's
# rearrange/unbind version traces into Split nodes ORT Web rejects).
_ROT = {}
def _rotate(rotary_embed, t):
    # rotate_half as a constant matrix: rot[2i] = -t[2i+1], rot[2i+1] = t[2i]
    d = t.shape[-1]; seq_len = int(t.shape[-2])
    if d not in _ROT:
        R = torch.zeros(d, d)
        for i in range(d // 2):
            R[2 * i + 1, 2 * i] = -1.0
            R[2 * i, 2 * i + 1] = 1.0
        _ROT[d] = R
    pos = torch.arange(seq_len, dtype=torch.float32)
    freqs = torch.einsum('i,f->if', pos, rotary_embed.freqs.detach().float())
    freqs = torch.repeat_interleave(freqs, 2, dim=-1)
    cos, sin = freqs.cos().detach(), freqs.sin().detach()
    return (t * cos + torch.matmul(t, _ROT[d]) * sin).to(t.dtype)
_orig_rotate = mbr._rotate_queries_or_keys
keys = ['dim','depth','stereo','num_stems','time_transformer_depth','freq_transformer_depth','num_bands','dim_head','heads','attn_dropout','ff_dropout','flash_attn','mlp_expansion_factor','skip_connection','dim_freqs_in','sample_rate','stft_n_fft','stft_hop_length','stft_win_length','stft_normalized','mask_estimator_depth']
m = mbr.MelBandRoformer(**{k: cfg[k] for k in keys if k in cfg})
sd = torch.load(CKPT, map_location='cpu', weights_only=True)
print(m.load_state_dict(sd)); m.eval()

class Core(torch.nn.Module):
    def __init__(s, m): super().__init__(); s.m = m
    def forward(s, x):
        m = s.m
        x = m.band_split(x)
        T, F, D = 301, 60, 384  # static: batch 1, 3 s chunk
        for tt, ft in m.layers:
            x = x.permute(0, 2, 1, 3).reshape(F, T, D)
            x = tt(x)
            x = x.reshape(1, F, T, D).permute(0, 2, 1, 3)
            x = x.reshape(T, F, D)
            x = ft(x)
            x = x.reshape(1, T, F, D)
        me = m.mask_estimators[0]
        # x: [b, t, bands, d] -> per-band MLP, concatenated on the last axis
        outs = [mlp(x[:, :, i, :]) for i, mlp in enumerate(me.to_freqs)]
        return torch.cat(outs, dim=2)

core = Core(m).eval()
# GLU with a static split size (the exporter loses the last-dim size otherwise).
class StaticGLU(torch.nn.Module):
    def __init__(s, h): super().__init__(); s.h = h
    def forward(s, x): return torch.narrow(x, 2, 0, s.h) * torch.sigmoid(torch.narrow(x, 2, s.h, s.h))
for seq in m.mask_estimators[0].to_freqs:
    lin = [mod for mod in seq[0].modules() if isinstance(mod, torch.nn.Linear)][-1]
    seq[1] = StaticGLU(lin.out_features // 2)

fi = m.freq_indices.numpy().astype(np.int32)
nbpf = m.num_bands_per_freq.numpy().astype(np.float32)
T = 1 + 132300 // 441
import tempfile
tmp = os.path.join(tempfile.mkdtemp(), 'core_full.onnx')
mbr._rotate_queries_or_keys = _rotate
torch.onnx.export(core, (torch.zeros(1, T, len(fi) * 2),), tmp, input_names=['x'], output_names=['mask'], opset_version=17, dynamo=False, do_constant_folding=False)

# Point initializers at the byte ranges of the original checkpoint.
z = zipfile.ZipFile(CKPT); store = {}
with open(CKPT, 'rb') as f:
    for zi in z.infolist():
        if '/data/' not in zi.filename: continue
        f.seek(zi.header_offset); h = f.read(30)
        start = zi.header_offset + 30 + int.from_bytes(h[26:28], 'little') + int.from_bytes(h[28:30], 'little')
        f.seek(start); store[hashlib.sha1(f.read(zi.file_size)).hexdigest()] = (start, zi.file_size)
mbr._rotate_queries_or_keys = _orig_rotate
g = onnx.load(tmp); ext = 0
for t in g.graph.initializer:
    b = np.ascontiguousarray(numpy_helper.to_array(t)).tobytes()
    hit = store.get(hashlib.sha1(b).hexdigest())
    if hit and t.data_type == TensorProto.FLOAT and len(b) > 4096:
        t.ClearField('raw_data'); t.data_location = TensorProto.EXTERNAL; del t.external_data[:]
        for k, v in (('location', 'weights.ckpt'), ('offset', str(hit[0])), ('length', str(hit[1]))):
            e = t.external_data.add(); e.key = k; e.value = v
        ext += 1
onnx.save(g, f'{OUT}/lead_rhythm_core.onnx')
with open(f'{OUT}/bands.bin', 'wb') as f:
    f.write(np.array([len(fi), len(nbpf)], dtype=np.int32).tobytes()); f.write(fi.tobytes()); f.write(nbpf.tobytes())
print('external', ext, 'graph MB', os.path.getsize(f'{OUT}/lead_rhythm_core.onnx') / 1e6, 'bands', len(fi), len(nbpf))

# Fixture: one 3 s chunk of a real guitar stem + PyTorch lead output.
import soundfile as sf
# Any guitar stem WAV (44.1 kHz stereo, >= 50 s): python export_lead_rhythm_onnx.py path/to/guitar.wav
a, sr = sf.read(sys.argv[1], dtype='float32', always_2d=True)
clip = np.ascontiguousarray(a[44100 * 44: 44100 * 44 + 132300].T)  # [2, 132300]
with torch.no_grad():
    lead = m(torch.from_numpy(clip)[None])[0].numpy()  # [2, n] — library rotary
    mbr._rotate_queries_or_keys = _rotate
    lead2 = m(torch.from_numpy(clip)[None])[0].numpy()
    mbr._rotate_queries_or_keys = _orig_rotate
print('export rotary vs library max diff', float(np.abs(lead - lead2).max()))
lead = lead[:, :132300]
np.concatenate([clip.reshape(-1), lead.reshape(-1)]).astype(np.float32).tofile(f'{ROOT}/scripts/fixtures/guitar-lead-rhythm-chunk.f32')
print('fixture', clip.shape, lead.shape, 'lead rms', float(np.sqrt((lead ** 2).mean())), 'guitar rms', float(np.sqrt((clip ** 2).mean())))


# ---- step 2: fold float64 Cast constants ----
import runpy
runpy.run_path(str(Path(__file__).with_name('_fold_casts.py')))
# ---- step 3: split wide Concat/Split nodes for WebGPU ----
runpy.run_path(str(Path(__file__).with_name('_split_wide_nodes.py')))
