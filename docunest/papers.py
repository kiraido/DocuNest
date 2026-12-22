"""文件解析与页面渲染。数据库只保存原件、必要的转换副本和可检索文本。"""

import shutil
import subprocess
import tempfile
import threading
from pathlib import Path

import pymupdf
from flask import abort

# MuPDF 不是线程安全的，渲染和提取共用同一把锁。
pdf_lock = threading.Lock()
ocr_lock = threading.Lock()
engine = None


def to_pdf(data, suffix):
    local = Path(__file__).resolve().parents[1] / "LibreOffice" / "program" / "soffice.exe"
    office = str(local) if local.is_file() else (
        shutil.which("soffice") or r"C:\Program Files\LibreOffice\program\soffice.exe"
    )
    if not Path(office).is_file():
        abort(422, "Office 文件导入需要 LibreOffice，也可以先另存为 PDF")
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        source = root / ("paper" + suffix)
        source.write_bytes(data)
        try:
            subprocess.run(
                [
                    office,
                    "-env:UserInstallation=" + (root / "profile").as_uri(),
                    "--headless",
                    "--convert-to",
                    "pdf",
                    "--outdir",
                    tmp,
                    str(source),
                ],
                timeout=90,
                check=True,
                capture_output=True,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
            return (root / "paper.pdf").read_bytes()
        except (subprocess.SubprocessError, OSError):
            abort(422, "Office 文件转换失败，请检查文件是否损坏、加密或格式不符")


def extract(data):
    if b"%PDF-" not in data[:1024]:
        abort(422, "文件不是有效的 PDF")
    try:
        with pdf_lock, pymupdf.open(stream=data, filetype="pdf") as pdf:
            if pdf.needs_pass or not 1 <= len(pdf) <= 2000:
                abort(422, "仅支持未加密、1 至 2000 页的 PDF")
            return pdf.metadata, [p.get_text(sort=True)[:100000] for p in pdf]
    except (ValueError, RuntimeError, pymupdf.FileDataError):
        abort(422, "PDF 内容损坏或无法解析")


def glyphs(data, page):
    with pdf_lock, pymupdf.open(stream=data, filetype="pdf") as pdf:
        p = pdf[page - 1]
        bounds, matrix = p.rect, p.rotation_matrix
        raw = p.get_text("rawdict", flags=pymupdf.TEXTFLAGS_RAWDICT & ~pymupdf.TEXT_PRESERVE_IMAGES)
        result = []
        for block in raw["blocks"]:
            for line in block.get("lines", []):
                chars = []
                for span in line["spans"]:
                    for ch in span["chars"]:
                        rect = (pymupdf.Rect(ch["bbox"]) * matrix) & bounds
                        if not rect.is_empty:
                            coords = [rect.x0 / bounds.width, rect.y0 / bounds.height,
                                      rect.x1 / bounds.width, rect.y1 / bounds.height]
                            chars.append([ch["c"], *(round(v, 6) for v in coords)])
                if chars:
                    result.append(chars)
        return result


def render(data, page, width, rect=None, text=False):
    with pdf_lock, pymupdf.open(stream=data, filetype="pdf") as pdf:
        p = pdf[page - 1]
        clip = p.rect
        if rect:
            x, y, w, h = rect
            clip = pymupdf.Rect(
                x * clip.width,
                y * clip.height,
                (x + w) * clip.width,
                (y + h) * clip.height,
            )
        if text:
            return p.get_text(clip=clip * p.derotation_matrix, sort=True).strip()
        scale = min(width / max(clip.width, 1), 3200 / max(clip.height, 1), 5)
        return p.get_pixmap(matrix=pymupdf.Matrix(scale, scale), clip=clip).tobytes(
            "png"
        )


def recognize(image):
    global engine
    with ocr_lock:
        try:
            from rapidocr_onnxruntime import RapidOCR
        except ImportError:
            abort(422, "此区域没有文本层，扫描件识别需安装 RapidOCR")
        if engine is None:
            engine = RapidOCR()
        result, _ = engine(image)
        return "\n".join(line[1] for line in result or [])
