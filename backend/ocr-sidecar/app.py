import logging
import os

import cv2
import numpy as np
from fastapi import FastAPI, File, UploadFile
from fastapi.responses import JSONResponse
from rapidocr_onnxruntime import RapidOCR
import uvicorn

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("ocr_sidecar")

MAX_IMAGE_BYTES = int(os.getenv("OCR_MAX_IMAGE_BYTES", str(15 * 1024 * 1024)))

app = FastAPI()
ocr = RapidOCR()


def _error_response(status_code: int, message: str) -> JSONResponse:
    return JSONResponse(
        status_code=status_code,
        content={"code": status_code, "data": [], "error": message},
    )


@app.post("/ocr")
async def perform_ocr(image_file: UploadFile = File(...)):
    contents = await image_file.read(MAX_IMAGE_BYTES + 1)
    if not contents:
        return _error_response(400, "Uploaded image file is empty")
    if len(contents) > MAX_IMAGE_BYTES:
        return _error_response(413, "Uploaded image exceeds maximum allowed size")

    buffer = np.frombuffer(contents, dtype=np.uint8)
    image = cv2.imdecode(buffer, cv2.IMREAD_COLOR)
    if image is None or image.size == 0:
        return _error_response(400, "Invalid or corrupt image data")

    try:
        result, _ = ocr(image)
    except Exception:
        logger.exception("RapidOCR inference failed")
        return _error_response(500, "OCR processing failed")

    if not result:
        return {"code": 0, "data": []}

    data = []
    for line in result:
        if line and len(line) >= 3:
            data.append({"text": str(line[1]), "score": float(line[2])})
    return {"code": 0, "data": data}


@app.get("/health")
def health_check():
    return {"status": "ok"}


if __name__ == "__main__":
    uvicorn.run(app, host="0.0.0.0", port=9090)
