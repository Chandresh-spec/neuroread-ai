from pydantic import BaseModel, Field


class SelectedTextRequest(BaseModel):
    selected_text: str = Field(..., min_length=1, max_length=6000)
    document_id: str | None = None
    book_id: str | None = None
    page_number: int = Field(default=1, ge=1)
    target_language: str | None = Field(default="English", max_length=64)
    question: str | None = Field(default=None, max_length=1000)


class PageChatRequest(BaseModel):
    question: str = Field(..., min_length=1, max_length=1500)
    page_number: int = Field(default=1, ge=1)
    page_text: str = Field(default="", max_length=12000)
    book_title: str = Field(default="Book", max_length=255)


class BookChatRequest(BaseModel):
    question: str = Field(..., min_length=1, max_length=1500)
    book_title: str = Field(default="Book", max_length=255)
    fallback_context: str = Field(default="", max_length=12000)
    fallback_page: int = Field(default=1, ge=1)


class Citation(BaseModel):
    page_number: int
    excerpt: str = ""


class AIResponse(BaseModel):
    answer: str
    action: str
    provider: str
    model: str
    input_tokens: int = 0
    output_tokens: int = 0
    citations: list[Citation] = Field(default_factory=list)
