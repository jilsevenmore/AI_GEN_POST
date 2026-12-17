"""SEO keyword generation service with AI + web search for competitor research."""
import logging
import re
import difflib
from typing import List, Optional, Dict, Any
from uuid import UUID, uuid4
from datetime import datetime, timezone

from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, delete
from sqlalchemy.orm import selectinload

from app.models.seo_keyword import SEOKeyword
from app.models.content import Content
from app.models.job import Job
from app.core.config import get_settings
from langchain_core.messages import SystemMessage, HumanMessage

from app.services.ai.nodes.generate_text import generate_text_node
from app.services.ai.router import get_model_router
from app.services.ai.state import JobInput, BrandKitData, GenerationState

logger = logging.getLogger(__name__)
settings = get_settings()


class SEOService:
    """Service for generating SEO keywords from content and competitor research."""

    def __init__(self, db: AsyncSession):
        self.db = db

    async def generate_keywords(
        self,
        content_id: UUID,
        prompt: Optional[str] = None,
        source_context: Optional[str] = None,
        platforms: Optional[List[str]] = None,
        regenerate: bool = False,
        number_of_keywords: Optional[int] = 25,
    ) -> Dict[str, Any]:
        """
        Generate SEO keywords for a content item.

        If content_id exists in the database, uses its text + prompt for keyword generation
        and saves keywords to the database. If content_id doesn't exist (e.g. new post
        being created), generates keywords from prompt text only and returns them without
        saving to the database.
        """
        # Clamp requested count to a sane range
        number_of_keywords = max(1, min(number_of_keywords or 25, 100))
        # Try to fetch content from database
        content = None
        job = None
        try:
            result = await self.db.execute(
                select(Content)
                .options(selectinload(Content.job))
                .where(Content.id == content_id)
            )
            content = result.scalar_one_or_none()
            if content:
                job = content.job
        except Exception:
            content = None
            job = None

        # Build the text to extract keywords from
        text_parts: List[str] = []
        if prompt:
            text_parts.append(f"User prompt: {prompt}")
        if source_context:
            text_parts.append(f"Source document: {source_context[:3000]}")
        # Add the generated post/blog text if content exists
        if content and content.long_text:
            text_parts.append(f"Generated content: {content.long_text[:4000]}")
        # Add platform-specific text if content exists
        if content and content.platform_contents:
            for pc in content.platform_contents:
                text_parts.append(f"{pc.get('platform', '')} post: {pc.get('text', '')}")
                if pc.get('hashtags'):
                    text_parts.append(f"Hashtags: {', '.join(pc['hashtags'])}")

        combined_text = "\n".join(text_parts)
        platforms = platforms or (job.platforms if job else []) or ["instagram", "facebook"]
        audience = (job.audience if job else None) or "general audience"

        # Generate keywords via AI
        ai_keywords = await self._generate_ai_keywords(
            combined_text=combined_text,
            audience=audience,
            platforms=platforms,
            number_of_keywords=number_of_keywords,
        )

        # Extract hashtags from platform contents if content exists
        hashtags: List[str] = []
        if content and content.platform_contents:
            seen_tags = set()
            for pc in content.platform_contents:
                for h in pc.get("hashtags", []):
                    clean = h.lstrip("#").strip()
                    if clean and clean.lower() not in seen_tags:
                        seen_tags.add(clean.lower())
                        hashtags.append(clean)

        # Combine AI keywords + hashtags, deduplicate (exact + fuzzy ~70%)
        all_keywords: List[str] = []
        seen_kw: List[str] = []

        def _is_similar(a: str, b: str, threshold: float = 0.70) -> bool:
            """Return True if two keyword strings are >= threshold similar."""
            if not a or not b:
                return False
            ratio = difflib.SequenceMatcher(None, a.lower(), b.lower()).ratio()
            return ratio >= threshold

        for kw in ai_keywords:
            clean = kw.strip().lower()
            if not clean:
                continue
            # Skip if exact duplicate or fuzzy-similar to an already-accepted keyword
            if any(_is_similar(clean, existing) for existing in seen_kw):
                continue
            seen_kw.append(clean)
            all_keywords.append(kw.strip())
        for tag in hashtags:
            clean = tag.lower()
            if not clean:
                continue
            if any(_is_similar(clean, existing) for existing in seen_kw):
                continue
            seen_kw.append(clean)
            all_keywords.append(tag)

        # Save keywords to database only if content exists
        saved_keywords: List[SEOKeyword] = []
        if content:
            try:
                # Clear existing AI-generated keywords first, then insert new ones in the same
                # transaction. This prevents permanent data loss if the insert fails after a
                # delete has already been committed.
                await self.db.execute(
                    delete(SEOKeyword).where(
                        SEOKeyword.content_id == content_id,
                        SEOKeyword.source == "ai_generated",
                    )
                )

                for kw in all_keywords[:number_of_keywords]:
                    kw_obj = SEOKeyword(
                        content_id=content_id,
                        company_id=content.company_id,
                        keyword=kw,
                        source="ai_generated",
                        platform="meta_ads",
                        search_volume=None,
                        difficulty=None,
                    )
                    self.db.add(kw_obj)
                    saved_keywords.append(kw_obj)

                await self.db.commit()
                for kw in saved_keywords:
                    await self.db.refresh(kw)
            except Exception:
                await self.db.rollback()
                # DB may not have the table yet — return keywords without saving
                saved_keywords = []

        return {
            "content_id": content_id,
            "keywords": [
                {
                    "id": str(k.id) if k.id else str(uuid4()),
                    "keyword": k.keyword,
                    "source": k.source,
                    "platform": k.platform,
                    "search_volume": k.search_volume,
                    "difficulty": k.difficulty,
                    "created_at": k.created_at if k.created_at else datetime.now(timezone.utc),
                    "content_id": content_id,
                    "company_id": content.company_id if content else content_id,
                    "updated_at": getattr(k, "updated_at", None) or datetime.now(timezone.utc),
                }
                for k in saved_keywords
            ]
            if saved_keywords
            else [
                {
                    "id": str(uuid4()),
                    "keyword": kw,
                    "source": "ai_generated",
                    "platform": "meta_ads",
                    "search_volume": None,
                    "difficulty": None,
                    "created_at": datetime.now(timezone.utc),
                    "content_id": content_id,
                    "company_id": content_id,
                    "updated_at": datetime.now(timezone.utc),
                }
                for kw in all_keywords[:number_of_keywords]
            ],
            "hashtags": hashtags,
        }

    async def _generate_ai_keywords(
        self,
        combined_text: str,
        audience: str,
        platforms: List[str],
        number_of_keywords: int = 25,
    ) -> List[str]:
        """Use the configured LLM router to generate SEO keywords from the combined text.

        Goes through `get_model_router()` (OpenAI / OpenRouter / Ollama / HF
        fallback chain) rather than calling one provider directly. The prompt
        adapts to any topic — festivals, events, announcements, products,
        services, blogs — instead of assuming a commercial SaaS product.
        """
        try:
            keyword_prompt = f"""You are an expert SEO and Meta Ads keyword strategist.

Given the following content (a social media post / blog article), generate a list of SEO keywords and Meta Ads targeting keywords that would help reach the target audience.

Target audience: {audience}
Target platforms: {', '.join(platforms)}

Content:
{combined_text[:5000]}

Instructions:
- Return ONLY a comma-separated list of keywords (no explanations, no numbering, no bullets, no leading '#' characters).
- Each keyword should be 1-5 words and strictly relevant to the actual topic, occasion, or content — whatever it is (a festival, event, announcement, product, service, blog topic, ...). Only use commercial-intent keywords (e.g. "CRM software") when the content is actually about promoting such a product or service.
- For a festival or occasion, prefer occasion-specific keywords, e.g. for Pongal: "Pongal", "Pongal 2027", "harvest festival", "Pongal celebration", "Pongal wishes", "festive greetings".
- Ignore metadata labels and boilerplate in the content — words like "Topic:", "Occasion:", "Date:", "Context:", "Additional Prompt:", calendar observance notices, or settings instructions are NOT keywords.
- Include brand-relevant and category keywords only when they genuinely fit the topic.
- Maximum {number_of_keywords} keywords.
- Output format: keyword1, keyword2, keyword3, ..."""

            router = get_model_router()
            result = await router.ainvoke(
                [
                    SystemMessage(content="You are an expert SEO and Meta Ads keyword strategist."),
                    HumanMessage(content=keyword_prompt),
                ],
                require_json=False,
            )
            content_text = result.generations[0].text

            if not content_text or not content_text.strip():
                logger.warning("AI returned empty content, returning fallback keywords")
                return self._fallback_keywords(combined_text, platforms, number_of_keywords)

            keywords = self._clean_ai_keywords(content_text, number_of_keywords)
            if not keywords:
                logger.warning("AI returned no usable keywords, returning fallback keywords")
                return self._fallback_keywords(combined_text, platforms, number_of_keywords)
            return keywords

        except Exception as e:
            logger.warning(f"AI keyword generation error: {e}")
            return self._fallback_keywords(combined_text, platforms, number_of_keywords)

    @staticmethod
    def _clean_ai_keywords(raw_text: str, number_of_keywords: int) -> List[str]:
        """Clean a comma/newline-separated AI keyword response.

        Strips '#', bullet/numbering prefixes, metadata labels, and trailing
        punctuation; drops empties; deduplicates case-insensitively.
        """
        label_re = re.compile(
            r"^(topic|occasion|date|context|image description|source document|additional prompt|user prompt)\s*:\s*",
            re.IGNORECASE,
        )
        cleaned: List[str] = []
        seen = set()
        for part in re.split(r"[,\n;]+", raw_text or ""):
            item = part.strip()
            item = re.sub(r"^(?:[-*•]\s*|\d+[.)]\s*)", "", item)
            item = label_re.sub("", item)
            item = item.lstrip("#").strip().strip(":.!?()[]{}\"'#").strip()
            item = re.sub(r"\s+", " ", item)
            if not item:
                continue
            key = item.lower()
            if key in seen:
                continue
            seen.add(key)
            cleaned.append(item)
            if len(cleaned) >= number_of_keywords:
                break
        return cleaned

    # Metadata labels whose values (not the labels themselves) may be meaningful
    _METADATA_LABELS = (
        "image description", "additional prompt", "source document", "user prompt",
        "generated content", "occasion", "context", "topic", "date", "festival", "tithi",
    )

    # Words that never make a useful keyword when extracted from prose/metadata
    _KEYWORD_STOPWORDS = frozenset({
        "with", "from", "this", "that", "write", "hide", "settings", "google",
        "calendar", "observance", "observances", "context", "occasion",
        "additional", "prompt", "topic", "date",
        # common English function words
        "the", "a", "an", "and", "or", "but", "if", "then", "when", "while",
        "of", "at", "by", "for", "to", "in", "on", "as", "is", "are", "was",
        "were", "be", "been", "it", "its", "you", "your", "we", "our", "they",
        "their", "he", "she", "his", "her", "how", "what", "why", "who",
        "will", "can", "could", "should", "would", "may", "might", "must",
        "do", "does", "did", "have", "has", "had", "not", "no", "so", "into",
        "over", "under", "about", "after", "before", "between", "through",
        "during", "more", "most", "other", "some", "such", "only", "own",
        "same", "than", "too", "very", "just", "also", "here", "there",
        # instruction/meta filler from prompts like "write keywords"
        "keyword", "keywords", "generate", "generated", "writing",
    })

    def _fallback_keywords(self, combined_text: str, platforms: List[str], number_of_keywords: int = 25) -> List[str]:
        """Generate fallback keywords from text when AI fails.

        Strips metadata labels and dates, tokenizes the remaining meaningful
        words, and builds single-word plus adjacent two-word topic phrases.
        Generic platform/marketing terms are only added when fewer than 5
        topic keywords could be extracted.
        """
        text = combined_text or ""

        # Drop ISO dates, then metadata labels (keeping their values)
        text = re.sub(r"\b\d{4}-\d{2}-\d{2}\b", " ", text)
        label_alt = "|".join(re.escape(label) for label in self._METADATA_LABELS)
        text = re.sub(rf"\b(?:{label_alt})\s*:", " ", text, flags=re.IGNORECASE)

        singles: List[str] = []
        seen_singles = set()
        bigrams: List[str] = []
        seen_bigrams = set()
        prev_meaningful: Optional[str] = None

        # findall on alphanumerics strips all punctuation (:.,!?()[]{}"' etc.)
        for token in re.findall(r"[A-Za-z0-9]+", text):
            word = token.lower()
            if len(word) < 3 or word.isdigit() or word in self._KEYWORD_STOPWORDS:
                prev_meaningful = None
                continue
            if word not in seen_singles:
                seen_singles.add(word)
                singles.append(word)
            if prev_meaningful is not None:
                bigram = f"{prev_meaningful} {word}"
                if bigram not in seen_bigrams:
                    seen_bigrams.add(bigram)
                    bigrams.append(bigram)
            prev_meaningful = word

        keywords: List[str] = []
        seen = set()
        for kw in singles + bigrams:
            if kw not in seen and len(keywords) < number_of_keywords:
                seen.add(kw)
                keywords.append(kw)

        # Generic terms only to top up when very little topic signal was found
        if len(keywords) < 5:
            generic_candidates = [f"{p} marketing" for p in (platforms or [])]
            generic_candidates += [f"{p} advertising" for p in (platforms or [])]
            generic_candidates += ["social media marketing", "digital marketing"]
            for kw in generic_candidates:
                if len(keywords) >= min(5, number_of_keywords):
                    break
                if kw.lower() not in seen:
                    seen.add(kw.lower())
                    keywords.append(kw)

        return keywords[:number_of_keywords]

    async def generate_meta_elements(
        self,
        keywords: List[str],
        topic: Optional[str] = None,
        brand_name: Optional[str] = None,
        number_of_variations: int = 5,
    ) -> Dict[str, Any]:
        """Generate SEO meta title and description variations from keywords.

        Mirrors seomachine's Meta Creator agent: 5 meta title variations
        (50-60 chars) and 5 meta description variations (150-160 chars),
        each incorporating the primary keyword naturally.
        """
        import json as _json

        number_of_variations = max(1, min(number_of_variations or 5, 10))
        keyword_list = ", ".join(keywords[:25]) if keywords else "general"
        brand = brand_name or "Your Brand"

        meta_prompt = f"""You are an expert SEO copywriter specializing in meta elements.

Generate {number_of_variations} variations of SEO meta title and meta description based on the following:

Target keywords: {keyword_list}
Topic: {topic or "General content"}
Brand name: {brand}

Requirements:
- Meta title: 50-60 characters, include primary keyword naturally, compelling for CTR
- Meta description: 150-160 characters, include primary keyword, clear value proposition
- Each variation should be unique but relevant to the keywords
- Return ONLY valid JSON with this exact structure:
{{
  "variations": [
    {{"meta_title": "...", "meta_description": "..."}},
    ...
  ],
  "recommended": {{"meta_title": "...", "meta_description": "..."}}
}}

Do not include any text outside the JSON block."""

        try:
            router = get_model_router()
            result = await router.ainvoke(
                [
                    SystemMessage(content="You are an expert SEO copywriter."),
                    HumanMessage(content=meta_prompt),
                ],
                require_json=True,
            )
            content_text = result.generations[0].text

            if not content_text or not content_text.strip():
                return self._fallback_meta_elements(
                    keywords, topic, brand, number_of_variations
                )

            try:
                parsed = _json.loads(content_text)
            except _json.JSONDecodeError:
                start = content_text.find("{")
                end = content_text.rfind("}") + 1
                if start != -1 and end > start:
                    parsed = _json.loads(content_text[start:end])
                else:
                    return self._fallback_meta_elements(
                        keywords, topic, brand, number_of_variations
                    )

            variations: List[Dict[str, str]] = []
            for v in parsed.get("variations", [])[:number_of_variations]:
                variations.append(
                    {
                        "meta_title": str(v.get("meta_title", ""))[:60],
                        "meta_description": str(v.get("meta_description", ""))[:160],
                    }
                )

            if not variations:
                return self._fallback_meta_elements(
                    keywords, topic, brand, number_of_variations
                )

            recommended = parsed.get("recommended", variations[0])

            return {
                "variations": variations,
                "recommended": {
                    "meta_title": str(
                        recommended.get("meta_title", variations[0]["meta_title"])
                    )[:60],
                    "meta_description": str(
                        recommended.get(
                            "meta_description", variations[0]["meta_description"]
                        )
                    )[:160],
                },
            }

        except Exception as e:
            logger.warning(f"AI meta generation error: {e}")
            return self._fallback_meta_elements(
                keywords, topic, brand, number_of_variations
            )

    @staticmethod
    def _fallback_meta_elements(
        keywords: List[str],
        topic: Optional[str],
        brand_name: str,
        number_of_variations: int,
    ) -> Dict[str, Any]:
        """Fallback meta elements when AI is unavailable."""
        primary_kw = (keywords[0] if keywords else (topic or "content")).strip()
        brand = brand_name or "Your Brand"

        templates = [
            (f"{primary_kw} | {brand}", f"Discover the best {primary_kw} solutions. Expert insights and actionable advice."),
            (f"{primary_kw} Guide | {brand}", f"Learn everything about {primary_kw}. Comprehensive guide from {brand}."),
            (f"Best {primary_kw} | {brand}", f"Top-rated {primary_kw} services. Quality results from {brand}. Get started today."),
            (f"{primary_kw} Tips & Strategies | {brand}", f"Proven {primary_kw} strategies that work. Expert tips from {brand}."),
            (f"{primary_kw} Solutions | {brand}", f"Professional {primary_kw} solutions tailored for you. Trusted by {brand}."),
        ]

        variations = []
        for i in range(number_of_variations):
            title, desc = templates[i % len(templates)]
            variations.append(
                {"meta_title": title[:60], "meta_description": desc[:160]}
            )

        return {
            "variations": variations,
            "recommended": variations[0] if variations else {
                "meta_title": f"{primary_kw} | {brand}",
                "meta_description": f"Discover the best {primary_kw} solutions from {brand}.",
            },
        }

    async def get_keywords_for_content(self, content_id: UUID) -> List[SEOKeyword]:
        """Get all SEO keywords for a content item."""
        result = await self.db.execute(
            select(SEOKeyword).where(SEOKeyword.content_id == content_id).order_by(SEOKeyword.created_at.desc())
        )
        return result.scalars().all()

    async def get_company_content_list(self, company_id: UUID, limit: int = 50) -> List[Content]:
        """Get published content items for the SEO page listing."""
        result = await self.db.execute(
            select(Content)
            .options(selectinload(Content.job))
            .where(Content.company_id == company_id)
            .order_by(Content.created_at.desc())
            .limit(limit)
        )
        return result.scalars().all()

    async def add_manual_keyword(
        self,
        content_id: UUID,
        keyword: str,
        source: str = "manual",
        platform: str = "meta_ads",
    ) -> SEOKeyword:
        """Manually add a keyword for a content item."""
        result = await self.db.execute(
            select(Content).where(Content.id == content_id)
        )
        content = result.scalar_one_or_none()
        if not content:
            raise ValueError(f"Content {content_id} not found")

        kw = SEOKeyword(
            content_id=content_id,
            company_id=content.company_id,
            keyword=keyword,
            source=source,
            platform=platform,
        )
        self.db.add(kw)
        await self.db.commit()
        await self.db.refresh(kw)
        return kw

    async def delete_keyword(self, keyword_id: UUID, company_id: UUID) -> bool:
        """Delete an SEO keyword (company-scoped)."""
        result = await self.db.execute(
            select(SEOKeyword).where(
                SEOKeyword.id == keyword_id,
                SEOKeyword.company_id == company_id,
            )
        )
        kw = result.scalar_one_or_none()
        if not kw:
            return False
        await self.db.delete(kw)
        await self.db.commit()
        return True