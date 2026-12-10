from fastapi import APIRouter
from app.api.v1.endpoints import auth, jobs, logs, review, publish, library, brand, health, legal, beta, crm, seo, calendar

api_router = APIRouter()

# Health (no prefix)
api_router.include_router(health.router, tags=["Health"])

# Frontend log ingestion (centralized in logs/frontend.log)
api_router.include_router(logs.router, prefix="/logs", tags=["Logs"])

# Auth
api_router.include_router(auth.router, prefix="/auth", tags=["Auth"])

# Jobs (AI generation)
api_router.include_router(jobs.router, prefix="/jobs", tags=["Jobs"])

# Review (approve/regenerate)
api_router.include_router(review.router, prefix="/review", tags=["Review"])

# Publish (Buffer)
api_router.include_router(publish.router, prefix="/publish", tags=["Publish"])

# Image Library
api_router.include_router(library.router, prefix="/library", tags=["Library"])

# Brand Kit
api_router.include_router(brand.router, prefix="/brand", tags=["Brand"])

# Legal
api_router.include_router(legal.router, prefix="/legal", tags=["Legal"])

# Beta Program
api_router.include_router(beta.router, prefix="/beta", tags=["Beta"])

# CRM (Google Sheets / Form Leads)
api_router.include_router(crm.router, prefix="/crm", tags=["CRM"])

# SEO Keywords
api_router.include_router(seo.router, prefix="/seo", tags=["SEO"])

# Calendar (Google + Gujarati/Hindi Panchang)
api_router.include_router(calendar.router, prefix="/calendar", tags=["Calendar"])