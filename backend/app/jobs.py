"""In-memory background job manager with real progress and cancellation."""
from __future__ import annotations

import threading
import time
import traceback
import uuid
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from typing import Any, Callable


@dataclass
class Job:
    id: str
    type: str
    project_id: str
    status: str = "queued"  # queued | running | done | error | cancelled
    stage: str = "queued"
    stage_label: str = ""
    progress: float | None = 0.0
    message: str = ""
    stages_done: list[str] = field(default_factory=list)
    result: Any = None
    error: str | None = None
    created_at: float = field(default_factory=time.time)
    updated_at: float = field(default_factory=time.time)
    cancel_event: threading.Event = field(default_factory=threading.Event, repr=False)

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "type": self.type,
            "project_id": self.project_id,
            "status": self.status,
            "stage": self.stage,
            "stage_label": self.stage_label,
            "progress": self.progress,
            "message": self.message,
            "stages_done": self.stages_done,
            "result": self.result,
            "error": self.error,
            "created_at": self.created_at,
            "updated_at": self.updated_at,
        }


class JobCancelled(Exception):
    pass


class JobManager:
    def __init__(self, max_workers: int = 1):
        self._jobs: dict[str, Job] = {}
        self._lock = threading.Lock()
        self._executor = ThreadPoolExecutor(max_workers=max_workers, thread_name_prefix="ls-job")

    def create(self, job_type: str, project_id: str) -> Job:
        job = Job(id=uuid.uuid4().hex[:12], type=job_type, project_id=project_id)
        with self._lock:
            self._jobs[job.id] = job
        return job

    def get(self, job_id: str) -> Job | None:
        with self._lock:
            return self._jobs.get(job_id)

    def list(self) -> list[Job]:
        with self._lock:
            return sorted(self._jobs.values(), key=lambda j: j.created_at, reverse=True)

    def submit(self, job: Job, fn: Callable[[Job], Any]) -> Job:
        def runner() -> None:
            job.status = "running"
            job.updated_at = time.time()
            try:
                if job.cancel_event.is_set():
                    raise JobCancelled()
                job.result = fn(job)
                if job.cancel_event.is_set():
                    raise JobCancelled()
                job.status = "done"
            except (JobCancelled, InterruptedError):
                job.status = "cancelled"
                job.error = "Cancelled by user"
            except Exception as exc:  # noqa: BLE001
                job.status = "error"
                job.error = str(exc) or exc.__class__.__name__
                traceback.print_exc()
            finally:
                job.updated_at = time.time()

        self._executor.submit(runner)
        return job

    def cancel(self, job_id: str) -> bool:
        job = self.get(job_id)
        if not job:
            return False
        if job.status in ("queued", "running"):
            job.cancel_event.set()
            if job.status == "queued":
                job.status = "cancelled"
                job.error = "Cancelled by user"
            return True
        return False


def update_job(
    job: Job,
    *,
    stage: str | None = None,
    label: str | None = None,
    progress: float | None = None,
    message: str | None = None,
    keep_progress: bool = False,
    done_stage: str | None = None,
) -> None:
    """Update job state. `progress` is an honest 0-100 value or None (indeterminate)."""
    if done_stage and done_stage not in job.stages_done:
        job.stages_done.append(done_stage)
    if stage is not None:
        if job.stage and job.stage != stage and job.stage not in job.stages_done and job.stage != "queued":
            job.stages_done.append(job.stage)
        job.stage = stage
    if label is not None:
        job.stage_label = label
    if not keep_progress:
        job.progress = progress
    if message is not None:
        job.message = message
    job.updated_at = time.time()


def check_cancel(job: Job) -> None:
    if job.cancel_event.is_set():
        raise JobCancelled()


jobs = JobManager(max_workers=1)
