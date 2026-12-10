package com.supplychainai.riskai.document.internal;

import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionException;
import java.util.concurrent.Executor;

import javax.imageio.ImageIO;

import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.rendering.ImageType;
import org.apache.pdfbox.rendering.PDFRenderer;
import org.apache.pdfbox.text.PDFTextStripper;
import org.apache.tika.Tika;
import org.apache.tika.metadata.Metadata;
import org.apache.tika.metadata.TikaCoreProperties;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Service;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.util.MultiValueMap;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestTemplate;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.supplychainai.riskai.document.DocumentFieldExtractor;
import com.supplychainai.riskai.document.ExtractedDocumentFields;

@Service
public class DocumentExtractionService {

    public record ExtractionResult(String rawText, ExtractedDocumentFields fields) {
    }

    private static final Logger log = LoggerFactory.getLogger(DocumentExtractionService.class);
    private static final int TEXT_LENGTH_THRESHOLD = 50;
    private static final float PDF_RENDER_DPI = 300.0f;

    private final Tika tika;
    private final RestTemplate restTemplate;
    private final ObjectMapper objectMapper;
    private final Executor extractionExecutor;

    @Value("${app.ocr.sidecar-url:http://localhost:9090/ocr}")
    private String ocrSidecarUrl = "http://localhost:9090/ocr";

    public DocumentExtractionService(
            @Qualifier("ocrRestTemplate") RestTemplate restTemplate,
            ObjectMapper objectMapper,
            @Qualifier("documentExtractionExecutor") Executor extractionExecutor) {
        this.tika = new Tika();
        this.restTemplate = restTemplate;
        this.objectMapper = objectMapper;
        this.extractionExecutor = extractionExecutor;
    }

    public DocumentExtractionService(
            RestTemplate restTemplate,
            Executor extractionExecutor,
            ObjectMapper objectMapper) {
        this(restTemplate, objectMapper, extractionExecutor);
    }

    public CompletableFuture<String> extractTextAsync(Path filePath, String originalFilename) {
        return extractDocumentAsync(filePath, originalFilename)
                .thenApply(ExtractionResult::rawText);
    }

    public CompletableFuture<ExtractionResult> extractDocumentAsync(Path filePath, String originalFilename) {
        return CompletableFuture.supplyAsync(() -> {
            try {
                return extractDocument(filePath, originalFilename);
            } catch (Exception ex) {
                log.error("Failed to extract text from file: {}", filePath, ex);
                throw new CompletionException("Text extraction failed for " + originalFilename, ex);
            }
        }, extractionExecutor);
    }

    public ExtractionResult extractDocument(Path filePath, String originalFilename) throws IOException {
        String rawText = extractText(filePath, originalFilename);
        ExtractedDocumentFields fields = DocumentFieldExtractor.extract(rawText);
        log.info("OCR extracted structured fields for [{}]: cin={}, gstin={}, supplierName='{}', location='{}', goods='{}'",
                originalFilename,
                fields.cin() != null ? fields.cin() : "-",
                fields.gstin() != null ? fields.gstin() : "-",
                fields.supplierName() != null ? fields.supplierName() : "-",
                fields.location() != null ? fields.location() : "-",
                fields.goods() != null ? fields.goods() : "-");
        return new ExtractionResult(rawText, fields);
    }

    public String extractText(Path filePath, String originalFilename) throws IOException {
        String mimeType = detectMimeType(filePath, originalFilename);
        log.info("Detected MIME type [{}] for file [{}]", mimeType, originalFilename);

        if ("application/pdf".equalsIgnoreCase(mimeType)) {
            return processPdf(filePath);
        } else if (isImageMimeType(mimeType)) {
            return processImage(filePath);
        } else {
            return processGeneralDocument(filePath);
        }
    }

    private String detectMimeType(Path filePath, String originalFilename) throws IOException {
        Metadata metadata = new Metadata();
        if (originalFilename != null) {
            metadata.set(TikaCoreProperties.RESOURCE_NAME_KEY, originalFilename);
        }
        try (InputStream is = Files.newInputStream(filePath)) {
            return tika.detect(is, metadata);
        }
    }

    private boolean isImageMimeType(String mimeType) {
        return mimeType != null && (
                mimeType.equalsIgnoreCase("image/jpeg") ||
                mimeType.equalsIgnoreCase("image/png")  ||
                mimeType.equalsIgnoreCase("image/tiff") ||
                mimeType.equalsIgnoreCase("image/bmp")  ||
                mimeType.equalsIgnoreCase("image/webp")
        );
    }

    private String processPdf(Path filePath) throws IOException {
        try (InputStream is = Files.newInputStream(filePath);
             PDDocument document = PDDocument.load(is)) {

            PDFTextStripper stripper = new PDFTextStripper();
            String directText = stripper.getText(document).trim();

            if (directText.length() >= TEXT_LENGTH_THRESHOLD) {
                log.info("PDF direct text extraction succeeded ({} chars). Skipping OCR.", directText.length());
                return directText;
            }

            log.info("PDF direct text below threshold ({} chars). Falling back to sidecar OCR on rendered pages.", directText.length());
            return renderAndOcrPdfPages(document);
        }
    }

    private String renderAndOcrPdfPages(PDDocument document) throws IOException {
        PDFRenderer renderer = new PDFRenderer(document);
        StringBuilder extracted = new StringBuilder();
        int pageCount = document.getNumberOfPages();

        for (int page = 0; page < pageCount; page++) {
            BufferedImage image = renderer.renderImageWithDPI(page, PDF_RENDER_DPI, ImageType.RGB);
            byte[] imageBytes = toPngByteArray(image);

            String pageText = callOcrSidecar(imageBytes);
            if (pageText != null && !pageText.isBlank()) {
                extracted.append(pageText).append("\n\n");
            }
        }

        return extracted.toString().trim();
    }

    private String processImage(Path filePath) throws IOException {
        log.info("Processing image via RapidOCR sidecar: {}", filePath.getFileName());
        byte[] imageBytes = Files.readAllBytes(filePath);
        return callOcrSidecar(imageBytes);
    }

    private String processGeneralDocument(Path filePath) throws IOException {
        try (InputStream is = Files.newInputStream(filePath)) {
            String text = tika.parseToString(is).trim();
            if (text.length() >= TEXT_LENGTH_THRESHOLD) {
                log.info("Tika extracted {} chars from document.", text.length());
                return text;
            }
            log.warn("Tika extracted fewer than {} chars from [{}]. No further fallback available.",
                    TEXT_LENGTH_THRESHOLD, filePath.getFileName());
            return text;
        } catch (Exception ex) {
            log.error("Tika extraction failed for [{}]", filePath.getFileName(), ex);
            throw new IOException("Tika text extraction failed", ex);
        }
    }

    private String callOcrSidecar(byte[] imageBytes) {
        try {
            HttpHeaders headers = new HttpHeaders();
            headers.setContentType(MediaType.MULTIPART_FORM_DATA);

            ByteArrayResource resource = new ByteArrayResource(imageBytes) {
                @Override
                public String getFilename() {
                    return "page.png";
                }
            };

            MultiValueMap<String, Object> body = new LinkedMultiValueMap<>();
            body.add("image_file", resource);

            HttpEntity<MultiValueMap<String, Object>> requestEntity = new HttpEntity<>(body, headers);

            ResponseEntity<String> response = restTemplate.postForEntity(ocrSidecarUrl, requestEntity, String.class);

            if (response.getStatusCode().is2xxSuccessful() && response.getBody() != null) {
                JsonNode root = objectMapper.readTree(response.getBody());
                if (root.path("code").asInt(0) != 0) {
                    log.warn("OCR sidecar reported failure code: {}", root.path("code").asInt());
                    return "";
                }
                List<String> lines = new ArrayList<>();
                for (JsonNode line : root.path("data")) {
                    String text = line.path("text").asText("");
                    if (!text.isBlank()) {
                        lines.add(text.trim());
                    }
                }
                return String.join("\n", lines);
            } else {
                log.warn("OCR sidecar returned non-2xx status: {}", response.getStatusCode());
                return "";
            }
        } catch (RestClientException ex) {
            log.warn("RapidOCR sidecar is unavailable or timed out ({}). Returning empty text.", ex.getMessage());
            return "";
        } catch (Exception ex) {
            log.error("Failed to parse OCR sidecar response: {}", ex.getMessage());
            return "";
        }
    }

    private byte[] toPngByteArray(BufferedImage image) throws IOException {
        try (ByteArrayOutputStream baos = new ByteArrayOutputStream()) {
            ImageIO.write(image, "PNG", baos);
            return baos.toByteArray();
        }
    }
}
