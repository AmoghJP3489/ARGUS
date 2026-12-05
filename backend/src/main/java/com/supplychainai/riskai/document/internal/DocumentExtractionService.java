package com.supplychainai.riskai.document.internal;

import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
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
import org.springframework.beans.factory.annotation.Autowired;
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
import org.springframework.web.client.HttpStatusCodeException;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestTemplate;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

@Service
public class DocumentExtractionService {

    public static final String DEFAULT_OCR_SIDECAR_URL = "http://localhost:9090/ocr";
    public static final int DEFAULT_MAX_OCR_PAGES = 20;

    private static final Logger log = LoggerFactory.getLogger(DocumentExtractionService.class);
    private static final int TEXT_LENGTH_THRESHOLD = 50;
    private static final float PDF_RENDER_DPI = 300.0f;

    private final Tika tika;
    private final RestTemplate restTemplate;
    private final ObjectMapper objectMapper;
    private final Executor extractionExecutor;
    private final String ocrSidecarUrl;
    private final int maxOcrPages;

    @Autowired
    public DocumentExtractionService(
            @Qualifier("ocrRestTemplate") RestTemplate restTemplate,
            ObjectMapper objectMapper,
            @Qualifier("documentExtractionExecutor") Executor extractionExecutor,
            @Value("${app.ocr.sidecar-url:" + DEFAULT_OCR_SIDECAR_URL + "}") String ocrSidecarUrl,
            @Value("${app.ocr.max-pages:" + DEFAULT_MAX_OCR_PAGES + "}") int maxOcrPages) {
        if (maxOcrPages <= 0) {
            throw new IllegalArgumentException("app.ocr.max-pages must be positive");
        }
        this.tika = new Tika();
        this.restTemplate = Objects.requireNonNull(restTemplate, "restTemplate must not be null");
        this.objectMapper = Objects.requireNonNull(objectMapper, "objectMapper must not be null");
        this.extractionExecutor = Objects.requireNonNull(extractionExecutor, "extractionExecutor must not be null");
        this.ocrSidecarUrl = (ocrSidecarUrl == null || ocrSidecarUrl.isBlank())
                ? DEFAULT_OCR_SIDECAR_URL
                : ocrSidecarUrl.trim();
        this.maxOcrPages = maxOcrPages;
    }

    public DocumentExtractionService(
            RestTemplate restTemplate,
            ObjectMapper objectMapper,
            Executor extractionExecutor) {
        this(restTemplate, objectMapper, extractionExecutor, DEFAULT_OCR_SIDECAR_URL, DEFAULT_MAX_OCR_PAGES);
    }

    public DocumentExtractionService(
            RestTemplate restTemplate,
            Executor extractionExecutor,
            ObjectMapper objectMapper) {
        this(restTemplate, objectMapper, extractionExecutor, DEFAULT_OCR_SIDECAR_URL, DEFAULT_MAX_OCR_PAGES);
    }

    public CompletableFuture<String> extractTextAsync(Path filePath, String originalFilename) {
        return CompletableFuture.supplyAsync(() -> {
            try {
                return extractText(filePath, originalFilename);
            } catch (Exception ex) {
                log.error("Failed to extract text from file: {}", filePath, ex);
                throw new CompletionException("Text extraction failed for " + originalFilename, ex);
            }
        }, extractionExecutor);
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
        if (pageCount <= 0) {
            throw new IOException("Scanned PDF contains no pages for OCR");
        }

        if (pageCount > maxOcrPages) {
            throw new IOException("PDF page count (" + pageCount
                    + ") exceeds maximum OCR page limit (" + maxOcrPages + ")");
        }

        for (int page = 0; page < pageCount; page++) {
            BufferedImage image = null;
            byte[] imageBytes;
            try {
                image = renderer.renderImageWithDPI(page, PDF_RENDER_DPI, ImageType.RGB);
                imageBytes = toPngByteArray(image);
            } finally {
                if (image != null) {
                    image.flush();
                }
            }

            String pageText = callOcrSidecar(imageBytes);
            if (!pageText.isBlank()) {
                extracted.append(pageText).append("\n\n");
            }
        }

        String combined = extracted.toString().trim();
        if (combined.isBlank()) {
            throw new IOException("OCR sidecar produced no usable text for scanned PDF");
        }
        return combined;
    }

    private String processImage(Path filePath) throws IOException {
        log.info("Processing image via RapidOCR sidecar: {}", filePath.getFileName());
        byte[] imageBytes = Files.readAllBytes(filePath);
        String ocrText = callOcrSidecar(imageBytes).trim();
        if (ocrText.isBlank()) {
            throw new IOException("OCR sidecar produced no usable text for image: " + filePath.getFileName());
        }
        return ocrText;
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

    private String callOcrSidecar(byte[] imageBytes) throws IOException {
        if (imageBytes == null || imageBytes.length == 0) {
            throw new IOException("Cannot run OCR on empty image bytes");
        }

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

        ResponseEntity<String> response;
        try {
            response = restTemplate.postForEntity(ocrSidecarUrl, requestEntity, String.class);
        } catch (HttpStatusCodeException ex) {
            log.warn("OCR sidecar returned non-2xx HTTP status: {}", ex.getStatusCode());
            throw new IOException("OCR sidecar returned HTTP " + ex.getStatusCode(), ex);
        } catch (ResourceAccessException ex) {
            log.warn("RapidOCR sidecar connection or timeout failure: {}", ex.getMessage());
            throw new IOException("OCR sidecar connection or timeout failure", ex);
        } catch (RestClientException ex) {
            log.warn("RapidOCR sidecar request failed: {}", ex.getMessage());
            throw new IOException("OCR sidecar request failed", ex);
        }

        if (response == null) {
            throw new IOException("OCR sidecar returned null response");
        }
        if (!response.getStatusCode().is2xxSuccessful()) {
            log.warn("OCR sidecar returned non-2xx status: {}", response.getStatusCode());
            throw new IOException("OCR sidecar returned non-2xx status: " + response.getStatusCode());
        }
        String responseBody = response.getBody();
        if (responseBody == null || responseBody.isBlank()) {
            throw new IOException("OCR sidecar returned empty response body");
        }

        return parseOcrResponse(responseBody);
    }

    private String parseOcrResponse(String responseBody) throws IOException {
        JsonNode root;
        try {
            root = objectMapper.readTree(responseBody);
        } catch (JsonProcessingException ex) {
            log.error("Failed to parse OCR sidecar JSON response: {}", ex.getMessage());
            throw new IOException("Malformed JSON response from OCR sidecar", ex);
        }

        if (root == null || !root.isObject()) {
            throw new IOException("Malformed OCR sidecar response: expected JSON object");
        }

        if (root.has("code")) {
            JsonNode codeNode = root.get("code");
            if (codeNode == null || codeNode.isNull() || !codeNode.isIntegralNumber() || codeNode.asInt() != 0) {
                throw new IOException("OCR sidecar returned invalid or non-zero code: "
                        + (codeNode == null ? "null" : codeNode.asText()));
            }
        }

        JsonNode dataNode = root.get("data");
        if (dataNode == null || !dataNode.isArray()) {
            throw new IOException("Malformed OCR sidecar response: missing 'data' array");
        }

        List<String> lines = new ArrayList<>();
        for (JsonNode entry : dataNode) {
            if (entry == null || !entry.isObject() || !entry.has("text") || entry.get("text").isNull()) {
                throw new IOException("Malformed OCR sidecar response: invalid entry in 'data' array");
            }
            JsonNode textNode = entry.get("text");
            if (!textNode.isTextual()) {
                throw new IOException("Malformed OCR sidecar response: non-text 'text' field");
            }
            String text = textNode.asText();
            if (!text.isBlank()) {
                lines.add(text);
            }
        }

        return String.join("\n", lines);
    }

    private byte[] toPngByteArray(BufferedImage image) throws IOException {
        try (ByteArrayOutputStream baos = new ByteArrayOutputStream()) {
            ImageIO.write(image, "PNG", baos);
            return baos.toByteArray();
        }
    }
}
