"""Optional local, text-only preview for explicitly attached documents."""
import json
import sys
import site

# With -I, use installed user readers without importing project modules or .pth files.
sys.path.append(site.getusersitepackages())

def sections(path):
    ext = path.lower().split(".")[-1]
    if ext == "pdf":
        from pypdf import PdfReader
        for n, page in enumerate(PdfReader(path).pages, 1):
            yield f"Page {n}: {page.extract_text() or ''}"
    elif ext == "docx":
        from docx import Document
        doc = Document(path)
        for n, paragraph in enumerate(doc.paragraphs, 1):
            if paragraph.text:
                yield f"Paragraph {n}: {paragraph.text}"
        for n, table in enumerate(doc.tables, 1):
            for row in table.rows:
                yield f"Table {n}: " + " | ".join(cell.text for cell in row.cells)
    elif ext == "pptx":
        from pptx import Presentation
        for n, slide in enumerate(Presentation(path).slides, 1):
            for shape in slide.shapes:
                if shape.has_text_frame:
                    yield f"Slide {n}: {shape.text}"
    elif ext == "xlsx":
        from openpyxl import load_workbook
        workbook = load_workbook(path, read_only=True, keep_links=False)
        try:
            for sheet in workbook:
                for n, row in enumerate(sheet.values, 1):
                    yield f"{sheet.title}!{n}: " + " | ".join("" if v is None else str(v) for v in row)
        finally:
            workbook.close()

parts = []
size = 0
for part in sections(sys.argv[1]):
    parts.append(part)
    size += len(part) + 1
    if size > 16000:
        break
print(json.dumps({"text": "\n".join(parts)[:16000], "partial": size > 16000}))
