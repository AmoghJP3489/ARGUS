package com.supplychainai.riskai.document;

/**
 * Domain event published when document OCR and text extraction completes.
 */
public record DocumentExtractedEvent(
    String documentId,
    String supplierId,
    String supplierName,
    String fileName,
    String extractedText,
    ExtractionStatus status
) {}
