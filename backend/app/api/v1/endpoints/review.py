from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func
from sqlalchemy.orm import selectinload
from uuid import UUID, uuid4
from datetime import datetime, timezone
import logging

from app.db.session import get_db
from app.schemas.common import (
    RegenerateRequest, RegeneratePlatformTextRequest, ApproveRequest, ReviewResponse,
    ContentResponse, ContentType, PlatformContent, Platform,
    ImageVariant, ImageAspectRatio, JobStatus, PublishStatus
)
from app.core.dependencies import get_current_company
from app.models.job import Job
from app.models.content import Content
from app.models.brand_kit import BrandKit
from app.models.channel import ChannelConnection as ChannelConnectionModel
from app.models.publish import PublishAttempt
from app.services.ai.graph import resume_after_review
from app.services.ai.nodes.adapt_platforms import regenerate_platform_text, regenerate_platform_hashtags
from app.services.cloudinary_service import upload_image_to_cloudinary
from app.services.publisher import get_publisher
from app.services.publish_queue import get_publishing_queue

router = APIRouter()
logger = logging.getLogger(__name__)


@router.get("/{job_id}", response_model=ReviewResponse)
async def get_review(
    job_id: UUID,
    current_company = Depends(get_current_company),
    db: AsyncSession = Depends(get_db),
):
    """Get generated content for review (approve/regenerate)."""
    job_result = await db.execute(
        select(Job).where(Job.id == job_id, Job.company_id == current_company.id)
    )
    job = job_result.scalar_one_or_none()
    
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    
    content_result = await db.execute(
        select(Content).where(Content.job_id == job_id)
    )
    content = content_result.scalar_one_or_none()
    
    if not content:
        raise HTTPException(status_code=404, detail="Content not found for this job")
    
    # Count regenerations from job metadata
    regen_count = getattr(job, 'regeneration_count', 0)
    
    return ReviewResponse(
        job_id=job_id,
        content=ContentResponse.model_validate(content),
        can_regenerate=job.status in [JobStatus.awaiting_review, JobStatus.regenerating],
        regeneration_count=regen_count,
        max_regenerations=3,
    )


@router.post("/{job_id}/regenerate", response_model=ReviewResponse)
async def regenerate_content(
    job_id: UUID,
    request: RegenerateRequest,
    current_company = Depends(get_current_company),
    db: AsyncSession = Depends(get_db),
):
    """Regenerate content with user feedback using AI graph."""
    job_result = await db.execute(
        select(Job).where(Job.id == job_id, Job.company_id == current_company.id)
    )
    job = job_result.scalar_one_or_none()
    
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    
    if job.status not in [JobStatus.awaiting_review, JobStatus.regenerating, JobStatus.failed]:
        raise HTTPException(status_code=400, detail="Job not in a state that allows regeneration")
    
    # Check regeneration limit
    regen_count = getattr(job, 'regeneration_count', 0)
    if regen_count >= 3:
        raise HTTPException(status_code=400, detail="Maximum regenerations reached")

    # Optional aspect ratio override for image regeneration.
    # Validated against the job's target platforms and persisted so that
    # resume_after_review() regenerates the new image variant(s) in the
    # requested size(s).
    if request.regenerate_image and request.aspect_ratios:
        # Platform compatibility rules (mirrors the image generation node).
        PLATFORM_ALLOWED_RATIOS: dict[str, set[str]] = {
            "instagram": {"1:1", "4:5", "1.91:1", "9:16"},
            "facebook": {"1:1", "4:5", "1.91:1", "9:16"},
            "linkedin": {"1:1", "4:5", "1.91:1"},
        }
        job_platforms = [str(p) for p in (job.platforms or [])]
        selected_ratios = [getattr(r, "value", str(r)) for r in request.aspect_ratios]
        for ratio in selected_ratios:
            for platform in job_platforms:
                allowed = PLATFORM_ALLOWED_RATIOS.get(
                    platform, set(PLATFORM_ALLOWED_RATIOS["instagram"])
                )
                if ratio not in allowed:
                    raise HTTPException(
                        status_code=400,
                        detail=(
                            f"Aspect ratio '{ratio}' is not supported for platform '{platform}'. "
                            f"Allowed: {', '.join(sorted(allowed))}."
                        ),
                    )
        job.aspect_ratios = selected_ratios
        # Apply the (validated) ratio to every target platform.
        primary_ratio = selected_ratios[0]
        job.platform_aspect_ratios = {
            str(p): primary_ratio for p in job_platforms
        }

    # Update job status
    job.status = JobStatus.regenerating
    job.current_step = "Regenerating with feedback..."
    job.updated_at = datetime.now(timezone.utc)
    await db.commit()
    
    # Run regeneration via AI graph
    try:
        final_state = await resume_after_review(
            job_id=str(job_id),
            feedback=request.feedback,
            regenerate_text=request.regenerate_text,
            regenerate_image=request.regenerate_image,
            new_reference_ids=request.reference_image_ids,
            db=db,
        )
        if final_state is None:
            raise RuntimeError("Generation failed during regeneration")
        
        # Get updated content
        content_result = await db.execute(
            select(Content).where(Content.job_id == job_id)
        )
        content = content_result.scalar_one_or_none()
        
        if not content:
            raise HTTPException(status_code=404, detail="Content not found after regeneration")
        
        # Update regeneration count
        job.regeneration_count = regen_count + 1
        job.status = JobStatus.awaiting_review
        job.current_step = "Ready for review"
        job.updated_at = datetime.now(timezone.utc)
        await db.commit()
        
        return ReviewResponse(
            job_id=job_id,
            content=ContentResponse.model_validate(content),
            can_regenerate=job.regeneration_count < 3,
            regeneration_count=job.regeneration_count,
            max_regenerations=3,
        )
        
    except Exception as e:
        job.status = JobStatus.failed
        job.error = f"Regeneration failed: {str(e)}"
        job.updated_at = datetime.now(timezone.utc)
        await db.commit()
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/{job_id}/regenerate-text", response_model=ReviewResponse)
async def regenerate_single_platform_text(
    job_id: UUID,
    request: RegeneratePlatformTextRequest,
    current_company = Depends(get_current_company),
    db: AsyncSession = Depends(get_db),
):
    """Regenerate text for a single platform based on user feedback without affecting images or other platforms."""
    job_result = await db.execute(
        select(Job).where(Job.id == job_id, Job.company_id == current_company.id)
    )
    job = job_result.scalar_one_or_none()

    if not job:
        raise HTTPException(status_code=404, detail="Job not found")

    if job.status not in [JobStatus.awaiting_review, JobStatus.regenerating]:
        raise HTTPException(status_code=400, detail="Job not in a state that allows text regeneration")

    content_result = await db.execute(
        select(Content).where(Content.job_id == job_id)
    )
    content = content_result.scalar_one_or_none()

    if not content:
        raise HTTPException(status_code=404, detail="Content not found for this job")

    target_platform = request.platform.value
    existing_items = list(content.platform_contents or [])
    target_index = next(
        (i for i, item in enumerate(existing_items) if item.get("platform") == target_platform),
        None,
    )
    if target_index is None:
        raise HTTPException(status_code=400, detail=f"Platform '{target_platform}' not found in content")

    brand_result = await db.execute(
        select(BrandKit).where(BrandKit.company_id == current_company.id)
    )
    brand_kit = brand_result.scalar_one_or_none()

    existing_entry = dict(existing_items[target_index])
    existing_text = str(existing_entry.get("text") or "")
    raw_history = existing_entry.get("chat_history")
    chat_history = raw_history if isinstance(raw_history, list) else []
    current_text = (
        request.current_text
        if request.current_text is not None
        else existing_text
    )

    try:
        updated_text, updated_history = await regenerate_platform_text(
            platform=target_platform,
            current_text=current_text,
            feedback=request.feedback.strip(),
            title=job.title,
            topic=job.topic,
            tone=job.tone,
            audience=job.audience,
            keywords=job.keywords or [],
            source_context=job.source_context_text,
            long_text=content.long_text,
            chat_history=chat_history,
            company_name=(brand_kit.company_name if brand_kit else None) or "Company",
            tagline=brand_kit.tagline if brand_kit else None,
            brand_tone=brand_kit.tone if brand_kit else None,
            company_openai_only=bool(brand_kit.use_openai_only) if brand_kit else False,
        )
    except Exception as e:
        logger.error("Single-platform text regeneration failed for job=%s platform=%s: %s", job_id, target_platform, e)
        raise HTTPException(status_code=500, detail=f"Failed to regenerate {target_platform} text: {str(e)}")

    existing_entry["text"] = updated_text
    existing_entry["character_count"] = len(updated_text)
    existing_entry["chat_history"] = updated_history

    # Refresh hashtags from the rewritten caption; a hashtag failure must
    # never fail the text regeneration (keep the existing tags on error).
    try:
        refreshed_hashtags = await regenerate_platform_hashtags(
            platform=target_platform,
            text=updated_text,
            title=job.title,
            topic=job.topic,
            keywords=job.keywords or [],
            company_name=(brand_kit.company_name if brand_kit else None) or "Company",
            company_openai_only=bool(brand_kit.use_openai_only) if brand_kit else False,
        )
        if refreshed_hashtags:
            existing_entry["hashtags"] = refreshed_hashtags
    except Exception as e:
        logger.warning(
            "Hashtag regeneration failed for job=%s platform=%s (keeping existing hashtags): %s",
            job_id, target_platform, e,
        )
    updated_platform_contents = [
        existing_entry if i == target_index else dict(item)
        for i, item in enumerate(existing_items)
    ]
    content.platform_contents = updated_platform_contents
    content.updated_at = datetime.now(timezone.utc)

    await db.commit()
    await db.refresh(content)

    regen_count = getattr(job, 'regeneration_count', 0)
    return ReviewResponse(
        job_id=job_id,
        content=ContentResponse.model_validate(content),
        can_regenerate=job.status in [JobStatus.awaiting_review, JobStatus.regenerating],
        regeneration_count=regen_count,
        max_regenerations=3,
    )


@router.post("/{job_id}/approve", response_model=ContentResponse)
async def approve_content(
    job_id: UUID,
    request: ApproveRequest,
    current_company = Depends(get_current_company),
    db: AsyncSession = Depends(get_db),
):
    """Approve content and optionally enqueue publishing automatically."""
    logger.info(
        "Approve requested job_id=%s company_id=%s auto_publish=%s selected_image_id=%s schedule_at=%s requested_channel_ids=%s",
        job_id,
        current_company.id,
        request.auto_publish,
        request.selected_image_id,
        request.schedule_at,
        [str(c) for c in (request.channel_ids or [])],
    )
    job_result = await db.execute(
        select(Job).where(Job.id == job_id, Job.company_id == current_company.id)
    )
    job = job_result.scalar_one_or_none()

    if not job:
        logger.warning("Approve failed: job not found job_id=%s company_id=%s", job_id, current_company.id)
        raise HTTPException(status_code=404, detail="Job not found")

    content_result = await db.execute(
        select(Content).where(Content.job_id == job_id)
    )
    content = content_result.scalar_one_or_none()

    if not content:
        logger.warning("Approve failed: content not found job_id=%s", job_id)
        raise HTTPException(status_code=404, detail="Content not found")

    # Apply text edits if provided. Ignore empty values so a client sending
    # "" for untouched platforms cannot wipe the generated caption.
    if request.edited_text:
        platform_contents = list(content.platform_contents or [])
        applied_platforms = []
        for pc in platform_contents:
            platform_key = pc.get("platform")
            edited = request.edited_text.get(platform_key) if platform_key else None
            if edited and edited.strip():
                pc["text"] = edited
                pc["character_count"] = len(edited)
                applied_platforms.append(platform_key)
        content.platform_contents = platform_contents
        logger.info("Applied edited text on approve job_id=%s platforms=%s", job_id, applied_platforms)

    # Upload approved image(s) to Cloudinary for public Buffer publishing
    image_variants = [dict(v) for v in (content.image_variants or [])]
    variants_by_id = {str(v.get("id")): v for v in image_variants if v.get("id")}

    # Apply explicit per-platform image assignments if provided
    if request.platform_image_ids:
        assigned_platforms_by_id: dict[str, list[str]] = {}
        for plat, img_id in request.platform_image_ids.items():
            img_key = str(img_id)
            if img_key not in variants_by_id:
                raise HTTPException(status_code=400, detail=f"Selected image {img_id} not found in content variants")
            plat_val = getattr(plat, "value", str(plat)).lower()
            assigned_platforms_by_id.setdefault(img_key, []).append(plat_val)
        for v_id, variant in variants_by_id.items():
            if v_id in assigned_platforms_by_id:
                variant["platforms"] = list(dict.fromkeys(assigned_platforms_by_id[v_id]))
            else:
                # Remove platforms that were explicitly reassigned elsewhere
                existing_plats = [
                    str(p).lower()
                    for p in (variant.get("platforms") or [])
                    if str(p).lower() not in {getattr(k, "value", str(k)).lower() for k in request.platform_image_ids.keys()}
                ]
                variant["platforms"] = existing_plats

    # Collect all kept variant IDs (supports single selected_image_id and multi-platform selections)
    kept_ids: list[str] = []
    for raw_id in [
        *(request.selected_image_ids or []),
        *(request.platform_image_ids.values() if request.platform_image_ids else []),
        *([request.selected_image_id] if request.selected_image_id else []),
    ]:
        s_id = str(raw_id)
        if s_id not in variants_by_id:
            logger.warning("Approve failed: selected image missing job_id=%s selected_image_id=%s", job_id, raw_id)
            raise HTTPException(status_code=400, detail="Selected image not found in content variants")
        if s_id not in kept_ids:
            kept_ids.append(s_id)

    # When only selected_image_id is provided on a multi-platform job, also keep other platform-tagged variants
    if request.selected_image_id and not request.selected_image_ids and not request.platform_image_ids:
        for variant in image_variants:
            v_id = str(variant.get("id"))
            if variant.get("platforms") and v_id not in kept_ids:
                kept_ids.append(v_id)

    primary_id = str(request.selected_image_id) if request.selected_image_id else (kept_ids[0] if kept_ids else None)

    if kept_ids:
        for kept_id in kept_ids:
            variant = variants_by_id[kept_id]
            source_url = variant.get("url")
            if not source_url:
                logger.warning("Approve failed: selected image has no URL job_id=%s selected_image_id=%s", job_id, kept_id)
                raise HTTPException(status_code=400, detail="Selected image has no URL")
            try:
                logger.info("Uploading approved image to Cloudinary job_id=%s variant_id=%s", job_id, kept_id)
                public_url = await upload_image_to_cloudinary(
                    source_url,
                    folder="published",
                    public_id=f"job_{job_id}_{kept_id}",
                    tags=[str(content.company_id), str(job_id), content.type],
                )
                variant["url"] = public_url
                variant["cloudinary_url"] = public_url
                logger.info("Cloudinary upload on approve succeeded job_id=%s variant_id=%s public_url_host=%s", job_id, kept_id, public_url.split('/')[2] if '://' in public_url else 'unknown')
            except Exception as e:
                logger.exception("Cloudinary upload on approve failed for job %s variant %s: %s", job_id, kept_id, e)
                raise HTTPException(status_code=502, detail=f"Failed to upload approved image to Cloudinary: {str(e)}")

        for variant in image_variants:
            v_id = str(variant.get("id"))
            variant["is_primary"] = (v_id == primary_id)
            if v_id not in kept_ids:
                other_url = variant.get("url")
                if other_url and (
                    str(other_url).startswith("data:")
                    or (variant.get("platforms") and not variant.get("cloudinary_url"))
                ):
                    try:
                        other_public_url = await upload_image_to_cloudinary(
                            other_url,
                            folder="published",
                            public_id=f"job_{job_id}_{v_id}",
                            tags=[str(content.company_id), str(job_id), content.type],
                        )
                        variant["url"] = other_public_url
                        variant["cloudinary_url"] = other_public_url
                    except Exception as other_err:
                        logger.warning(
                            "Cloudinary upload failed for secondary variant job_id=%s variant_id=%s: %s",
                            job_id,
                            v_id,
                            other_err,
                        )

        content.image_variants = image_variants
        content.primary_image_id = UUID(primary_id) if primary_id else None
    else:
        content.primary_image_id = None
    content.updated_at = datetime.now(timezone.utc)

    # Resolve channels for auto-publishing
    channels_to_publish = []
    if request.auto_publish:
        if request.channel_ids:
            channels_result = await db.execute(
                select(ChannelConnectionModel).where(
                    ChannelConnectionModel.id.in_(request.channel_ids),
                    ChannelConnectionModel.company_id == current_company.id,
                    ChannelConnectionModel.is_active == True,
                )
            )
            channels_to_publish = list(channels_result.scalars().all())
            if len(channels_to_publish) != len(request.channel_ids):
                logger.warning(
                    "Approve failed: requested channels missing/inactive job_id=%s requested=%s resolved=%s",
                    job_id,
                    [str(c) for c in request.channel_ids],
                    [str(c.id) for c in channels_to_publish],
                )
                raise HTTPException(status_code=404, detail="One or more selected channels not found or inactive")
        else:
            target_platforms = {
                str(getattr(p, "value", p)).lower()
                for p in (job.platforms or [])
            }
            if not target_platforms and content.platform_contents:
                target_platforms = {
                    str(getattr(pc.get("platform"), "value", pc.get("platform", ""))).lower()
                    for pc in content.platform_contents
                    if isinstance(pc, dict) and pc.get("platform")
                }

            channels_query = select(ChannelConnectionModel).where(
                ChannelConnectionModel.company_id == current_company.id,
                ChannelConnectionModel.is_active == True,
            )
            if target_platforms:
                channels_query = channels_query.where(
                    ChannelConnectionModel.platform.in_(sorted(target_platforms))
                )
            channels_result = await db.execute(channels_query)
            channels_to_publish = list(channels_result.scalars().all())
        logger.info(
            "Approve auto-publish channel resolution job_id=%s resolved_channels=%s",
            job_id,
            [(str(c.id), getattr(c.platform, 'value', str(c.platform)), c.account_name) for c in channels_to_publish],
        )

    # Update job status
    if channels_to_publish:
        job.status = JobStatus.publishing
        job.current_step = "Approved, queued for publishing"
    else:
        job.status = JobStatus.approved
        if request.auto_publish:
            job.current_step = "Approved (no active channels connected for auto-publish)"
            logger.warning("Approve auto-publish requested but no active channels found job_id=%s company_id=%s", job_id, current_company.id)
        else:
            job.current_step = "Approved, ready for publishing"
    job.updated_at = datetime.now(timezone.utc)

    await db.commit()
    await db.refresh(content)

    # Enqueue publish attempts after approval is saved (skip channels already queued/sent)
    if channels_to_publish:
        existing_attempts_res = await db.execute(
            select(PublishAttempt.channel_id).where(
                PublishAttempt.content_id == content.id,
                PublishAttempt.channel_id.in_([c.id for c in channels_to_publish]),
                PublishAttempt.status.in_([
                    PublishStatus.pending,
                    PublishStatus.retrying,
                    PublishStatus.sent,
                ]),
            )
        )
        already_queued_channel_ids = set(existing_attempts_res.scalars().all())
        channels_to_publish = [c for c in channels_to_publish if c.id not in already_queued_channel_ids]

    if channels_to_publish:
        publisher = get_publisher()
        queue = get_publishing_queue()
        for channel in channels_to_publish:
            idempotency_key = f"publish_{content.id}_{channel.id}_{uuid4().hex[:8]}"
            text = publisher._get_platform_text(content, channel.platform)
            text = publisher._truncate_text(text, channel.platform)
            image_url = publisher._select_best_image(content, channel.platform)

            attempt = PublishAttempt(
                content_id=content.id,
                channel_id=channel.id,
                platform=channel.platform,
                status=PublishStatus.pending,
                scheduled_at=request.schedule_at,
                idempotency_key=idempotency_key,
            )
            db.add(attempt)
            await db.flush()
            logger.info(
                "Created publish attempt on approve attempt_id=%s job_id=%s content_id=%s channel_id=%s platform=%s scheduled=%s",
                attempt.id,
                job_id,
                content.id,
                channel.id,
                channel.platform,
                bool(request.schedule_at),
            )

            try:
                await queue.enqueue(attempt, channel, content, text, image_url)
                logger.info("Enqueued publish attempt on approve attempt_id=%s channel_id=%s", attempt.id, channel.id)
            except RuntimeError:
                logger.exception("Failed to enqueue publish attempt on approve attempt_id=%s (Redis unavailable)", attempt.id)
                await db.rollback()
                raise HTTPException(
                    status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                    detail="Publishing queue is unavailable (Redis is not running). Content was approved but not published.",
                )

        await db.commit()
        queue.start_worker_task()
        logger.info("Approve+publish enqueue complete job_id=%s attempts=%s", job_id, len(channels_to_publish))

    logger.info("Approve completed job_id=%s status=%s", job_id, job.status)
    return ContentResponse.model_validate(content)