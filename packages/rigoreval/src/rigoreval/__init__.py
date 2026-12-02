"""Fixed-checkpoint inference for bounded, paired evaluations."""

from ._evaluation import Estimate, Evaluation, Report
from ._plan import ClaimSpec, EvaluationPlan, seed_for
from ._precision import preview_precision, required_sample_counts
from ._replay import ReplayedRun, RunMetadata, replay_run, write_run

__version__ = '0.2.0'

__all__ = [
    'ClaimSpec',
    'Estimate',
    'Evaluation',
    'EvaluationPlan',
    'ReplayedRun',
    'Report',
    'RunMetadata',
    '__version__',
    'preview_precision',
    'replay_run',
    'required_sample_counts',
    'seed_for',
    'write_run',
]
