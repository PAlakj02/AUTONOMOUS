"""Answer marking API: submit answers to a paper, get marks + feedback, then
practise weak topics with a new focused paper."""
import json
import logging

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, HTTPException, UploadFile
from sqlalchemy.orm import Session

from app.config import settings
from app.database import SessionLocal, get_db
from app.dependencies import get_current_student
from app.models import Attempt, MockPaper
from app.pipeline import paper_pipeline
from app.schemas import AttemptOut, MockPaperOut
from app.services import gemini_text, marking, storage

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api", tags=["answer marking"])

ANSWER_TYPES = {"image/png": "png", "image/jpeg": "jpg", "image/webp": "webp",
                "image/heic": "heic", "application/pdf": "pdf"}
EXT_TYPES = {"png": "image/png", "jpg": "image/jpeg", "jpeg": "image/jpeg", "webp": "image/webp",
             "heic": "image/heic", "pdf": "application/pdf"}
MAX_FILES = 10


def _get_paper(db: Session, paper_id: str, student_id: str) -> MockPaper:
    paper = db.get(MockPaper, paper_id)
    if paper is None or paper.student_id != student_id:
        raise HTTPException(404, "Paper not found")
    return paper


def _get_attempt(db: Session, attempt_id: str, student_id: str) -> Attempt:
    attempt = db.get(Attempt, attempt_id)
    if attempt is None or attempt.student_id != student_id:
        raise HTTPException(404, "Attempt not found")
    return attempt


def run_marking(attempt_id: str, files: list[tuple[bytes, str]]) -> None:
    db = SessionLocal()
    try:
        attempt = db.get(Attempt, attempt_id)
        paper = db.get(MockPaper, attempt.paper_id) if attempt else None
        if attempt is None or paper is None:
            return
        try:
            out = marking.mark(paper.questions or [], files, attempt.typed_answers)
            for k in ("source", "results", "score", "total_marks", "topic_scores", "weak_topics", "summary"):
                setattr(attempt, k, out[k])
            attempt.status = "marked"
        except Exception as exc:
            logger.exception("Marking attempt %s failed", attempt_id)
            db.rollback()
            attempt = db.get(Attempt, attempt_id)
            attempt.status = "failed"
            attempt.error_message = str(exc)
        db.commit()
    finally:
        db.close()


@router.post("/papers/{paper_id}/attempts", response_model=AttemptOut, status_code=202)
async def submit_attempt(
    paper_id: str,
    background: BackgroundTasks,
    files: list[UploadFile] = File(default=[]),
    typed_answers: str | None = Form(default=None),
    db: Session = Depends(get_db),
    student_id: str = Depends(get_current_student),
):
    """Photos/PDF of handwritten answers (`files`, needs GEMINI_API_KEY) and/or
    `typed_answers` as JSON {"1": "B", "2": "..."}. Marking runs in the
    background: poll GET /api/attempts/{id} until status is marked/failed."""
    paper = _get_paper(db, paper_id, student_id)
    if paper.status not in ("ready", "confirmed") or not paper.questions:
        raise HTTPException(400, "This paper isn't ready yet")

    typed: dict[str, str] = {}
    if typed_answers:
        try:
            parsed = json.loads(typed_answers)
            if not isinstance(parsed, dict):
                raise ValueError
            typed = {str(k): str(v)[:5000] for k, v in parsed.items() if str(v).strip()}
        except ValueError:
            raise HTTPException(400, 'typed_answers must be JSON like {"1": "B"}')

    files = [f for f in files if f.filename]
    if not files and not typed:
        raise HTTPException(400, "Upload photos of your answers or type at least one answer")
    if len(files) > MAX_FILES:
        raise HTTPException(400, f"Upload at most {MAX_FILES} pages")
    if files and not gemini_text.is_configured():
        raise HTTPException(
            400, "Reading handwritten answers needs GEMINI_API_KEY on the backend. Type your answers instead."
        )

    blobs: list[tuple[bytes, str]] = []
    urls: list[str] = []
    for f in files:
        ext = (f.filename or "").rsplit(".", 1)[-1].lower()
        mime = f.content_type if f.content_type in ANSWER_TYPES else EXT_TYPES.get(ext)
        if mime is None:
            raise HTTPException(415, f"{f.filename}: upload photos (JPG/PNG/WEBP/HEIC) or a PDF")
        data = await f.read()
        if not data:
            raise HTTPException(400, f"{f.filename} is empty")
        if len(data) > settings.upload_max_mb * 1024 * 1024:
            raise HTTPException(413, f"{f.filename} is larger than {settings.upload_max_mb} MB")
        blobs.append((data, mime))
        urls.append(storage.save_bytes(data, ANSWER_TYPES[mime], subdir="attempts"))

    attempt = Attempt(student_id=student_id, paper_id=paper.id, file_urls=urls,
                      typed_answers=typed or None, status="marking")
    db.add(attempt)
    db.commit()
    db.refresh(attempt)
    background.add_task(run_marking, attempt.id, blobs)
    return attempt


@router.get("/papers/{paper_id}/attempts", response_model=list[AttemptOut])
def list_attempts(paper_id: str, db: Session = Depends(get_db), student_id: str = Depends(get_current_student)):
    _get_paper(db, paper_id, student_id)
    return (
        db.query(Attempt)
        .filter(Attempt.paper_id == paper_id, Attempt.student_id == student_id)
        .order_by(Attempt.created_at.desc())
        .all()
    )


@router.get("/attempts/{attempt_id}", response_model=AttemptOut)
def get_attempt(attempt_id: str, db: Session = Depends(get_db), student_id: str = Depends(get_current_student)):
    return _get_attempt(db, attempt_id, student_id)


@router.post("/attempts/{attempt_id}/practice", response_model=MockPaperOut, status_code=202)
def practice_weak_topics(
    attempt_id: str,
    background: BackgroundTasks,
    db: Session = Depends(get_db),
    student_id: str = Depends(get_current_student),
):
    """Makes a new paper (same settings and material) focused on the weak
    topics from this attempt."""
    attempt = _get_attempt(db, attempt_id, student_id)
    if attempt.status != "marked":
        raise HTTPException(400, "This attempt hasn't been marked yet")
    if not attempt.weak_topics:
        raise HTTPException(400, "No weak topics in this attempt — nothing to practise!")
    paper = _get_paper(db, attempt.paper_id, student_id)

    topics = attempt.weak_topics[:6]
    new = MockPaper(
        student_id=student_id,
        title=f"{paper.subject.strip().title()} — Weak Topics Practice"[:200],
        subject=paper.subject,
        grade=paper.grade,
        board=paper.board,
        total_marks=paper.total_marks,
        duration_minutes=paper.duration_minutes,
        difficulty=paper.difficulty,
        instructions=paper.instructions,
        material_ids=list(paper.material_ids or []),
        focus_topics=topics,
        from_attempt_id=attempt.id,
    )
    db.add(new)
    db.commit()
    db.refresh(new)
    background.add_task(paper_pipeline.run_paper, new.id)
    return new
