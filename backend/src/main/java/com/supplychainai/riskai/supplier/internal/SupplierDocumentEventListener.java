package com.supplychainai.riskai.supplier.internal;

import java.util.Objects;
import java.util.Optional;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.event.TransactionPhase;
import org.springframework.transaction.event.TransactionalEventListener;

import com.supplychainai.riskai.document.DocumentExtractedEvent;
import com.supplychainai.riskai.document.DocumentMetadata;
import com.supplychainai.riskai.document.DocumentUploadedEvent;
import com.supplychainai.riskai.document.DocumentVerificationLookup;
import com.supplychainai.riskai.document.ExtractionStatus;
import com.supplychainai.riskai.supplier.Supplier;
import com.supplychainai.riskai.supplier.SupplierVerificationStatus;
import com.supplychainai.riskai.supplier.SupplierVerifiedEvent;

@Component
public class SupplierDocumentEventListener {

    private static final Logger log = LoggerFactory.getLogger(SupplierDocumentEventListener.class);

    private final SupplierVerificationService supplierVerificationService;
    private final ApplicationEventPublisher eventPublisher;
    private final DocumentVerificationLookup documentVerificationLookup;

    public SupplierDocumentEventListener(
            SupplierVerificationService supplierVerificationService,
            ApplicationEventPublisher eventPublisher,
            DocumentVerificationLookup documentVerificationLookup) {
        this.supplierVerificationService = Objects.requireNonNull(
                supplierVerificationService, "supplierVerificationService must not be null");
        this.eventPublisher = Objects.requireNonNull(
                eventPublisher, "eventPublisher must not be null");
        this.documentVerificationLookup = Objects.requireNonNull(
                documentVerificationLookup, "documentVerificationLookup must not be null");
    }

    @EventListener
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public void onDocumentUploaded(DocumentUploadedEvent event) {
        if (event == null || event.supplierId() == null || event.supplierId().isBlank()) {
            return;
        }
        Long supplierId;
        try {
            supplierId = Long.valueOf(event.supplierId());
        } catch (NumberFormatException ex) {
            return;
        }
        log.info("Resetting supplier [{}] verification status to PENDING for new upload docId={}",
                supplierId, event.documentId());
        supplierVerificationService.markVerificationPending(supplierId, event.fileName());
    }

    @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT, fallbackExecution = true)
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public void onDocumentExtracted(DocumentExtractedEvent event) {
        if (event == null) {
            return;
        }
        log.info("Received DocumentExtractedEvent: docId={}, supplierId={}, status={}",
                event.documentId(), event.supplierId(), event.status());

        if (event.documentId() == null || event.documentId().isBlank()
                || event.supplierId() == null || event.supplierId().isBlank()) {
            return;
        }

        Long supplierId;
        try {
            supplierId = Long.valueOf(event.supplierId());
        } catch (NumberFormatException ex) {
            log.debug("Supplier ID {} is not numeric, skipping verification", event.supplierId());
            return;
        }

        if (event.status() != ExtractionStatus.COMPLETED
                || event.extractedText() == null || event.extractedText().isBlank()) {
            log.info("Document extraction failed or yielded blank text for docId={} (status={}); marking supplier {} verification FAILED",
                    event.documentId(), event.status(), supplierId);
            supplierVerificationService.markExtractionFailed(
                    supplierId, "Document contained no extractable text or OCR failed");
            return;
        }

        Optional<DocumentMetadata> persistedDocOpt = documentVerificationLookup.findDocumentById(event.documentId());
        if (persistedDocOpt.isEmpty()) {
            log.warn("Skipping supplier verification: persisted document [{}] not found", event.documentId());
            return;
        }

        DocumentMetadata persistedDoc = persistedDocOpt.get();
        if (persistedDoc.extractionStatus() != ExtractionStatus.COMPLETED
                || persistedDoc.extractedText() == null
                || persistedDoc.extractedText().isBlank()
                || !Objects.equals(persistedDoc.supplierId(), event.supplierId())) {
            log.warn("Skipping supplier verification for docId={}: persisted state mismatch (status={}, hasText={}, docSupplierId={})",
                    event.documentId(), persistedDoc.extractionStatus(),
                    persistedDoc.extractedText() != null && !persistedDoc.extractedText().isBlank(),
                    persistedDoc.supplierId());
            return;
        }

        supplierVerificationService.verifyFromExtractedText(supplierId, persistedDoc.extractedText())
                .filter(supplier -> supplier.getVerificationStatus() == SupplierVerificationStatus.VERIFIED)
                .ifPresent(this::publishVerified);
    }

    private void publishVerified(Supplier supplier) {
        eventPublisher.publishEvent(new SupplierVerifiedEvent(
                supplier.getId(),
                supplier.getEmail(),
                supplier.getVerificationStatus(),
                supplier.getVerificationReason()
        ));
    }
}
