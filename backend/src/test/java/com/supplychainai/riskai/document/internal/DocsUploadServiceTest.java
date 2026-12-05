package com.supplychainai.riskai.document.internal;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.awt.Color;
import java.awt.Graphics2D;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Set;

import javax.imageio.ImageIO;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.util.unit.DataSize;

import com.supplychainai.riskai.document.DocumentMetadata;
import com.supplychainai.riskai.document.DocumentUploadedEvent;
import com.supplychainai.riskai.document.ExtractionStatus;

class DocsUploadServiceTest {

    @TempDir
    Path tempDir;

    private DocsStorageService storageService;
    private DocumentRepository documentRepository;
    private ApplicationEventPublisher eventPublisher;
    private DocsUploadService uploadService;

    @BeforeEach
    void setUp() {
        DocumentStorageProperties properties = new DocumentStorageProperties(
                tempDir.resolve("uploads").toString(),
                Set.of(
                        "application/pdf",
                        "application/msword",
                        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                        "image/jpeg",
                        "image/png",
                        "image/webp"
                )
        );
        storageService = new DocsStorageService(properties);
        documentRepository = mock(DocumentRepository.class);
        when(documentRepository.save(any(DocumentMetadata.class)))
                .thenAnswer(invocation -> invocation.getArgument(0));
        eventPublisher = mock(ApplicationEventPublisher.class);
        uploadService = new DocsUploadService(
                storageService,
                documentRepository,
                properties,
                eventPublisher,
                DataSize.ofMegabytes(8)
        );
    }

    @Test
    @DisplayName("Rejects empty file uploads before storing or publishing events")
    void rejectsEmptyUpload() {
        MockMultipartFile emptyFile = new MockMultipartFile(
                "file", "empty.pdf", "application/pdf", new byte[0]);

        IllegalArgumentException ex = assertThrows(IllegalArgumentException.class,
                () -> uploadService.uploadDocs(emptyFile, "101", "Supplier Ltd"));
        assertTrue(ex.getMessage().toLowerCase().contains("empty"));
        verify(documentRepository, never()).save(any());
        verify(eventPublisher, never()).publishEvent(any());
    }

    @Test
    @DisplayName("Rejects uploads exceeding the configured size limit")
    void rejectsOversizedUpload() {
        DocumentStorageProperties props = new DocumentStorageProperties(
                tempDir.resolve("small-uploads").toString(),
                Set.of("application/pdf")
        );
        DocsUploadService smallLimitService = new DocsUploadService(
                new DocsStorageService(props),
                documentRepository,
                props,
                eventPublisher,
                DataSize.ofBytes(64)
        );

        byte[] oversizedPdf = ("%PDF-1.4\n" + "A".repeat(128)).getBytes(StandardCharsets.UTF_8);
        MockMultipartFile file = new MockMultipartFile(
                "file", "large.pdf", "application/pdf", oversizedPdf);

        IllegalArgumentException ex = assertThrows(IllegalArgumentException.class,
                () -> smallLimitService.uploadDocs(file, "101", "Supplier Ltd"));
        assertTrue(ex.getMessage().toLowerCase().contains("exceeds"));
        verify(documentRepository, never()).save(any());
    }

    @Test
    @DisplayName("Rejects spoofed Content-Type and .pdf extension when actual bytes are HTML or unsupported binary")
    void rejectsSpoofedMimeAndUnsupportedContent() {
        MockMultipartFile htmlDisguisedAsPdf = new MockMultipartFile(
                "file",
                "fake-certificate.pdf",
                "application/pdf",
                "<html><body><script>alert('xss')</script></body></html>".getBytes(StandardCharsets.UTF_8)
        );

        assertThrows(IllegalArgumentException.class,
                () -> uploadService.uploadDocs(htmlDisguisedAsPdf, "101", "Supplier Ltd"));

        byte[] peExecutablePrefix = new byte[] { 'M', 'Z', (byte) 0x90, 0x00, 0x03, 0x00, 0x00, 0x00 };
        MockMultipartFile exeDisguisedAsPng = new MockMultipartFile(
                "file",
                "malware.png",
                "image/png",
                peExecutablePrefix
        );

        assertThrows(IllegalArgumentException.class,
                () -> uploadService.uploadDocs(exeDisguisedAsPng, "101", "Supplier Ltd"));

        verify(documentRepository, never()).save(any());
        verify(eventPublisher, never()).publishEvent(any());
    }

    @Test
    @DisplayName("Accepts valid PDF, PNG, and WEBP payloads using byte-detected MIME type even when client header is generic")
    void acceptsValidPdfPngAndWebpWithDetectedMimeType() throws Exception {
        byte[] pdfBytes = "%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF".getBytes(StandardCharsets.US_ASCII);
        MockMultipartFile pdfUpload = new MockMultipartFile(
                "file", "../../compliance-cert.pdf", "application/octet-stream", pdfBytes);

        DocumentMetadata pdfMeta = uploadService.uploadDocs(pdfUpload, "101", "Supplier Ltd");
        assertEquals("application/pdf", pdfMeta.mimeType());
        assertEquals("compliance-cert.pdf", pdfMeta.ogName());
        assertEquals(ExtractionStatus.PENDING, pdfMeta.extractionStatus());
        assertTrue(Files.exists(storageService.resolvePath(pdfMeta.uuid())));

        byte[] pngBytes = createMinimalPng();
        MockMultipartFile pngUpload = new MockMultipartFile(
                "file", "scan.png", "application/octet-stream", pngBytes);
        DocumentMetadata pngMeta = uploadService.uploadDocs(pngUpload, "101", "Supplier Ltd");
        assertEquals("image/png", pngMeta.mimeType());

        byte[] webpBytes = new byte[] {
                'R', 'I', 'F', 'F', 0x1A, 0x00, 0x00, 0x00,
                'W', 'E', 'B', 'P', 'V', 'P', '8', ' ',
                0x0E, 0x00, 0x00, 0x00, 0x30, 0x01, 0x00, (byte) 0x9D,
                0x01, 0x2A, 0x01, 0x00, 0x01, 0x00, 0x03, 0x00, 0x00, 0x00
        };
        MockMultipartFile webpUpload = new MockMultipartFile(
                "file", "scan.webp", "application/octet-stream", webpBytes);
        DocumentMetadata webpMeta = uploadService.uploadDocs(webpUpload, "101", "Supplier Ltd");
        assertEquals("image/webp", webpMeta.mimeType());
        assertNotNull(webpMeta.idd());

        verify(eventPublisher).publishEvent(new DocumentUploadedEvent(
                pdfMeta.idd().toHexString(), "101", "Supplier Ltd", "compliance-cert.pdf",
                storageService.resolvePath(pdfMeta.uuid())
        ));
    }

    @Test
    @DisplayName("deleteSupplierDocument enforces ownership and removes both stored file and metadata")
    void deleteSupplierDocumentEnforcesOwnershipAndDeletesArtifacts() throws Exception {
        byte[] pdfBytes = "%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF".getBytes(StandardCharsets.US_ASCII);
        MockMultipartFile pdfUpload = new MockMultipartFile(
                "file", "to-remove.pdf", "application/pdf", pdfBytes);

        DocumentMetadata saved = uploadService.uploadDocs(pdfUpload, "101", "Supplier Ltd");
        Path storedPath = storageService.resolvePath(saved.uuid());
        assertTrue(Files.exists(storedPath));

        when(documentRepository.findById(saved.idd())).thenReturn(java.util.Optional.of(saved));

        assertThrows(SecurityException.class, () -> uploadService.deleteSupplierDocument(saved.idd(), "999"));
        assertTrue(Files.exists(storedPath));
        verify(documentRepository, never()).deleteById(saved.idd());

        DocumentMetadata deleted = uploadService.deleteSupplierDocument(saved.idd(), "101");
        assertEquals(saved.idd(), deleted.idd());
        assertTrue(Files.notExists(storedPath));
        verify(documentRepository).deleteById(saved.idd());

        org.bson.types.ObjectId missingId = new org.bson.types.ObjectId();
        when(documentRepository.findById(missingId)).thenReturn(java.util.Optional.empty());
        assertThrows(java.io.FileNotFoundException.class,
                () -> uploadService.deleteSupplierDocument(missingId, "101"));
    }

    private byte[] createMinimalPng() throws Exception {
        BufferedImage image = new BufferedImage(16, 16, BufferedImage.TYPE_INT_RGB);
        try {
            Graphics2D g = image.createGraphics();
            g.setColor(Color.WHITE);
            g.fillRect(0, 0, 16, 16);
            g.dispose();
            try (ByteArrayOutputStream baos = new ByteArrayOutputStream()) {
                ImageIO.write(image, "PNG", baos);
                return baos.toByteArray();
            }
        } finally {
            image.flush();
        }
    }
}
