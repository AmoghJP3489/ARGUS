package com.supplychainai.riskai.document.internal;

import org.bson.types.ObjectId;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.scheduling.annotation.Async;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionPhase;
import org.springframework.transaction.event.TransactionalEventListener;

import com.supplychainai.riskai.document.DocumentExtractedEvent;
import com.supplychainai.riskai.document.DocumentUploadedEvent;
import com.supplychainai.riskai.document.ExtractionStatus;

/**
 * Event listener within the document module that responds to DocumentUploadedEvent
 * by asynchronously triggering OCR/Tika text extraction and publishing DocumentExtractedEvent.
 */
@Component
public class DocumentExtractionListener {

    private static final Logger log = LoggerFactory.getLogger(DocumentExtractionListener.class);

    private final DocumentExtractionService extractionService;
    private final DocsUploadService uploadService;
    private final ApplicationEventPublisher eventPublisher;

    public DocumentExtractionListener(
            DocumentExtractionService extractionService,
            DocsUploadService uploadService,
            ApplicationEventPublisher eventPublisher) {
        this.extractionService = extractionService;
        this.uploadService = uploadService;
        this.eventPublisher = eventPublisher;
    }

    @Async
    @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT, fallbackExecution = true)
    public void onDocumentUploaded(DocumentUploadedEvent event) {
        log.info("Received DocumentUploadedEvent for docId: {}, supplierId: {}",
                event.documentId(), event.supplierId());

        if (event == null || event.documentId() == null || !ObjectId.isValid(event.documentId())) {
            log.warn("Ignoring DocumentUploadedEvent with invalid documentId: {}",
                    event != null ? event.documentId() : null);
            return;
        }

        ObjectId docId = new ObjectId(event.documentId());
        uploadService.updateStatus(docId, ExtractionStatus.PROCESSING);

        extractionService.extractTextAsync(event.storagePath(), event.fileName())
            .thenAccept(extractedText -> {
                if (extractedText == null || extractedText.isBlank()) {
                    log.warn("Document [{}] extraction yielded empty text. Marking FAILED.", event.documentId());
                    uploadService.markExtractionFailed(
                            docId, "Document contained no extractable text or readable scan content");
                    eventPublisher.publishEvent(new DocumentExtractedEvent(
                            event.documentId(),
                            event.supplierId(),
                            event.supplierName(),
                            event.fileName(),
                            null,
                            ExtractionStatus.FAILED
                    ));
                    return;
                }

                String normalizedText = extractedText.trim();
                log.info("Document [{}] extraction completed ({} chars). Publishing DocumentExtractedEvent.",
                        event.documentId(), normalizedText.length());
                uploadService.updateExtractedText(docId, normalizedText, ExtractionStatus.COMPLETED);

                eventPublisher.publishEvent(new DocumentExtractedEvent(
                        event.documentId(),
                        event.supplierId(),
                        event.supplierName(),
                        event.fileName(),
                        normalizedText,
                        ExtractionStatus.COMPLETED
                ));
            })
            .exceptionally(ex -> {
                log.error("Async extraction failed for document [{}]", event.documentId(), ex);
                uploadService.markExtractionFailed(docId, toSafeErrorMessage(ex));

                eventPublisher.publishEvent(new DocumentExtractedEvent(
                        event.documentId(),
                        event.supplierId(),
                        event.supplierName(),
                        event.fileName(),
                        null,
                        ExtractionStatus.FAILED
                ));
                return null;
            });
    }

    private String toSafeErrorMessage(Throwable ex) {
        Throwable current = ex;
        while (current != null) {
            String msg = current.getMessage();
            if (msg != null) {
                if (msg.contains("exceeds maximum OCR page limit")) {
                    return msg;
                }
                if (msg.contains("no usable text")) {
                    return "OCR completed but no readable text was detected in the document";
                }
                if (msg.contains("OCR sidecar")) {
                    return "Optical extraction service was unavailable or returned an invalid response";
                }
                if (msg.contains("Tika")) {
                    return "Document content could not be parsed for text extraction";
                }
            }
            current = current.getCause();
        }
        return "Document extraction failed";
    }
}
