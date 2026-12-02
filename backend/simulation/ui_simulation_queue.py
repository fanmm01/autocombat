"""Share the server's CPU budget between background simulation entry points."""
import logging
import math
import os
from pathlib import Path
import threading

_UNLIMITED_MEMORY_THRESHOLD = 1 << 50
_CONTAINER_BASE_RESERVE_BYTES = 550 * 1024 * 1024
_WORKER_MEMORY_ESTIMATE_BYTES = 250 * 1024 * 1024


def _read_text(path):
    try:
        return Path(path).read_text(encoding='utf-8').strip()
    except OSError:
        return ''


def _cgroup_cpu_limit(cgroup_root='/sys/fs/cgroup'):
    """Return finite cgroup CPU quota in cores, or None when unrestricted."""
    root = Path(cgroup_root)
    cpu_max = _read_text(root / 'cpu.max')
    if cpu_max:
        parts = cpu_max.split()
        if len(parts) >= 2 and parts[0] != 'max':
            try:
                quota, period = float(parts[0]), float(parts[1])
                if quota > 0 and period > 0 and math.isfinite(quota) and math.isfinite(period):
                    return quota / period
            except ValueError:
                pass
    quota_raw = _read_text(root / 'cpu' / 'cpu.cfs_quota_us')
    period_raw = _read_text(root / 'cpu' / 'cpu.cfs_period_us')
    if quota_raw and period_raw:
        try:
            quota, period = float(quota_raw), float(period_raw)
            if quota > 0 and period > 0 and math.isfinite(quota) and math.isfinite(period):
                return quota / period
        except ValueError:
            pass
    return None


def _cgroup_memory_limit(cgroup_root='/sys/fs/cgroup'):
    """Return finite cgroup memory limit in bytes, or None when unrestricted."""
    root = Path(cgroup_root)
    for candidate in (root / 'memory.max', root / 'memory' / 'memory.limit_in_bytes'):
        raw = _read_text(candidate)
        if not raw or raw == 'max':
            continue
        try:
            value = int(raw)
        except ValueError:
            continue
        if 0 < value < _UNLIMITED_MEMORY_THRESHOLD:
            return value
    return None


def _default_worker_limit(host_cpus, cgroup_root='/sys/fs/cgroup'):
    """Compute a safe worker cap respecting container cgroup CPU and RAM limits."""
    cgroup_cpus = _cgroup_cpu_limit(cgroup_root)
    cgroup_mem = _cgroup_memory_limit(cgroup_root)
    if cgroup_cpus is not None:
        effective_cpus = max(1, min(host_cpus, int(cgroup_cpus)))
        # Keep one core for Flask HTTP/polling when the container has 2+ vCPUs.
        cpu_budget = max(1, min(8, effective_cpus - 1 if effective_cpus >= 2 else 1))
    else:
        cpu_budget = max(1, min(8, host_cpus - 2))
    if cgroup_mem is not None:
        mem_budget = max(1, (cgroup_mem - _CONTAINER_BASE_RESERVE_BYTES) // _WORKER_MEMORY_ESTIMATE_BYTES)
        return max(1, min(cpu_budget, mem_budget))
    return cpu_budget


class SimulationQueue:
    def __init__(self, cgroup_root='/sys/fs/cgroup'):
        count = getattr(os, 'process_cpu_count', os.cpu_count)() or 1
        default = _default_worker_limit(count, cgroup_root=cgroup_root)
        env_raw = os.environ.get('AUTOCOMBAT_WEB_WORKERS')
        if env_raw is not None:
            try:
                limit = int(env_raw)
            except ValueError:
                limit = default
            self.workers = min(count, limit, 32) if limit > 0 else default
        else:
            self.workers = default
        self.lock = threading.Lock()
        self.pending = {}
        self.thread = None

    def submit(self, key, run, *args):
        with self.lock:
            self.pending[key] = (run, args)
            if self.thread is None:
                thread = threading.Thread(target=self.drain, daemon=True, name='simulation-queue')
                try:
                    thread.start()
                except RuntimeError:
                    self.pending.pop(key)
                    raise
                self.thread = thread

    def cancel(self, key):
        with self.lock:
            return self.pending.pop(key, None) is not None

    def drain(self):
        while True:
            with self.lock:
                if not self.pending:
                    self.thread = None
                    return
                run, args = self.pending.pop(next(iter(self.pending)))
            try:
                run(*args)
            except Exception:
                logging.getLogger(__name__).exception('Background simulation failed')
