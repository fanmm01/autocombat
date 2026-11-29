"""One owned pool with absolute deadlines; no unrelated process is inspected."""

from concurrent.futures import FIRST_COMPLETED, ProcessPoolExecutor, wait
import multiprocessing
import os
import time

from rating_worker import run_task, worker_init


class BudgetExecutor:
    def __init__(
        self,
        workers,
        snapshot,
        source_hashes,
        bank,
        hard_deadline,
        cpu_limit,
        memory_limit=2 * 1024**3,
    ):
        self.workers = workers
        self.deadline = hard_deadline
        self.cpu_limit = cpu_limit
        self.memory_limit = memory_limit
        self.worker_cpu = 0.0
        self.parent_cpu = time.process_time()
        self.spent_panel = {}
        self.interrupted = []
        self.peak_memory = 0
        self.stop_reason = None
        self.previous_cpu = 0.0
        self.last_sample = 0.0
        self.measured_cpu = None
        self.on_wait = lambda: None
        self.precision_stop = False
        os.environ['PYTHONHASHSEED'] = '0'
        self.pool = ProcessPoolExecutor(
            max_workers=workers,
            mp_context=multiprocessing.get_context('spawn'),
            initializer=worker_init,
            initargs=(str(snapshot), source_hashes, bank),
        )

    def resource_stop(self):
        if time.time() >= self.deadline:
            return 'hard_deadline'
        if self.worker_cpu + time.process_time() - self.parent_cpu >= self.cpu_limit:
            return 'cpu_budget'
        if time.monotonic() - self.last_sample < 0.5:
            return None
        self.last_sample = time.monotonic()
        # Optional psutil improves live RSS/CPU accounting when available. No
        # additional runtime dependency is required for the bounded pool.
        try:
            import psutil

            processes = [psutil.Process(os.getpid())]
            processes += [
                psutil.Process(p.pid)
                for p in (self.pool._processes or {}).values()
                if p.is_alive() and isinstance(p.pid, int) and p.pid > 0
            ]
            memory = sum(p.memory_info().rss for p in processes)
            self.peak_memory = max(self.peak_memory, memory)
            live_cpu = sum(sum(p.cpu_times()[:2]) for p in processes[1:])
            self.measured_cpu = self.previous_cpu + live_cpu + time.process_time() - self.parent_cpu
            if (
                self.previous_cpu + live_cpu + time.process_time() - self.parent_cpu
                >= self.cpu_limit
            ):
                return 'cpu_budget'
            if memory > self.memory_limit:
                return 'memory_budget'
        except ImportError:
            pass
        except (ProcessLookupError, OSError, psutil.Error):
            pass
        return None

    def run(self, tasks, until, consume, cached):
        iterator = iter(tasks)
        pending = {}
        exhausted = False
        self.spent_panel = {}
        while pending or not exhausted:
            reason = self.resource_stop()
            if reason:
                self.stop_reason = reason
                self.interrupted.extend(t['id'] for t in pending.values())
                self.kill_owned()
                return
            while not exhausted and len(pending) < self.workers and time.time() < until:
                if self.precision_stop:
                    exhausted = True
                    break
                task = next(iterator, None)
                if task is None:
                    exhausted = True
                    break
                hit = cached(task)
                if hit is not None:
                    consume(hit)
                    reason = self.resource_stop()
                    if reason:
                        self.stop_reason = reason
                        self.interrupted.extend(t['id'] for t in pending.values())
                        self.kill_owned()
                        return
                    continue
                pending[self.pool.submit(run_task, task)] = task
            if time.time() >= until:
                exhausted = True
            # Release the single-writer SQLite transaction before waiting for
            # CPU work, so another owned run can use the shared durable cache.
            self.on_wait()
            if not pending:
                break
            done, _ = wait(pending, timeout=0.1, return_when=FIRST_COMPLETED)
            for future in done:
                task = pending.pop(future)
                try:
                    result = future.result()
                except Exception as error:
                    result = dict(task=task, error=f'{type(error).__name__}: {error}')
                cpu = result.get('cpu_seconds', result.get('elapsed', 0))
                self.worker_cpu += cpu
                self.spent_panel[task['panel']] = self.spent_panel.get(task['panel'], 0) + cpu
                consume(result)

    def kill_owned(self):
        for process in list((self.pool._processes or {}).values()):
            if process.is_alive():
                process.terminate()
        self.pool.shutdown(wait=False, cancel_futures=True)

    def close(self):
        if self.stop_reason:
            return
        self.last_sample = 0
        self.resource_stop()
        # No outstanding futures remain after run(); this does not extend a run
        # by finishing a fresh group after its overall deadline.
        self.pool.shutdown(wait=True)
