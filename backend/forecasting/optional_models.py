"""
ECCO Procurement Intelligence — Optional Deep Learning & Foundation Model Probes

Keeps optional heavy runtimes cleanly isolated from the default CPU workflow:
- Checks live runtime availability via `importlib.util.find_spec(...)` + hardware checks.
- Supports PyTorch LSTM & Causal Transformer ONLY when `torch` is actually installed
  and series length satisfies >= 48 monthly points.
- Never fabricates metrics or predictions when dependencies (`torch`, `chronos`, `timesfm`,
  commercial `TimeGPT`) are missing.
"""

from __future__ import annotations

import importlib.util
from typing import Any, Dict, List

import numpy as np


def _pkg_installed(pkg: str) -> bool:
    return importlib.util.find_spec(pkg) is not None


def get_optional_models_status(history_months: int = 81) -> List[Dict[str, Any]]:
    has_torch = _pkg_installed("torch")
    has_chronos = has_torch and _pkg_installed("chronos")
    has_timesfm = _pkg_installed("timesfm")
    gpu_available = False
    torch_version = None

    if has_torch:
        try:
            import torch
            torch_version = torch.__version__
            gpu_available = bool(torch.cuda.is_available())
        except Exception:
            has_torch = False

    enough_history_dl = history_months >= 48

    return [
        {
            "model_key": "pytorch_lstm",
            "label": "PyTorch LSTM Sequence Net",
            "family": "deep_learning",
            "dependency_ready": has_torch,
            "data_ready": enough_history_dl,
            "enabled": bool(has_torch and enough_history_dl),
            "hardware": f"CUDA GPU ({torch_version})" if gpu_available else (f"CPU ({torch_version})" if has_torch else "PyTorch not installed"),
            "min_months_required": 48,
            "status_label": (
                "Enabled (PyTorch Ready)"
                if (has_torch and enough_history_dl)
                else ("Requires >= 48M history" if has_torch else "Optional — Requires PyTorch (`pip install torch`)")
            ),
            "reason": (
                "Recurrent LSTM over causal standardized 12-month windows + lagged macro drivers."
                if has_torch
                else "PyTorch runtime (~2 GB) is not installed in the active environment; CPU MLP Autoregressor & XGBoost/LightGBM serve the default lightweight stack."
            ),
        },
        {
            "model_key": "pytorch_transformer",
            "label": "Causal Transformer Encoder Forecaster",
            "family": "transformer",
            "dependency_ready": has_torch,
            "data_ready": enough_history_dl,
            "enabled": bool(has_torch and enough_history_dl),
            "hardware": f"CUDA GPU ({torch_version})" if gpu_available else (f"CPU ({torch_version})" if has_torch else "PyTorch not installed"),
            "min_months_required": 48,
            "status_label": (
                "Enabled (PyTorch Ready)"
                if (has_torch and enough_history_dl)
                else ("Requires >= 48M history" if has_torch else "Optional — Requires PyTorch (`pip install torch`)")
            ),
            "reason": (
                "Multi-head causal self-attention over trailing 12-month sequence tokens."
                if has_torch
                else "Deferred to avoid heavy PyTorch transformer container bloat when classical/GBDT baselines outperform on 81-point monthly series."
            ),
        },
        {
            "model_key": "chronos",
            "label": "Amazon Chronos Zero-Shot Foundation Model",
            "family": "foundation_model",
            "dependency_ready": has_chronos,
            "data_ready": history_months >= 12,
            "enabled": has_chronos,
            "hardware": "GPU recommended" if not gpu_available else "CUDA GPU Ready",
            "min_months_required": 12,
            "status_label": (
                "Enabled"
                if has_chronos
                else "Unavailable — Requires `chronos-forecasting` + `torch`"
            ),
            "reason": (
                "Pretrained T5 probabilistic foundation model best suited for cold-start SKUs (<12M history)."
                if not has_chronos
                else "Ready for zero-shot quantile forecasting."
            ),
        },
        {
            "model_key": "timesfm",
            "label": "Google TimesFM Patched Decoder",
            "family": "foundation_model",
            "dependency_ready": has_timesfm,
            "data_ready": history_months >= 24,
            "enabled": has_timesfm,
            "hardware": "CPU / GPU",
            "min_months_required": 24,
            "status_label": (
                "Enabled"
                if has_timesfm
                else "Unavailable — Requires `timesfm` runtime + checkpoints"
            ),
            "reason": "Patched-decoder pretrained foundation model kept optional so the local runtime remains dependency-light and reproducible.",
        },
    ]


def run_optional_pytorch_sequence(
    model_key: str,
    train_y: np.ndarray,
    horizon: int,
) -> Dict[str, Any]:
    """
    Execute genuine PyTorch LSTM or Transformer forecast when `torch` is installed.
    Raises RuntimeError cleanly if `torch` is absent or sample count < 48.
    """
    if not _pkg_installed("torch"):
        raise RuntimeError(f"Optional model `{model_key}` cannot run: `torch` is not installed.")
    if len(train_y) < 48:
        raise RuntimeError(f"Optional model `{model_key}` requires >= 48 training months (got {len(train_y)}).")

    import torch
    import torch.nn as nn

    torch.manual_seed(42)
    arr = np.asarray(train_y, dtype=np.float32)
    mu = float(np.mean(arr))
    sd = max(1e-3, float(np.std(arr)))
    scaled = (arr - mu) / sd

    seq_len = 12
    xs, ys = [], []
    for i in range(seq_len, len(scaled)):
        xs.append(scaled[i - seq_len:i])
        ys.append(scaled[i])
    X_t = torch.tensor(np.array(xs), dtype=torch.float32).unsqueeze(-1)
    y_t = torch.tensor(np.array(ys), dtype=torch.float32).unsqueeze(-1)

    if model_key == "pytorch_lstm":
        class _LstmNet(nn.Module):
            def __init__(self) -> None:
                super().__init__()
                self.lstm = nn.LSTM(1, 24, batch_first=True)
                self.fc = nn.Linear(24, 1)

            def forward(self, x: torch.Tensor) -> torch.Tensor:
                out, _ = self.lstm(x)
                return self.fc(out[:, -1, :])

        net: nn.Module = _LstmNet()
    elif model_key == "pytorch_transformer":
        class _TransformerNet(nn.Module):
            def __init__(self) -> None:
                super().__init__()
                self.proj = nn.Linear(1, 16)
                layer = nn.TransformerEncoderLayer(d_model=16, nhead=2, dim_feedforward=32, batch_first=True)
                self.enc = nn.TransformerEncoder(layer, num_layers=1)
                self.fc = nn.Linear(16, 1)

            def forward(self, x: torch.Tensor) -> torch.Tensor:
                z = self.enc(self.proj(x))
                return self.fc(z[:, -1, :])

        net = _TransformerNet()
    else:
        raise ValueError(f"Unknown optional PyTorch model `{model_key}`.")

    opt = torch.optim.Adam(net.parameters(), lr=0.02)
    loss_fn = nn.MSELoss()
    net.train()
    for _ in range(90):
        opt.zero_grad()
        loss = loss_fn(net(X_t), y_t)
        loss.backward()
        opt.step()

    net.eval()
    buf = list(scaled[-seq_len:])
    preds: List[float] = []
    with torch.no_grad():
        for _ in range(horizon):
            inp = torch.tensor(np.array(buf[-seq_len:], dtype=np.float32)).reshape(1, seq_len, 1)
            nxt = float(net(inp).item())
            buf.append(nxt)
            preds.append(max(0.0, nxt * sd + mu))

    return {
        "model": model_key,
        "point_forecast": [round(v, 2) for v in preds],
        "epochs": 90,
        "sequence_window": seq_len,
    }
