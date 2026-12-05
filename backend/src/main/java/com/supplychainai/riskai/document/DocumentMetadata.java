package com.supplychainai.riskai.document;

import java.time.Instant;

import org.bson.types.ObjectId;
import org.springframework.data.annotation.Id;
import org.springframework.data.mongodb.core.index.CompoundIndex;
import org.springframework.data.mongodb.core.index.Indexed;
import org.springframework.data.mongodb.core.mapping.Document;

@Document(collection = "docs_metadata")
@CompoundIndex(name = "idx_supplier_sent_at", def = "{'supplierId': 1, 'sentAt': -1}")
public record DocumentMetadata(
    @Id ObjectId idd, // primary key
    String ogName,     // original name of the file
    String uuid,       // relative storage path
    String mimeType,   // detected MIME type
    @Indexed String supplierId,
    String supplierName,
    long size,
    Instant sentAt,
    String extractedText,
    ExtractionStatus extractionStatus,
    String errorMessage
) {
    public DocumentMetadata(ObjectId idd, String ogName, String uuid, String mimeType,
                            String supplierId, String supplierName, long size, Instant sentAt) {
        this(idd, ogName, uuid, mimeType, supplierId, supplierName, size, sentAt, null, ExtractionStatus.PENDING, null);
    }

    public DocumentMetadata(ObjectId idd, String ogName, String uuid, String mimeType,
                            String supplierId, String supplierName, long size, Instant sentAt,
                            String extractedText, ExtractionStatus extractionStatus) {
        this(idd, ogName, uuid, mimeType, supplierId, supplierName, size, sentAt, extractedText, extractionStatus, null);
    }

    public DocumentMetadata withExtractedText(String extractedText, ExtractionStatus status) {
        return new DocumentMetadata(idd, ogName, uuid, mimeType, supplierId, supplierName, size, sentAt,
                extractedText, status, status == ExtractionStatus.FAILED ? errorMessage : null);
    }

    public DocumentMetadata withFailure(String safeErrorMessage) {
        return new DocumentMetadata(idd, ogName, uuid, mimeType, supplierId, supplierName, size, sentAt,
                null, ExtractionStatus.FAILED, safeErrorMessage);
    }

    public DocumentMetadata withStatus(ExtractionStatus status) {
        return new DocumentMetadata(idd, ogName, uuid, mimeType, supplierId, supplierName, size, sentAt,
                extractedText, status, status == ExtractionStatus.FAILED ? errorMessage : null);
    }
}
