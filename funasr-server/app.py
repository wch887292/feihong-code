"""
虹启智 Code - 本地语音识别服务
独立部署，可被其他项目调用
晋江市虹启智信息咨询工作室 · 飞扬研发中心 · 负责人：吴赐虹

两种后端（环境变量 VOICE_BACKEND 选择）：
  local  ：faster-whisper 本地模型（默认；首次需下载模型 ~500MB）
  cloud  ：硅基流动 SenseVoice 云端转写（零下载，需 FHC_SILICONFLOW_API_KEY）
"""

import os
import time
import json
import tempfile
import urllib.request
import numpy as np
import soundfile as sf
from fastapi import FastAPI, UploadFile, File, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from typing import Optional

# 配置
MODEL_SIZE = os.environ.get("WHISPER_MODEL", "small")  # tiny/base/small/medium/large-v3
DEVICE = os.environ.get("WHISPER_DEVICE", "cpu")  # 有 GPU 可改为 "cuda"
COMPUTE_TYPE = os.environ.get("WHISPER_COMPUTE", "int8")  # int8 适合 CPU，速度快
SAMPLE_RATE = 16000

# 云端后端配置
VOICE_BACKEND = os.environ.get("VOICE_BACKEND", "local").strip().lower()
SILICONFLOW_KEY = os.environ.get("FHC_SILICONFLOW_API_KEY") or os.environ.get("SILICONFLOW_API_KEY", "")
SILICONFLOW_MODEL = os.environ.get("SILICONFLOW_ASR_MODEL", "FunAudioLLM/SenseVoiceSmall")
SILICONFLOW_URL = "https://api.siliconflow.cn/v1/audio/transcriptions"

app = FastAPI(title="虹启智 Code 本地语音识别服务", version="1.1.0")

# 允许跨域（供前端调用）
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# 全局模型变量
model = None
model_loaded = False


class RecognizeResponse(BaseModel):
    success: bool
    text: str
    duration: float
    language: Optional[str] = None
    error: Optional[str] = None


def cloud_ready():
    return VOICE_BACKEND == "cloud" and bool(SILICONFLOW_KEY)


def cloud_transcribe(path):
    """调用硅基流动 SenseVoice 做转写，返回 (text, language)"""
    boundary = "----fhform" + str(int(time.time() * 1000))
    with open(path, "rb") as f:
        audio = f.read()
    parts = []
    for name, value in (("model", SILICONFLOW_MODEL),):
        parts.append(
            ("--" + boundary + "\r\n"
             f'Content-Disposition: form-data; name="{name}"\r\n\r\n{value}\r\n').encode()
        )
    parts.append(
        ("--" + boundary + "\r\n"
         'Content-Disposition: form-data; name="file"; filename="audio.wav"\r\n'
         "Content-Type: audio/wav\r\n\r\n").encode()
    )
    parts.append(audio)
    parts.append(("\r\n--" + boundary + "--\r\n").encode())
    body = b"".join(parts)
    req = urllib.request.Request(
        SILICONFLOW_URL,
        data=body,
        headers={
            "Authorization": "Bearer " + SILICONFLOW_KEY,
            "Content-Type": "multipart/form-data; boundary=" + boundary,
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=120) as resp:
        data = json.loads(resp.read().decode("utf-8", "ignore"))
    return data.get("text", ""), data.get("language")


def load_model():
    """加载 faster-whisper 模型（cloud 后端跳过）"""
    global model, model_loaded
    if cloud_ready():
        model_loaded = False
        return
    if model_loaded:
        return
    print(f"[Whisper] 正在加载模型: {MODEL_SIZE} ({DEVICE}/{COMPUTE_TYPE})...")
    from faster_whisper import WhisperModel
    model = WhisperModel(
        MODEL_SIZE,
        device=DEVICE,
        compute_type=COMPUTE_TYPE,
    )
    model_loaded = True
    print("[Whisper] 模型加载完成")


@app.on_event("startup")
async def startup_event():
    """启动时加载后端"""
    if cloud_ready():
        print("[Cloud] 使用硅基流动 SenseVoice 云端转写")
        return
    try:
        load_model()
    except Exception as e:
        print(f"[Whisper] 启动时模型加载失败，将在首次请求时重试: {e}")


@app.get("/health")
async def health():
    """健康检查"""
    return {
        "status": "ok",
        "backend": "cloud" if cloud_ready() else "local",
        "model_loaded": model_loaded,
        "model": SILICONFLOW_MODEL if cloud_ready() else MODEL_SIZE,
        "device": DEVICE,
        "compute_type": COMPUTE_TYPE,
    }


@app.post("/api/recognize", response_model=RecognizeResponse)
async def recognize(file: UploadFile = File(...)):
    """
    语音识别接口
    上传音频文件，返回识别文本
    支持格式：wav, mp3, flac, ogg, m4a 等
    """
    start_time = time.time()

    if not cloud_ready() and not model_loaded:
        try:
            load_model()
        except Exception as e:
            return RecognizeResponse(
                success=False,
                text="",
                duration=0,
                error=f"模型加载失败: {str(e)}",
            )

    tmp_path = None
    try:
        audio_data = await file.read()
        if not audio_data:
            raise HTTPException(status_code=400, detail="音频文件为空")

        with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp:
            tmp.write(audio_data)
            tmp_path = tmp.name

        if cloud_ready():
            text, language = cloud_transcribe(tmp_path)
            return RecognizeResponse(
                success=True,
                text=(text or "").strip(),
                duration=round(time.time() - start_time, 3),
                language=language,
            )

        segments, info = model.transcribe(
            tmp_path,
            language="zh",
            beam_size=5,
            vad_filter=True,
            vad_parameters=dict(min_silence_duration_ms=500),
        )
        text = ""
        for segment in segments:
            text += segment.text
        return RecognizeResponse(
            success=True,
            text=text.strip(),
            duration=round(time.time() - start_time, 3),
            language=info.language,
        )

    except Exception as e:
        return RecognizeResponse(
            success=False,
            text="",
            duration=round(time.time() - start_time, 3),
            error=str(e),
        )
    finally:
        if tmp_path and os.path.exists(tmp_path):
            os.unlink(tmp_path)


@app.post("/api/recognize-bytes")
async def recognize_bytes(audio: bytes):
    """
    直接接收音频字节流的识别接口
    适合前端实时传输
    """
    start_time = time.time()

    if not cloud_ready() and not model_loaded:
        try:
            load_model()
        except Exception as e:
            return {"success": False, "text": "", "error": str(e)}

    tmp_path = None
    try:
        with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp:
            tmp.write(audio)
            tmp_path = tmp.name

        if cloud_ready():
            text, language = cloud_transcribe(tmp_path)
            return {
                "success": True,
                "text": (text or "").strip(),
                "duration": round(time.time() - start_time, 3),
                "language": language,
            }

        segments, info = model.transcribe(
            tmp_path,
            language="zh",
            beam_size=5,
            vad_filter=True,
        )
        text = ""
        for segment in segments:
            text += segment.text
        return {
            "success": True,
            "text": text.strip(),
            "duration": round(time.time() - start_time, 3),
            "language": info.language,
        }

    except Exception as e:
        return {"success": False, "text": "", "error": str(e)}
    finally:
        if tmp_path and os.path.exists(tmp_path):
            os.unlink(tmp_path)


if __name__ == "__main__":
    import uvicorn
    print("=" * 50)
    print("虹启智 Code 本地语音识别服务")
    print("=" * 50)
    print(f"后端: {'cloud (硅基流动 SenseVoice)' if cloud_ready() else 'local (faster-whisper)'}")
    print(f"模型: {SILICONFLOW_MODEL if cloud_ready() else MODEL_SIZE}")
    if not cloud_ready():
        print(f"设备: {DEVICE}")
        print(f"精度: {COMPUTE_TYPE}")
    print(f"端口: 8082")
    print("=" * 50)
    uvicorn.run(app, host="0.0.0.0", port=8082)
