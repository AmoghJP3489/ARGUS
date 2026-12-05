package com.supplychainai.riskai.document;

import java.util.Optional;

/**
 * Public cross-module lookup contract allowing consumers (such as supplier verification)
 * to independently verify persisted document extraction state without accessing document internals.
 */
public interface DocumentVerificationLookup {

    Optional<DocumentMetadata> findDocumentById(String documentId);
}
