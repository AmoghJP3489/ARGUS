package com.supplychainai.riskai.document.internal;

import org.bson.types.ObjectId;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.modulith.events.ApplicationModuleListener;
import org.springframework.stereotype.Component;

import com.supplychainai.riskai.document.DocumentExtractedEvent;
import com.supplychainai.riskai.document.DocumentUploadedEvent;
import com.supplychainai.riskai.document.ExtractedDocumentFields;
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

    @ApplicationModuleListener
    public void onDocumentUploaded(DocumentUploadedEvent event) {
        log.info("Received DocumentUploadedEvent for docId: {}, supplierId: {}",
                event.documentId(), event.supplierId());

        ObjectId docId = new ObjectId(event.documentId());
        uploadService.updateStatus(docId, ExtractionStatus.PROCESSING);

        extractionService.extractDocumentAsync(event.storagePath(), event.fileName())
            .thenAccept(result -> {
                String extractedText = result.rawText();
                ExtractedDocumentFields fields = result.fields();
                log.info("Document [{}] extraction completed ({} chars). Publishing DocumentExtractedEvent.",
                        event.documentId(), extractedText != null ? extractedText.length() : 0);
                uploadService.updateExtractedContent(docId, extractedText, fields, ExtractionStatus.COMPLETED);

                eventPublisher.publishEvent(new DocumentExtractedEvent(
                        event.documentId(),
                        event.supplierId(),
                        event.supplierName(),
                        event.fileName(),
                        extractedText,
                        fields,
                        ExtractionStatus.COMPLETED
                ));
            })
            .exceptionally(ex -> {
                log.error("Async extraction failed for document [{}]", event.documentId(), ex);
                uploadService.updateExtractedContent(docId, null, ExtractedDocumentFields.empty(), ExtractionStatus.FAILED);

                eventPublisher.publishEvent(new DocumentExtractedEvent(
                        event.documentId(),
                        event.supplierId(),
                        event.supplierName(),
                        event.fileName(),
                        null,
                        ExtractedDocumentFields.empty(),
                        ExtractionStatus.FAILED
                ));
                return null;
            });
    }
}
