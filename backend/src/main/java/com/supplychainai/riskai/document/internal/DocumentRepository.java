package com.supplychainai.riskai.document.internal;

import java.util.Optional;

import org.bson.types.ObjectId;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.mongodb.repository.MongoRepository;

import com.supplychainai.riskai.document.DocumentMetadata;

public interface DocumentRepository extends MongoRepository<DocumentMetadata, ObjectId> {

    Page<DocumentMetadata> findBySupplierIdOrderBySentAtDesc(String supplierId, Pageable pageable);

    Optional<DocumentMetadata> findByIddAndSupplierId(ObjectId idd, String supplierId);
}
