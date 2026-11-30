"""Small JSON neural policy. Inference uses only the Python standard library."""

import hashlib
import json
import math
from pathlib import Path

FEATURE_VERSION = 'candidate-features-v2'
FEATURE_SIZE = 48
_MODEL_CACHE = {}


def _finite(value):
    return isinstance(value, (float, int)) and not isinstance(value, bool) and math.isfinite(value)


def validate_model(model, domain=None):
    if not isinstance(model, dict):
        raise ValueError('AI 模型必须是 JSON 对象')
    if model.get('feature_version') != FEATURE_VERSION or model.get('input_size') != FEATURE_SIZE:
        raise ValueError('AI 模型特征版本不匹配')
    if domain and domain not in model.get('domains', []):
        raise ValueError('AI 模型不支持当前模式')
    for head in ('actor', 'critic'):
        layer = model[head]
        hidden = len(layer['b1'])
        if (
            not 1 <= hidden <= 128
            or len(layer['w1']) != FEATURE_SIZE
            or any(len(row) != hidden for row in layer['w1'])
        ):
            raise ValueError('AI 模型矩阵维度错误')
        if len(layer['w2']) != hidden or not all(_finite(v) for row in layer['w1'] for v in row):
            raise ValueError('AI 模型权重错误')
        if not all(_finite(v) for v in layer['b1'] + layer['w2'] + [layer['b2']]):
            raise ValueError('AI 模型权重必须有限')
    return model


def load_model(path, domain=None, ruleset=None):
    if not path:
        return None
    resolved = Path(path).resolve()
    from ai.ai_policy import engine_fingerprint

    current_fingerprint = engine_fingerprint()
    signature = (
        str(resolved),
        resolved.stat().st_mtime_ns,
        resolved.stat().st_size,
        current_fingerprint,
    )
    if signature not in _MODEL_CACHE:
        data = resolved.read_bytes()
        model = validate_model(json.loads(data), domain)
        fingerprint = model.get('training', {}).get('engine_fingerprint')
        if fingerprint:
            if fingerprint != current_fingerprint:
                raise ValueError('AI 模型的规则或源码版本已过期，请重新训练')
        model['sha256'] = hashlib.sha256(data).hexdigest()
        if len(_MODEL_CACHE) >= 8:
            _MODEL_CACHE.pop(next(iter(_MODEL_CACHE)))
        _MODEL_CACHE[signature] = model
    model = validate_model(_MODEL_CACHE[signature], domain)
    trained_rules = model.get('training', {}).get('ruleset', 'both')
    if ruleset and trained_rules not in ('both', ruleset):
        raise ValueError('AI 模型不支持当前规则集')
    return model


def predict(model, features, head='actor'):
    layer = model[head]
    h = [
        math.tanh(b + sum(float(x) * row[j] for x, row in zip(features, layer['w1'])))
        for j, b in enumerate(layer['b1'])
    ]
    return layer['b2'] + sum(a * b for a, b in zip(h, layer['w2']))


def probabilities(logits, temperature=1.0):
    if not logits:
        return []
    peak = max(logits)
    values = [math.exp(max(-700.0, (v - peak) / max(0.01, temperature))) for v in logits]
    total = sum(values)
    return [v / total for v in values]
