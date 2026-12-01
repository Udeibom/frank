from pydantic import BaseModel
from typing import Optional, Any
from app.models.conversation import ConversationMessage, ConversationAction


class FeelConversationRequest(BaseModel):
    message: str
    fingerprint: dict[str, Any] = {}
    history: list[ConversationMessage] = []
    texture_id: Optional[str] = None


class FeelConversationResponse(BaseModel):
    message: str
    fingerprint_update: dict[str, Any] = {}
    actions: list[ConversationAction] = []
    fingerprint_id: Optional[str] = None
    direction_change: str = ""
    new_variation: bool = False
    approved_texture_id: Optional[str] = None


class GenerateTextureRequest(BaseModel):
    fingerprint: dict[str, Any] = {}
    fingerprint_id: Optional[str] = None
    new_variation: bool = False


class SaveFingerprintRequest(BaseModel):
    fingerprint: dict[str, Any]
    conversation_summary: Optional[str] = None
    approved: bool = False


class FingerprintResponse(BaseModel):
    id: str
    project_id: str
    fingerprint: dict[str, Any]
    conversation_summary: Optional[str] = None
    created_at: str


class TextureResponse(BaseModel):
    id: str
    audio_url: str
    approved: bool = False
    created_at: str
    seed: Optional[dict[str, Any]] = None
    palette: Optional[int] = None
    layers: Optional[list[str]] = None
    harmony: Optional[dict[str, Any]] = None
class TextureWaveformResponse(BaseModel):
    texture_id: str
    waveform: list[float]
class HumAnalysisResponse(BaseModel):
    analysis: dict[str, Any]
    audio_url: str


class JobResponse(BaseModel):
    job_id: str


class JobStatusResponse(BaseModel):
    job_id: str
    status: str
    result: Optional[dict[str, Any]] = None
    error: Optional[str] = None
    waiting: Optional[str] = None        # "Two songs are ahead of yours…" while it waits its turn
