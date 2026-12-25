package com.supplychainai.riskai.document;

import java.nio.file.Path;

/**
 * Domain event published when a supplier document has been securely uploaded and stored.
 */
public record DocumentUploadedEvent(
    String documentId,
    String supplierId,
    String supplierName,
    String fileName,
    Path storagePath
) {}
