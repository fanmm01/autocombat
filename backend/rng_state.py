"""Versioned JSON encoding for Python's PRNG; no executable serialization."""

import math
import random


def encode_rng(rng):
    version, values, gaussian = rng.getstate()
    return {'schema': 1, 'version': version, 'values': list(values), 'gaussian': gaussian}


def decode_rng(document):
    if not isinstance(document, dict) or document.get('schema') != 1:
        raise ValueError('不支持或损坏的随机数存档')
    values = document.get('values')
    gaussian = document.get('gaussian')
    if (
        document.get('version') != 3
        or not isinstance(values, list)
        or len(values) != 625
        or any(type(v) is not int or not 0 <= v <= 2**32 - 1 for v in values[:-1])
        or type(values[-1]) is not int
        or not 0 <= values[-1] <= 624
        or (
            gaussian is not None
            and (type(gaussian) not in (int, float) or not math.isfinite(gaussian))
        )
    ):
        raise ValueError('损坏的随机数存档')
    rng = random.Random()
    rng.setstate((3, tuple(values), gaussian))
    return rng
