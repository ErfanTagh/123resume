"""
Resume parsing views
"""
import logging
from datetime import date

from django.conf import settings
from django.core.cache import cache
from rest_framework import status
from rest_framework.decorators import api_view, permission_classes, parser_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.parsers import MultiPartParser, FormParser, JSONParser
from rest_framework.response import Response
from ..billing import GROUP_WRITING, ai_allowance, has_pro

logger = logging.getLogger(__name__)

# Picking a template is part of getting started, so it doesn't use a free AI
# allowance; this cap only stops a script from running up the AI bill.
SETUP_DAILY_LIMIT = 20


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def recommend_resume_setup(request):
    """
    AI pick of the template and settings for a new resume.

    POST /api/resumes/setup/recommend/
    Body: {"uiLanguage": "en"|"de", "answers": {jobTitle, region, stage, focus, language}?,
           "resume": <parsed CVFormData>?}
    Returns: {template, alternates, theme, resumeLanguage, fontSize, sectionOrder, reasons}.
    503 when AI isn't configured and 502 when the model fails; the guide then
    falls back to its built-in rules.
    """
    if not settings.AI_ENABLED:
        return Response({"error": "AI is not available."}, status=status.HTTP_503_SERVICE_UNAVAILABLE)

    answers = request.data.get("answers")
    resume = request.data.get("resume")
    if not isinstance(answers, dict) and not isinstance(resume, dict):
        return Response({"error": "Send your answers or a resume."}, status=status.HTTP_400_BAD_REQUEST)

    key = f"resume-setup:{request.user.id}:{date.today().isoformat()}"
    used = cache.get(key, 0)
    if used >= SETUP_DAILY_LIMIT:
        return Response(
            {"error": "Too many template suggestions today. Please try again tomorrow."},
            status=status.HTTP_429_TOO_MANY_REQUESTS,
        )
    cache.set(key, used + 1, 60 * 60 * 26)

    try:
        from ..resume_ai_setup import recommend_resume_setup as recommend

        result = recommend(
            ui_language=str(request.data.get("uiLanguage") or "en"),
            answers=answers if isinstance(answers, dict) else None,
            resume=resume if isinstance(resume, dict) else None,
            pro=has_pro(request.user.id),
        )
    except Exception as e:  # model error or unusable answer
        logger.warning("resume setup recommendation failed: %s", e)
        return Response({"error": "Couldn't get a suggestion right now."}, status=status.HTTP_502_BAD_GATEWAY)
    return Response(result)


@api_view(['POST'])
@permission_classes([IsAuthenticated])
@parser_classes([MultiPartParser, FormParser, JSONParser])
@ai_allowance(GROUP_WRITING, dedupe=None)
def parse_resume(request):
    """
    Parse uploaded resume (PDF or text) and return structured data.

    POST /api/resumes/parse/

    Query:
    - parser=auto (default): AI JSON extraction when an AI provider key is set,
      otherwise the classic rules-based parser; on AI failure, falls back to rules.
    - parser=ai: Claude only (502 if AI fails).
    - parser=rules: classic parser only.

    Body:
    - file: PDF or text (backend extracts PDF text with pdfplumber), or
    - text: plain resume text (e.g. from client-side PDF extraction).

    Returns structured resume data (camelCase) matching CVFormData.
    """
    try:
        from ..resume_parser import get_resume_parser
        from ..pdf_parser import extract_text_from_pdf
        
        text = None
        
        # Check if file is uploaded (backend will extract text using pdfplumber)
        if 'file' in request.FILES:
            file = request.FILES['file']
            print(f"\n📄 Resume upload ({file.content_type}, {file.size} bytes)")
            
            # Check file type
            if file.content_type == 'application/pdf':
                text = extract_text_from_pdf(file)
                if not text:
                    return Response(
                        {"error": "Failed to extract text from PDF. Please ensure the PDF contains readable text."},
                        status=status.HTTP_400_BAD_REQUEST
                    )
            elif file.content_type == 'text/plain':
                text = file.read().decode('utf-8')
            else:
                return Response(
                    {"error": "Unsupported file type. Please upload PDF or text file."},
                    status=status.HTTP_400_BAD_REQUEST
                )
        
        # Check if text is provided directly (frontend already extracted)
        elif 'text' in request.data:
            text = request.data['text']
        else:
            return Response(
                {"error": "Please provide either a file or text"},
                status=status.HTTP_400_BAD_REQUEST
            )
        
        if not text or len(text.strip()) == 0:
            return Response(
                {"error": "No text content found. Please provide a valid resume file or text."},
                status=status.HTTP_400_BAD_REQUEST
            )

        parser_mode = (request.query_params.get("parser") or "auto").lower()
        if parser_mode == "ai" and not settings.AI_ENABLED:
            return Response(
                {"error": "AI resume parsing requires an AI provider key on the server."},
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )

        parsed_data = None
        use_ai = parser_mode == "ai" or (
            parser_mode == "auto" and settings.AI_ENABLED
        )

        if use_ai and parser_mode != "rules":
            try:
                from ..resume_ai_parsing import parse_resume_text_with_ai

                parsed_data = parse_resume_text_with_ai(text)
                logger.info(
                    "Resume parse via Claude: work=%s edu=%s skills=%s",
                    len(parsed_data.get("workExperience") or []),
                    len(parsed_data.get("education") or []),
                    len(parsed_data.get("skills") or []),
                )
            except Exception as e:
                logger.warning("AI resume parse failed, using rules parser: %s", e)
                if parser_mode == "ai":
                    return Response(
                        {
                            "error": "AI parsing failed. Try again or use parser=rules for the classic parser.",
                        },
                        status=status.HTTP_502_BAD_GATEWAY,
                    )
                parsed_data = None

        if parsed_data is None:
            print("🤖 Initializing resume parser (rules-based)...")
            parser = get_resume_parser()
            parsed_data = parser.parse_text(text)
            print(f"✅ Parsed data keys: {list(parsed_data.keys())}")

        print(f"✅ Work experience count: {len(parsed_data.get('workExperience', []))}")
        print(f"✅ Education count: {len(parsed_data.get('education', []))}")
        print(f"✅ Skills count: {len(parsed_data.get('skills', []))}")
        print(f"✅ Projects count: {len(parsed_data.get('projects', []))}")
        print(f"✅ Certificates count: {len(parsed_data.get('certificates', []))}")
        print(f"✅ Languages count: {len(parsed_data.get('languages', []))}")

        return Response(parsed_data, status=status.HTTP_200_OK)
        
    except ImportError as e:
        import traceback
        print(f"Import error: {e}")
        print(traceback.format_exc())
        return Response(
            {"error": "Resume parsing service is not available. Please ensure ML dependencies are installed."},
            status=status.HTTP_503_SERVICE_UNAVAILABLE
        )
    except Exception as e:
        import traceback
        print(f"Error parsing resume: {e}")
        print(traceback.format_exc())
        return Response(
            {"error": f"Failed to parse resume: {str(e)}"},
            status=status.HTTP_500_INTERNAL_SERVER_ERROR
        )

