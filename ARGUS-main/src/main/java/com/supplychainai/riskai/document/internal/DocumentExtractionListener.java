package com.supplychainai.riskai.document.internal;

import org.bson.types.ObjectId;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.context.event.EventListener;
import org.springframework.scheduling.annotation.Async;
import org.springframework.stereotype.Component;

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
    @EventListener
    public void onDocumentUploaded(DocumentUploadedEvent event) {
        log.info("Received DocumentUploadedEvent for docId: {}, supplierId: {}",
                event.documentId(), event.supplierId());

        ObjectId docId = new ObjectId(event.documentId());
        uploadService.updateStatus(docId, ExtractionStatus.PROCESSING);

        extractionService.extractTextAsync(event.storagePath(), event.fileName())
            .thenAccept(extractedText -> {
                log.info("Document [{}] extraction completed ({} chars). Publishing DocumentExtractedEvent.",
                        event.documentId(), extractedText != null ? extractedText.length() : 0);
                uploadService.updateExtractedText(docId, extractedText, ExtractionStatus.COMPLETED);

                eventPublisher.publishEvent(new DocumentExtractedEvent(
                        event.documentId(),
                        event.supplierId(),
                        event.supplierName(),
                        event.fileName(),
                        extractedText,
                        ExtractionStatus.COMPLETED
                ));
            })
            .exceptionally(ex -> {
                log.error("Async extraction failed for document [{}]", event.documentId(), ex);
                uploadService.updateExtractedText(docId, null, ExtractionStatus.FAILED);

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
}
