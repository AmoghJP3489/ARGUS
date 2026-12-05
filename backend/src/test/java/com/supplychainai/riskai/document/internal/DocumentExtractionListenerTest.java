package com.supplychainai.riskai.document.internal;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.nio.file.Path;
import java.util.concurrent.CompletableFuture;

import org.bson.types.ObjectId;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.context.ApplicationEventPublisher;

import com.supplychainai.riskai.document.DocumentExtractedEvent;
import com.supplychainai.riskai.document.DocumentUploadedEvent;
import com.supplychainai.riskai.document.ExtractionStatus;

class DocumentExtractionListenerTest {

    @Test
    @DisplayName("Blank or whitespace-only extraction output marks document FAILED and emits FAILED event")
    void blankExtractionOutputMarksFailed() {
        DocumentExtractionService extractionService = mock(DocumentExtractionService.class);
        DocsUploadService uploadService = mock(DocsUploadService.class);
        ApplicationEventPublisher eventPublisher = mock(ApplicationEventPublisher.class);
        DocumentExtractionListener listener = new DocumentExtractionListener(
                extractionService, uploadService, eventPublisher);

        ObjectId docId = new ObjectId();
        Path storagePath = Path.of("2026/12/03/sample.pdf");
        DocumentUploadedEvent uploadedEvent = new DocumentUploadedEvent(
                docId.toHexString(), "101", "Supplier Ltd", "sample.pdf", storagePath);

        when(extractionService.extractTextAsync(any(), any()))
                .thenReturn(CompletableFuture.completedFuture("   \n\t  "));

        listener.onDocumentUploaded(uploadedEvent);

        verify(uploadService).updateStatus(docId, ExtractionStatus.PROCESSING);
        verify(uploadService).markExtractionFailed(
                docId, "Document contained no extractable text or readable scan content");
        verify(eventPublisher).publishEvent(new DocumentExtractedEvent(
                docId.toHexString(), "101", "Supplier Ltd", "sample.pdf", null, ExtractionStatus.FAILED));
    }

    @Test
    @DisplayName("Non-empty extraction marks COMPLETED with trimmed text and emits COMPLETED event")
    void nonEmptyExtractionMarksCompleted() {
        DocumentExtractionService extractionService = mock(DocumentExtractionService.class);
        DocsUploadService uploadService = mock(DocsUploadService.class);
        ApplicationEventPublisher eventPublisher = mock(ApplicationEventPublisher.class);
        DocumentExtractionListener listener = new DocumentExtractionListener(
                extractionService, uploadService, eventPublisher);

        ObjectId docId = new ObjectId();
        Path storagePath = Path.of("2026/12/03/cert.pdf");
        DocumentUploadedEvent uploadedEvent = new DocumentUploadedEvent(
                docId.toHexString(), "101", "Supplier Ltd", "cert.pdf", storagePath);

        when(extractionService.extractTextAsync(any(), any()))
                .thenReturn(CompletableFuture.completedFuture("  GSTIN Certificate 29AABCK4821M1Z5  "));

        listener.onDocumentUploaded(uploadedEvent);

        verify(uploadService).updateStatus(docId, ExtractionStatus.PROCESSING);
        verify(uploadService).updateExtractedText(docId, "GSTIN Certificate 29AABCK4821M1Z5", ExtractionStatus.COMPLETED);
        verify(eventPublisher).publishEvent(new DocumentExtractedEvent(
                docId.toHexString(), "101", "Supplier Ltd", "cert.pdf",
                "GSTIN Certificate 29AABCK4821M1Z5", ExtractionStatus.COMPLETED));
    }
}
