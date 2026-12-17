from fastapi import APIRouter, Depends, HTTPException, status, BackgroundTasks, Query, UploadFile, File, WebSocket, WebSocketDisconnect
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func
from sqlalchemy.orm import selectinload
from typing import List, Optional
from uuid import UUID, uuid4
from datetime import datetime, timezone
from pathlib import Path
from app.db.session import get_db
from app.schemas.common import (
    JobCreate, JobResponse, JobListResponse, JobStatus, JobType, Platform,
    SourceFileUploadResponse,
)
from app.core.dependencies import get_current_user, get_current_company
from app.models.job import Job
from app.models.user import User
from app.models.brand_kit import BrandKit
from app.services.ai.graph import run_generation_job
from app.services.ai.nodes.generate_image import (
    filter_aspect_ratios,
    filter_platform_aspect_ratios,
)
from app.services.ai.state import JobInput, BrandKitData
from app.services.source_extractor import (
    extract_text_from_source_file,
    sanitize_text,
    validate_source_upload,
)
from app.services.seo_service import SEOService

router = APIRouter()


@router.post("", response_model=JobResponse, status_code=status.HTTP_201_CREATED)
async def create_job(
    job_data: JobCreate,
    background_tasks: BackgroundTasks,
    current_user: User = Depends(get_current_user),
    current_company = Depends(get_current_company),
    db: AsyncSession = Depends(get_db),
):
    """Start a new AI generation job (blog or post)."""
    platform_values = [p.value for p in job_data.platforms]
    filtered_ratios = filter_aspect_ratios(platform_values, job_data.aspect_ratios)
    filtered_platform_ratios = filter_platform_aspect_ratios(
        platform_values, job_data.platform_aspect_ratios
    )

    job = Job(
        company_id=current_company.id,
        user_id=current_user.id,
        type=job_data.type,
        title=job_data.title,
        topic=job_data.topic,
        tone=job_data.tone,
        audience=job_data.audience,
        keywords=job_data.keywords,
        image_description=job_data.image_description,
        platforms=platform_values,
        use_references=job_data.use_references,
        reference_image_ids=job_data.reference_image_ids,
        source_context_text=sanitize_text(job_data.source_context),
        instagram_post_type=job_data.instagram_post_type,
        instagram_cover_image_url=job_data.instagram_cover_image_url,
        aspect_ratios=filtered_ratios,
        platform_aspect_ratios=filtered_platform_ratios,
        generate_image=job_data.generate_image,
        include_logo=job_data.include_logo,
        include_address=job_data.include_address,
        include_company_name=job_data.include_company_name,
        meta_title=job_data.meta_title,
        meta_description=job_data.meta_description,
        status=JobStatus.pending,
        progress=0,
        current_step="queued",
    )
    db.add(job)
    await db.commit()
    await db.refresh(job)

    # Auto-generate SEO keywords if none were provided, so the user
    # doesn't have to click the "AI Generate" button manually.
    if not job_data.keywords:
        try:
            seo_service = SEOService(db)
            ai_result = await seo_service._generate_ai_keywords(
                combined_text=job_data.topic,
                audience=job_data.audience or "general audience",
                platforms=platform_values or ["instagram", "facebook"],
                number_of_keywords=25,
            )
            if ai_result:
                job.keywords = ai_result[:25]
                job_data.keywords = ai_result[:25]  # sync for JobInput below
                await db.commit()
                await db.refresh(job)
        except Exception:
            # If auto-generation fails, continue without keywords —
            # the generation flow can still proceed.
            pass

    # Get brand kit for AI generation
    brand_result = await db.execute(
        select(BrandKit).where(BrandKit.company_id == current_company.id)
    )
    brand_kit_model = brand_result.scalar_one_or_none()
    
    if not brand_kit_model:
        # Create default brand kit
        brand_kit_model = BrandKit(company_id=current_company.id, company_name=current_company.name)
        db.add(brand_kit_model)
        await db.commit()
        await db.refresh(brand_kit_model)
    
    # Convert to AI service types
    job_input = JobInput(
        job_id=job.id,
        company_id=current_company.id,
        type=job_data.type.value,  # Convert JobType enum to string literal
        title=job_data.title,
        topic=job_data.topic,
        tone=job_data.tone,
        audience=job_data.audience,
        keywords=job_data.keywords,
        image_description=job_data.image_description,
        platforms=platform_values,
        use_references=job_data.use_references,
        reference_image_ids=job_data.reference_image_ids,
        source_context=job_data.source_context,
        instagram_post_type=job_data.instagram_post_type,
        instagram_cover_image_url=job_data.instagram_cover_image_url,
        aspect_ratios=filtered_ratios,
        platform_aspect_ratios=filtered_platform_ratios,
        generate_image=job_data.generate_image,
        include_logo=job_data.include_logo,
        include_address=job_data.include_address,
        include_company_name=job_data.include_company_name,
    )
    
    brand_kit_data = BrandKitData(
        company_name=brand_kit_model.company_name,
        tagline=brand_kit_model.tagline,
        address=brand_kit_model.address,
        logo_url=str(brand_kit_model.logo_url) if brand_kit_model.logo_url else None,
        primary_color=brand_kit_model.primary_color,
        secondary_color=brand_kit_model.secondary_color,
        tone=brand_kit_model.tone,
        use_openai_only=brand_kit_model.use_openai_only,
    )
    
    # Start background generation (pass job_id only — avoids Pydantic serialization issues)
    from app.db.session import AsyncSessionLocal
    background_tasks.add_task(
        run_generation_job,
        str(job.id),
        str(current_company.id),
        AsyncSessionLocal,
    )
    
    return JobResponse.model_validate(job)


@router.post("/extract-source-text")
async def extract_source_text(
    file: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
    current_company = Depends(get_current_company),
):
    """Extract text from a source document before a job exists.

    Lets the job creation form turn .pdf/.pptx/.docx uploads into text that
    is sent as `source_context` when the job is created. Same extension,
    MIME-type, and 5 MB validation as the post-creation source-file upload.
    """
    filename = file.filename or "source.txt"
    validate_source_upload(filename, file.content_type)

    contents = await file.read()
    extracted_text = extract_text_from_source_file(filename, contents)
    return {
        "file_name": filename,
        "size_bytes": len(contents),
        "extracted_text": extracted_text,
    }


@router.post("/{job_id}/source-files", response_model=SourceFileUploadResponse, status_code=status.HTTP_201_CREATED)
async def upload_source_file(
    job_id: UUID,
    file: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
    current_company = Depends(get_current_company),
    db: AsyncSession = Depends(get_db),
):
    """Upload a source document (.md, .txt, .csv, .pdf, .pptx, .docx) to a job.

    The file is stored (Cloudinary) and its text is extracted and saved on the job
    as generation context. The AI uses this context when writing the post/blog.
    """
    # Validate job exists and belongs to the current company
    result = await db.execute(
        select(Job).where(Job.id == job_id, Job.company_id == current_company.id)
    )
    job = result.scalar_one_or_none()
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")

    # --- File validation (extension + MIME type, shared with extract endpoint) ---
    filename = file.filename or "source.md"
    validate_source_upload(filename, file.content_type)

    # Read file bytes and extract text (.md/.txt/.csv decoded, .pdf/.pptx/.docx parsed;
    # size/empty/extraction errors raise HTTP 400 from the extractor)
    contents = await file.read()
    source_text = extract_text_from_source_file(filename, contents)

    # Cap stored context to prevent oversized DB/LLM payloads (generation uses truncated excerpts)
    MAX_SOURCE_CONTEXT_CHARS = 200000
    if len(source_text) > MAX_SOURCE_CONTEXT_CHARS:
        source_text = source_text[:MAX_SOURCE_CONTEXT_CHARS] + "\n\n[Source document truncated for storage/processing]"

    # --- Storage: upload to Cloudinary (raw) when configured; fallback to placeholder URL ---
    import uuid as _uuid
    object_name = f"{current_company.id}/{job_id}/{_uuid.uuid4().hex}_{Path(filename).stem}"
    file_url = f"https://res.cloudinary.com/demo/raw/upload/v1/source_files/{object_name}"
    try:
        from app.services.cloudinary_service import upload_text_to_cloudinary
        file_url = await upload_text_to_cloudinary(
            source_text,
            filename=filename,
            folder="source_files",
            public_id=object_name,
            tags=[str(current_company.id), str(job_id), "source_file"],
        )
    except Exception:
        # Cloudinary not configured or upload failed; keep placeholder URL and stored text
        pass

    # --- Persist to job ---
    job.source_file_name = filename
    job.source_file_url = file_url
    job.source_context_text = source_text
    job.updated_at = datetime.now(timezone.utc)
    await db.commit()
    await db.refresh(job)

    preview = source_text[:500] + ("…" if len(source_text) > 500 else "")

    return SourceFileUploadResponse(
        file_id=job.id,
        file_name=filename,
        file_url=file_url,
        size_bytes=len(contents),
        extracted_text_preview=preview,
        context_stored=bool(source_text.strip()),
    )


@router.get("", response_model=JobListResponse)
async def list_jobs(
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    status_filter: Optional[JobStatus] = Query(None),
    current_company = Depends(get_current_company),
    db: AsyncSession = Depends(get_db),
):
    """List company's generation jobs with pagination."""
    query = select(Job).where(Job.company_id == current_company.id)
    
    if status_filter:
        query = query.where(Job.status == status_filter.value)
    
    count_query = select(func.count()).select_from(query.subquery())
    total_result = await db.execute(count_query)
    total = total_result.scalar()
    
    query = query.order_by(Job.created_at.desc()).offset((page - 1) * page_size).limit(page_size)
    result = await db.execute(query)
    jobs = result.scalars().all()
    
    return JobListResponse(
        jobs=[JobResponse.model_validate(job) for job in jobs],
        total=total,
        page=page,
        page_size=page_size,
    )


@router.get("/{job_id}", response_model=JobResponse)
async def get_job(
    job_id: UUID,
    current_company = Depends(get_current_company),
    db: AsyncSession = Depends(get_db),
):
    """Get job details by ID (company-scoped)."""
    result = await db.execute(
        select(Job).where(Job.id == job_id, Job.company_id == current_company.id)
    )
    job = result.scalar_one_or_none()
    
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    
    return JobResponse.model_validate(job)


@router.delete("/{job_id}", status_code=status.HTTP_204_NO_CONTENT)
async def cancel_job(
    job_id: UUID,
    current_company = Depends(get_current_company),
    db: AsyncSession = Depends(get_db),
):
    """Cancel a pending/running job."""
    result = await db.execute(
        select(Job).where(Job.id == job_id, Job.company_id == current_company.id)
    )
    job = result.scalar_one_or_none()
    
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    
    if job.status in [JobStatus.published, JobStatus.failed]:
        raise HTTPException(status_code=400, detail="Cannot cancel completed job")
    
    job.status = JobStatus.failed
    job.error = "Cancelled by user"
    job.updated_at = datetime.now(timezone.utc)
    await db.commit()
    
    return None


@router.post("/{job_id}/retry", response_model=JobResponse)
async def retry_job(
    job_id: UUID,
    background_tasks: BackgroundTasks,
    current_company = Depends(get_current_company),
    db: AsyncSession = Depends(get_db),
):
    """Retry a failed generation job."""
    result = await db.execute(
        select(Job).where(Job.id == job_id, Job.company_id == current_company.id)
    )
    job = result.scalar_one_or_none()
    
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    
    if job.status != JobStatus.failed:
        raise HTTPException(status_code=400, detail="Only failed jobs can be retried")
    
    job.status = JobStatus.pending
    job.progress = 0
    job.current_step = "queued"
    job.error = None
    job.updated_at = datetime.now(timezone.utc)
    await db.commit()
    await db.refresh(job)
    
    from app.db.session import AsyncSessionLocal
    background_tasks.add_task(
        run_generation_job,
        str(job.id),
        str(current_company.id),
        AsyncSessionLocal,
    )
    
    return JobResponse.model_validate(job)


# Keep simulate-progress for testing (can remove later)
@router.post("/{job_id}/simulate-progress", response_model=JobResponse)
async def simulate_job_progress(
    job_id: UUID,
    current_company = Depends(get_current_company),
    db: AsyncSession = Depends(get_db),
):
    """Simulate job progress for frontend testing (REMOVE IN PRODUCTION)."""
    result = await db.execute(
        select(Job).where(Job.id == job_id, Job.company_id == current_company.id)
    )
    job = result.scalar_one_or_none()
    
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    
    steps = [
        (JobStatus.expanding_prompt, 10, "Expanding prompt..."),
        (JobStatus.writing_text, 30, "Writing content..."),
        (JobStatus.generating_image, 50, "Generating image..."),
        (JobStatus.safety_check, 70, "Running safety checks..."),
        (JobStatus.adapting, 85, "Adapting for platforms..."),
        (JobStatus.awaiting_review, 100, "Ready for review"),
    ]
    
    for status, progress, step in steps:
        job.status = status
        job.progress = progress
        job.current_step = step
        job.updated_at = datetime.now(timezone.utc)
    
    await db.commit()
    await db.refresh(job)
    
    return JobResponse.model_validate(job)


_ACTIVE_WS_STATUSES = {
    "pending",
    "expanding_prompt",
    "writing_text",
    "generating_image",
    "safety_check",
    "adapting",
    "regenerating",
}


@router.websocket("/{job_id}/ws")
async def job_progress_ws(
    websocket: WebSocket,
    job_id: UUID,
    token: Optional[str] = Query(default=None),
):
    """Stream real-time job progress updates over a single WebSocket connection."""
    import asyncio
    from jose import JWTError
    from app.core.security import decode_token
    from app.db.session import AsyncSessionLocal
    from app.services.job_events import subscribe_job, unsubscribe_job

    if not token:
        await websocket.close(code=4401)
        return

    try:
        payload = decode_token(token)
        user_id = payload.get("sub")
        company_id = payload.get("company_id")
        token_type = payload.get("type")
        if not user_id or not company_id or token_type != "access":
            await websocket.close(code=4401)
            return
        company_uuid = UUID(company_id)
    except (JWTError, ValueError):
        await websocket.close(code=4401)
        return

    async with AsyncSessionLocal() as db:
        result = await db.execute(
            select(Job).where(Job.id == job_id, Job.company_id == company_uuid)
        )
        job = result.scalar_one_or_none()
        if not job:
            await websocket.close(code=4404)
            return
        initial_payload = JobResponse.model_validate(job).model_dump(mode="json")

    await websocket.accept()
    await websocket.send_json(initial_payload)

    initial_status = getattr(initial_payload.get("status"), "value", initial_payload.get("status"))
    if initial_status not in _ACTIVE_WS_STATUSES:
        await websocket.close(code=1000)
        return

    queue = subscribe_job(str(job_id))
    try:
        while True:
            try:
                event = await asyncio.wait_for(queue.get(), timeout=15.0)
                await websocket.send_json(event)
                ev_status = getattr(event.get("status"), "value", event.get("status"))
                if ev_status not in _ACTIVE_WS_STATUSES:
                    await websocket.close(code=1000)
                    break
            except asyncio.TimeoutError:
                async with AsyncSessionLocal() as db:
                    result = await db.execute(
                        select(Job).where(Job.id == job_id, Job.company_id == company_uuid)
                    )
                    job = result.scalar_one_or_none()
                    if not job:
                        await websocket.close(code=4404)
                        break
                    snapshot = JobResponse.model_validate(job).model_dump(mode="json")
                    await websocket.send_json(snapshot)
                    snap_status = getattr(snapshot.get("status"), "value", snapshot.get("status"))
                    if snap_status not in _ACTIVE_WS_STATUSES:
                        await websocket.close(code=1000)
                        break
    except WebSocketDisconnect:
        pass
    finally:
        unsubscribe_job(str(job_id), queue)