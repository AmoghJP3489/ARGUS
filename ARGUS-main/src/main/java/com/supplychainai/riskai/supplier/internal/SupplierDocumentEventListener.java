package com.supplychainai.riskai.supplier.internal;

import com.supplychainai.riskai.document.DocumentExtractedEvent;
import com.supplychainai.riskai.document.ExtractionStatus;
import com.supplychainai.riskai.supplier.Supplier;
import com.supplychainai.riskai.supplier.SupplierVerificationStatus;
import com.supplychainai.riskai.supplier.SupplierVerifiedEvent;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.context.event.EventListener;
import org.springframework.scheduling.annotation.Async;
import org.springframework.stereotype.Component;

@Component
public class SupplierDocumentEventListener {

    private static final Logger log = LoggerFactory.getLogger(SupplierDocumentEventListener.class);

    private final SupplierVerificationService supplierVerificationService;
    private final ApplicationEventPublisher eventPublisher;

    public SupplierDocumentEventListener(
            SupplierVerificationService supplierVerificationService,
            ApplicationEventPublisher eventPublisher) {
        this.supplierVerificationService = supplierVerificationService;
        this.eventPublisher = eventPublisher;
    }

    @Async
    @EventListener
    public void onDocumentExtracted(DocumentExtractedEvent event) {
        log.info("Received DocumentExtractedEvent: docId={}, supplierId={}, status={}",
                event.documentId(), event.supplierId(), event.status());

        if (event.supplierId() == null) {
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
                || event.extractedText() == null
                || event.extractedText().isBlank()) {
            log.warn("Document [{}] extraction did not produce readable text (status={}); marking supplier [{}] FAILED",
                    event.documentId(), event.status(), supplierId);
            supplierVerificationService.markFailed(supplierId, "Could not read the document");
            return;
        }

        supplierVerificationService.verifyFromExtractedText(supplierId, event.extractedText())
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
