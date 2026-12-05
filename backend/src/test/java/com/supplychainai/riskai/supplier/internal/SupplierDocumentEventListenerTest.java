package com.supplychainai.riskai.supplier.internal;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.Instant;
import java.util.Optional;

import org.bson.types.ObjectId;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.context.ApplicationEventPublisher;

import com.supplychainai.riskai.document.DocumentExtractedEvent;
import com.supplychainai.riskai.document.DocumentMetadata;
import com.supplychainai.riskai.document.DocumentVerificationLookup;
import com.supplychainai.riskai.document.ExtractionStatus;
import com.supplychainai.riskai.supplier.AuthProvider;
import com.supplychainai.riskai.supplier.Supplier;
import com.supplychainai.riskai.supplier.SupplierRole;
import com.supplychainai.riskai.supplier.SupplierVerificationStatus;
import com.supplychainai.riskai.supplier.SupplierVerifiedEvent;

class SupplierDocumentEventListenerTest {

    private SupplierVerificationService verificationService;
    private ApplicationEventPublisher eventPublisher;
    private DocumentVerificationLookup documentLookup;
    private SupplierDocumentEventListener listener;
    private Supplier verifiedSupplier;

    @BeforeEach
    void setUp() {
        verificationService = mock(SupplierVerificationService.class);
        eventPublisher = mock(ApplicationEventPublisher.class);
        documentLookup = mock(DocumentVerificationLookup.class);
        listener = new SupplierDocumentEventListener(verificationService, eventPublisher, documentLookup);

        verifiedSupplier = new Supplier();
        verifiedSupplier.setId(101L);
        verifiedSupplier.setName("ACME INDUSTRIES PRIVATE LIMITED");
        verifiedSupplier.setEmail("pending@supplier.example");
        verifiedSupplier.setRole(SupplierRole.SUPPLIER);
        verifiedSupplier.setVerificationStatus(SupplierVerificationStatus.VERIFIED);
        verifiedSupplier.setVerificationReason("MCA registry match: Active (U72200KA2000PTC027628)");
        verifiedSupplier.setAuthProvider(AuthProvider.GOOGLE);
        verifiedSupplier.setExternalId("google-101");
    }

    @Test
    @DisplayName("Blank or whitespace extracted text marks verification FAILED and cannot verify")
    void blankExtractedTextCannotVerifySupplier() {
        ObjectId docId = new ObjectId();
        DocumentExtractedEvent blankEvent = new DocumentExtractedEvent(
                docId.toHexString(), "101", "Pending Supplier", "scan.pdf", "   \n ", ExtractionStatus.COMPLETED);

        listener.onDocumentExtracted(blankEvent);

        verify(verificationService).markExtractionFailed(101L, "Document contained no extractable text or OCR failed");
        verify(verificationService, never()).verifyFromExtractedText(anyLong(), anyString());
        verify(eventPublisher, never()).publishEvent(any());
    }

    @Test
    @DisplayName("FAILED extraction status marks supplier verification FAILED and cannot trigger verification")
    void failedExtractionCannotVerifySupplier() {
        ObjectId docId = new ObjectId();
        DocumentExtractedEvent failedEvent = new DocumentExtractedEvent(
                docId.toHexString(), "101", "Pending Supplier", "scan.pdf", null, ExtractionStatus.FAILED);

        listener.onDocumentExtracted(failedEvent);

        verify(verificationService).markExtractionFailed(101L, "Document contained no extractable text or OCR failed");
        verify(verificationService, never()).verifyFromExtractedText(anyLong(), anyString());
        verify(eventPublisher, never()).publishEvent(any());
    }

    @Test
    @DisplayName("onDocumentUploaded resets supplier verification to PENDING before extraction runs")
    void documentUploadedResetsVerificationToPending() {
        ObjectId docId = new ObjectId();
        com.supplychainai.riskai.document.DocumentUploadedEvent uploadedEvent =
                new com.supplychainai.riskai.document.DocumentUploadedEvent(
                        docId.toHexString(), "101", "Apex Precision", "random.pdf", null);

        listener.onDocumentUploaded(uploadedEvent);

        verify(verificationService).markVerificationPending(101L, "random.pdf");
    }

    @Test
    @DisplayName("Rejects verification when persisted document state is blank, missing, or belongs to another supplier")
    void rejectsVerificationWhenPersistedDocumentStateInvalid() {
        ObjectId docId = new ObjectId();

        when(documentLookup.findDocumentById(docId.toHexString())).thenReturn(Optional.empty());
        listener.onDocumentExtracted(new DocumentExtractedEvent(
                docId.toHexString(), "101", "Pending Supplier", "cert.pdf", "CIN U72200KA2000PTC027628", ExtractionStatus.COMPLETED));
        verify(verificationService, never()).verifyFromExtractedText(anyLong(), anyString());

        when(documentLookup.findDocumentById(docId.toHexString())).thenReturn(Optional.of(new DocumentMetadata(
                docId, "cert.pdf", "2026/12/03/cert.pdf", "application/pdf",
                "101", "Pending Supplier", 100L, Instant.now(), "   ", ExtractionStatus.COMPLETED)));
        listener.onDocumentExtracted(new DocumentExtractedEvent(
                docId.toHexString(), "101", "Pending Supplier", "cert.pdf", "CIN U72200KA2000PTC027628", ExtractionStatus.COMPLETED));
        verify(verificationService, never()).verifyFromExtractedText(anyLong(), anyString());

        when(documentLookup.findDocumentById(docId.toHexString())).thenReturn(Optional.of(new DocumentMetadata(
                docId, "cert.pdf", "2026/12/03/cert.pdf", "application/pdf",
                "999", "Other Supplier", 100L, Instant.now(), "CIN U72200KA2000PTC027628", ExtractionStatus.COMPLETED)));
        listener.onDocumentExtracted(new DocumentExtractedEvent(
                docId.toHexString(), "101", "Pending Supplier", "cert.pdf", "CIN U72200KA2000PTC027628", ExtractionStatus.COMPLETED));
        verify(verificationService, never()).verifyFromExtractedText(anyLong(), anyString());
    }

    @Test
    @DisplayName("Valid COMPLETED extraction matching persisted document delegates to verification service and publishes event when VERIFIED")
    void validCompletedExtractionVerifiesSupplier() {
        ObjectId docId = new ObjectId();
        DocumentMetadata persistedDoc = new DocumentMetadata(
                docId, "cert.pdf", "2026/12/03/cert.pdf", "application/pdf",
                "101", "Pending Supplier", 256L, Instant.now(),
                "Tax Invoice CIN: U72200KA2000PTC027628", ExtractionStatus.COMPLETED);
        when(documentLookup.findDocumentById(docId.toHexString())).thenReturn(Optional.of(persistedDoc));
        when(verificationService.verifyFromExtractedText(101L, "Tax Invoice CIN: U72200KA2000PTC027628"))
                .thenReturn(Optional.of(verifiedSupplier));

        DocumentExtractedEvent validEvent = new DocumentExtractedEvent(
                docId.toHexString(),
                "101",
                "Pending Supplier",
                "cert.pdf",
                "Tax Invoice CIN: U72200KA2000PTC027628",
                ExtractionStatus.COMPLETED
        );

        listener.onDocumentExtracted(validEvent);

        verify(verificationService).verifyFromExtractedText(101L, "Tax Invoice CIN: U72200KA2000PTC027628");
        ArgumentCaptor<SupplierVerifiedEvent> eventCaptor = ArgumentCaptor.forClass(SupplierVerifiedEvent.class);
        verify(eventPublisher).publishEvent(eventCaptor.capture());
        SupplierVerifiedEvent emitted = eventCaptor.getValue();
        assertEquals(101L, emitted.supplierId());
        assertEquals("pending@supplier.example", emitted.email());
        assertEquals(SupplierVerificationStatus.VERIFIED, emitted.status());
        assertEquals("MCA registry match: Active (U72200KA2000PTC027628)", emitted.details());
    }
}
